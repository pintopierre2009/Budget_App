/*
 * Parsing des relevés bancaires (CSV) et de l'historique PayPal (CSV).
 * Aucun accès réseau : tout est fait localement dans le navigateur.
 * Utilisable aussi depuis Node (tests) via module.exports.
 */
(function (root) {
  'use strict';

  // ---------- Utilitaires texte ----------
  function normalize(s) {
    return String(s == null ? '' : s)
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function hash(str) {
    // FNV-1a 32 bits, suffisant pour dédoublonner des lignes de relevé
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
  }

  // ---------- CSV ----------
  function detectDelimiter(text) {
    const lines = text.split(/\r?\n/).filter(l => l.trim()).slice(0, 15);
    const cands = [';', ',', '\t', '|'];
    let best = ',', bestScore = -1;
    for (const d of cands) {
      const counts = lines.map(l => splitLine(l, d).length);
      const max = Math.max(...counts);
      if (max < 2) continue;
      // score : nombre de lignes ayant le nombre maximal de colonnes
      const score = counts.filter(c => c === max).length * 100 + max;
      if (score > bestScore) { bestScore = score; best = d; }
    }
    return best;
  }

  function splitLine(line, d) {
    return parseCSV(line, d)[0] || [];
  }

  function parseCSV(text, delimiter) {
    text = String(text).replace(/^﻿/, '');
    const d = delimiter || detectDelimiter(text);
    const rows = [];
    let row = [], field = '', inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else field += c;
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === d) {
        row.push(field); field = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows
      .map(r => r.map(v => v.trim()))
      .filter(r => r.some(v => v !== ''));
  }

  // ---------- Nombres ----------
  function parseAmount(v) {
    if (v == null) return NaN;
    let s = String(v).trim();
    if (!s) return NaN;
    let negative = false;
    if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
    s = s.replace(/[\s  ']/g, '').replace(/(eur|€|\$|usd|gbp|£|chf)/gi, '');
    if (/-$/.test(s)) { negative = true; s = s.slice(0, -1); }
    if (/^\+/.test(s)) s = s.slice(1);
    if (/^-/.test(s)) { negative = !negative; s = s.slice(1); }
    const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.');
    if (lastComma > -1 && lastDot > -1) {
      if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (lastComma > -1) {
      // virgule seule : séparateur décimal (format français), sauf milliers "1,234,567"
      if ((s.match(/,/g) || []).length > 1) s = s.replace(/,/g, '');
      else s = s.replace(',', '.');
    } else if ((s.match(/\./g) || []).length > 1) {
      s = s.replace(/\./g, '');
    }
    if (!/^\d*\.?\d+$/.test(s)) return NaN;
    const n = parseFloat(s);
    return Math.round((negative ? -n : n) * 100) / 100;
  }

  // ---------- Dates ----------
  const MONTHS = {
    jan: 1, janv: 1, janvier: 1, january: 1, fev: 2, fevr: 2, fevrier: 2, feb: 2, february: 2,
    mar: 3, mars: 3, march: 3, avr: 4, avril: 4, apr: 4, april: 4, mai: 5, may: 5,
    juin: 6, jun: 6, june: 6, juil: 7, juillet: 7, jul: 7, july: 7, aou: 8, aout: 8, aug: 8, august: 8,
    sep: 9, sept: 9, septembre: 9, september: 9, oct: 10, octobre: 10, october: 10,
    nov: 11, novembre: 11, november: 11, dec: 12, decembre: 12, december: 12
  };

  function pad(n) { return String(n).padStart(2, '0'); }

  function fullYear(y) {
    y = parseInt(y, 10);
    return y < 100 ? (y < 70 ? 2000 + y : 1900 + y) : y;
  }

  function validYMD(y, m, d) {
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 1900)) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() !== m - 1) return null;
    return `${y}-${pad(m)}-${pad(d)}`;
  }

  /** order: 'dmy' (défaut, format FR) ou 'mdy' (format US) */
  function parseDate(v, order) {
    const s = String(v || '').trim();
    if (!s) return null;
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m) return validYMD(+m[1], +m[2], +m[3]);
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
    if (m) {
      const a = +m[1], b = +m[2], y = fullYear(m[3]);
      return order === 'mdy' ? validYMD(y, a, b) : validYMD(y, b, a);
    }
    m = normalize(s).match(/^(\d{1,2})[ -]([a-z]+)\.?[ -](\d{2,4})/);
    if (m && MONTHS[m[2]]) return validYMD(fullYear(m[3]), MONTHS[m[2]], +m[1]);
    return null;
  }

  function detectDateOrder(values) {
    let dmy = 0, mdy = 0;
    for (const v of values) {
      const m = String(v || '').trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/);
      if (!m) continue;
      if (+m[1] > 12) dmy++;
      if (+m[2] > 12) mdy++;
    }
    return mdy > dmy ? 'mdy' : 'dmy';
  }

  // ---------- Détection des colonnes ----------
  function findCol(headers, patterns, exclude) {
    const h = headers.map(normalize);
    for (const p of patterns) {
      for (let i = 0; i < h.length; i++) {
        if (exclude && exclude.some(e => h[i].includes(e))) continue;
        if (p instanceof RegExp ? p.test(h[i]) : h[i] === p) return i;
      }
    }
    return -1;
  }

  function isPayPalHeader(headers) {
    const h = headers.map(normalize);
    const has = (...xs) => xs.some(x => h.includes(x));
    return has('net') && has('type') && has('etat', 'status', 'statut') &&
      has('nom', 'name') && has('devise', 'currency');
  }

  function findHeaderRow(rows) {
    for (let i = 0; i < Math.min(rows.length, 40); i++) {
      const h = rows[i].map(normalize);
      if (h.length < 3) continue;
      const hasDate = h.some(x => /date|^jour$/.test(x));
      const hasAmount = h.some(x => /montant|debit|credit|amount|^net$|brut|gross|somme|valeur en/.test(x));
      if (hasDate && hasAmount) return i;
    }
    return -1;
  }

  // ---------- Relevé bancaire ----------
  function parseBank(rows, opts) {
    opts = opts || {};
    const hi = findHeaderRow(rows);
    if (hi < 0) throw new Error("Impossible de trouver la ligne d'en-tête (colonnes Date / Montant) dans le fichier.");
    const headers = rows[hi];
    const data = rows.slice(hi + 1);

    const cDate = findCol(headers, [/^date (d')?op/, /^date de l'op/, /^date de comptabilisation/, /^date compta/, 'date', /^date(?!.*valeur)/, /date/]);
    const cLabel = findCol(headers, [/^libelle simplifie/, /^libelle/, /^intitule/, /^description/, /^label/, /^detail/, /^operation/, /^nature/, /^nom/, /^name/, /^beneficiaire/, /^memo/]);
    const cLabel2 = findCol(headers, [/^informations complementaires/, /^libelle operation/, /^complement/, /^reference/, /^details/]);
    const cAmount = findCol(headers, [/^montant/, /^amount/, /^somme/, /^valeur en/, /^net$/, /^brut$/], ['devise']);
    const cDebit = findCol(headers, [/^debit/]);
    const cCredit = findCol(headers, [/^credit/]);
    const cCategory = findCol(headers, [/^categorie$/, /^category$/, /^sous-categorie/]);

    if (cDate < 0) throw new Error('Colonne de date introuvable.');
    if (cAmount < 0 && cDebit < 0 && cCredit < 0) throw new Error('Colonne de montant (ou Débit/Crédit) introuvable.');

    const order = opts.dateOrder || detectDateOrder(data.map(r => r[cDate]));
    const out = [];
    const seen = {};
    for (const r of data) {
      const date = parseDate(r[cDate], order);
      if (!date) continue; // lignes de total / solde
      let amount;
      if (cAmount >= 0 && r[cAmount] && !isNaN(parseAmount(r[cAmount]))) {
        amount = parseAmount(r[cAmount]);
      } else {
        const deb = parseAmount(r[cDebit]), cre = parseAmount(r[cCredit]);
        amount = (isNaN(cre) ? 0 : Math.abs(cre)) - (isNaN(deb) ? 0 : Math.abs(deb));
      }
      if (isNaN(amount) || amount === 0) continue;
      let label = cLabel >= 0 ? r[cLabel] : '';
      if (cLabel2 >= 0 && cLabel2 !== cLabel && r[cLabel2] && !normalize(label).includes(normalize(r[cLabel2]))) {
        label = label ? `${label} ${r[cLabel2]}` : r[cLabel2];
      }
      label = (label || 'Opération').replace(/\s+/g, ' ').trim();
      const key = `bank|${opts.account || ''}|${date}|${amount}|${normalize(label)}`;
      seen[key] = (seen[key] || 0) + 1;
      out.push({
        id: 'b' + hash(key + '|' + seen[key]),
        date, label, amount,
        source: 'bank',
        account: opts.account || 'Compte bancaire',
        bankCategory: cCategory >= 0 ? r[cCategory] : ''
      });
    }
    return out;
  }

  // ---------- PayPal ----------
  // Types de lignes PayPal qui ne sont pas des dépenses/recettes réelles
  // (approvisionnement depuis la banque, conversion de devise, autorisations...)
  const PAYPAL_EXCLUDED_TYPES = [
    'approvisionnement', 'bank deposit', 'card deposit', 'virement bancaire', 'virement standard',
    'virement vers', 'transfert vers', 'withdrawal', 'retrait', 'transfer to bank',
    'conversion', 'autorisation', 'authorization', 'annulation de l\'autorisation', 'void',
    'reserve', 'hold', 'retenue', 'liberation', 'release', 'compte bancaire', 'bank account',
    'financement', 'funding'
  ];
  const PAYPAL_EXCLUDED_STATUS = ['refuse', 'denied', 'annule', 'canceled', 'cancelled', 'echoue', 'failed', 'expire', 'expired', 'reversed', 'contrepassation'];

  function parsePayPal(rows, opts) {
    opts = opts || {};
    const hi = rows.findIndex(r => isPayPalHeader(r));
    if (hi < 0) throw new Error("Ce fichier ne ressemble pas à un historique PayPal (colonnes Nom / Type / État / Devise / Net attendues).");
    const H = rows[hi];
    const data = rows.slice(hi + 1);
    const col = (...p) => findCol(H, p);
    const c = {
      date: col('date'),
      name: col('nom', 'name'),
      type: col('type'),
      status: col('etat', 'status', 'statut'),
      currency: col('devise', 'currency'),
      gross: col('avant commission', 'brut', 'gross'),
      net: col('net'),
      txid: col('numero de transaction', 'transaction id', 'id de transaction'),
      ref: col('numero de transaction de reference', 'reference txn id', 'id de transaction de reference'),
      item: col('titre de l\'objet', 'item title', 'intitule de l\'objet'),
      subject: col('objet', 'subject'),
      note: col('remarque', 'note'),
      email: col('adresse e-mail du destinataire', 'to email address', 'e-mail du destinataire')
    };
    const order = opts.dateOrder || detectDateOrder(data.map(r => r[c.date]));
    const get = (r, i) => (i >= 0 ? (r[i] || '') : '');

    // Devise principale = la plus fréquente
    const curCount = {};
    data.forEach(r => { const cur = get(r, c.currency) || 'EUR'; curCount[cur] = (curCount[cur] || 0) + 1; });
    const mainCur = opts.currency || Object.keys(curCount).sort((a, b) => curCount[b] - curCount[a])[0] || 'EUR';

    // Conversions de devise : montant en devise principale, indexé par n° de transaction de référence
    const conversions = {};
    data.forEach(r => {
      const type = normalize(get(r, c.type));
      if (!type.includes('conversion')) return;
      if (get(r, c.currency) !== mainCur) return;
      const ref = get(r, c.ref);
      const net = parseAmount(get(r, c.net));
      if (ref && !isNaN(net)) conversions[ref] = (conversions[ref] || 0) + net;
    });

    const out = [];
    const seen = {};
    for (const r of data) {
      const type = get(r, c.type);
      const nType = normalize(type);
      const nStatus = normalize(get(r, c.status));
      if (PAYPAL_EXCLUDED_TYPES.some(t => nType.includes(t))) continue;
      if (PAYPAL_EXCLUDED_STATUS.some(t => nStatus.includes(t))) continue;
      const date = parseDate(get(r, c.date), order);
      if (!date) continue;
      let amount = parseAmount(get(r, c.net));
      if (isNaN(amount)) amount = parseAmount(get(r, c.gross));
      if (isNaN(amount) || amount === 0) continue;
      const cur = get(r, c.currency) || mainCur;
      let originalAmount = null;
      if (cur !== mainCur) {
        const txid = get(r, c.txid);
        if (txid && conversions[txid] != null) {
          originalAmount = `${amount} ${cur}`;
          amount = Math.round(conversions[txid] * 100) / 100;
        } else {
          originalAmount = `${amount} ${cur}`;
        }
      }
      const name = get(r, c.name) || get(r, c.email);
      const detail = get(r, c.item) || get(r, c.subject) || get(r, c.note);
      let label = name || type || 'PayPal';
      if (detail && normalize(detail) !== normalize(label)) label += ' – ' + detail;
      label = label.replace(/\s+/g, ' ').trim();
      const txid = get(r, c.txid);
      const key = `paypal|${txid || (date + '|' + amount + '|' + normalize(label))}`;
      seen[key] = (seen[key] || 0) + 1;
      out.push({
        id: 'p' + hash(key + '|' + seen[key]),
        date, label, amount,
        source: 'paypal',
        account: 'PayPal',
        merchant: name,
        paypalType: type,
        currency: cur !== mainCur ? cur : undefined,
        originalAmount: originalAmount || undefined,
        foreignUnconverted: cur !== mainCur && !(txid && conversions[txid] != null) ? true : undefined
      });
    }
    return out;
  }

  /** Détecte automatiquement le type de fichier et le parse. */
  function parseFile(text, opts) {
    opts = opts || {};
    const rows = parseCSV(text, opts.delimiter);
    if (!rows.length) throw new Error('Fichier vide.');
    const isPP = rows.slice(0, 10).some(isPayPalHeader);
    const kind = opts.kind && opts.kind !== 'auto' ? opts.kind : (isPP ? 'paypal' : 'bank');
    const transactions = kind === 'paypal' ? parsePayPal(rows, opts) : parseBank(rows, opts);
    return { kind, transactions };
  }

  // ---------- Rapprochement banque <-> PayPal ----------
  function isPayPalBankLine(t) {
    return t.source === 'bank' && /paypal/.test(normalize(t.label));
  }

  /**
   * Les paiements PayPal apparaissent aussi sur le relevé bancaire (« PAYPAL EUROPE… »).
   * Pour ne pas compter deux fois, chaque ligne bancaire PayPal est associée à une
   * transaction PayPal de même montant à ±maxDays jours, et marquée « doublon ».
   * Retourne le nombre de nouvelles associations.
   */
  function reconcile(transactions, maxDays) {
    maxDays = maxDays == null ? 6 : maxDays;
    const DAY = 86400000;
    const byId = {};
    transactions.forEach(t => { byId[t.id] = t; });
    const used = new Set(transactions.filter(t => t.source === 'paypal' && t.linkedId).map(t => t.id));
    const paypal = transactions.filter(t => t.source === 'paypal');
    let count = 0;
    const bankLines = transactions
      .filter(t => isPayPalBankLine(t) && !t.linkedId)
      .sort((a, b) => a.date.localeCompare(b.date));
    for (const b of bankLines) {
      const bt = Date.parse(b.date);
      let best = null, bestGap = Infinity;
      for (const p of paypal) {
        if (used.has(p.id)) continue;
        if (Math.abs(p.amount - b.amount) > 0.005) continue;
        const gap = Math.abs(Date.parse(p.date) - bt) / DAY;
        // le débit bancaire arrive en général le jour même ou quelques jours après
        if (gap <= maxDays && gap < bestGap) { best = p; bestGap = gap; }
      }
      if (best) {
        b.linkedId = best.id;
        b.duplicate = true;
        best.linkedId = b.id;
        used.add(best.id);
        count++;
      }
    }
    return count;
  }

  const api = {
    normalize, hash, parseCSV, detectDelimiter, parseAmount, parseDate, detectDateOrder,
    parseBank, parsePayPal, parseFile, reconcile, isPayPalBankLine, isPayPalHeader
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BudgetParser = api;
})(typeof window !== 'undefined' ? window : globalThis);
