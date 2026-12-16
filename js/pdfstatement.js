/*
 * Lecture des relevés bancaires PDF.
 *
 * Entrée : le texte de chaque page avec sa position (tel que pdf.js le fournit) :
 *   pages = [[{ str, x, y, w, h }, ...], ...]   (y croissant vers le haut, comme en PDF)
 * Les éléments sont regroupés en lignes, puis en cellules selon les espaces
 * horizontaux. Une ligne d'opération commence par une date et se termine par
 * un ou deux montants ; les colonnes Débit / Crédit / Solde de l'en-tête
 * servent à déterminer le signe. Les lignes suivantes sans date ni montant
 * complètent le libellé.
 *
 * Aucune dépendance au navigateur : testable sous Node.
 */
(function (root) {
  'use strict';
  const P = root.BudgetParser || (typeof require !== 'undefined' ? require('./parser.js') : null);
  const normalize = P.normalize;

  const MONTHS = {
    jan: 1, janv: 1, janvier: 1, fev: 2, fevr: 2, fevrier: 2, mar: 3, mars: 3, avr: 4, avril: 4,
    mai: 5, juin: 6, juil: 7, juillet: 7, aou: 8, aout: 8, sep: 9, sept: 9, septembre: 9,
    oct: 10, octobre: 10, nov: 11, novembre: 11, dec: 12, decembre: 12,
    feb: 2, apr: 4, may: 5, jun: 6, jul: 7, aug: 8
  };

  // Montant : 1 234,56 | 1.234,56 | -12,50 | 12,50- | +3,00 | 1,234.56 | 12,50 € | 12.50 EUR
  const AMOUNT_RE = /^[-+]?\s?(\d{1,3}(?:[   .,']\d{3})+|\d+)[.,]\d{2}\s?(?:€|eur)?\s?-?$/i;
  // Date en début de cellule : 05/11, 05.11, 05/11/26, 05/11/2026, 05-11-2026, 5 nov., 05 NOV 2026
  const DATE_RE = /^(\d{1,2})\s?[/.\-]\s?(\d{1,2})(?:\s?[/.\-]\s?(\d{2,4}))?(?=\s|$)/;
  const DATE_TXT_RE = /^(\d{1,2})\s+([a-zéû]{3,9})\.?(?:\s+(\d{4}))?(?=\s|$)/i;

  const SUMMARY_RE = /^(ancien solde|nouveau solde|solde (precedent|crediteur|debiteur|au|final|initial|de fin|en debut|en fin|disponible)|total|sous[- ]total|report|a reporter|montant total|totaux)/;
  const OLD_BAL_RE = /(ancien solde|solde precedent|solde initial|solde en debut|solde de debut|solde d'ouverture|opening balance)/;
  const NEW_BAL_RE = /(nouveau solde|solde final|solde en fin|solde de fin|solde de cloture|closing balance)/;

  function isAmount(s) { return AMOUNT_RE.test(String(s).trim()); }

  // ---------- Reconstruction des lignes et cellules ----------
  function buildLines(items) {
    const its = items
      .filter(i => i && i.str != null && String(i.str).trim() !== '')
      .map(i => ({ str: String(i.str), x: +i.x, y: +i.y, w: Math.max(0, +i.w || 0), h: Math.max(1, +i.h || 8) }))
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const lines = [];
    for (const it of its) {
      const tol = Math.max(2, it.h * 0.45);
      let line = null;
      for (let k = lines.length - 1; k >= 0 && k >= lines.length - 3; k--) {
        if (Math.abs(lines[k].y - it.y) <= tol) { line = lines[k]; break; }
      }
      if (!line) { line = { y: it.y, h: it.h, items: [] }; lines.push(line); }
      line.items.push(it);
    }
    lines.forEach(l => {
      l.items.sort((a, b) => a.x - b.x);
      l.cells = toCells(l.items);
      l.text = l.cells.map(c => c.text).join(' ');
      l.x = l.cells.length ? l.cells[0].x : 0;
    });
    return lines;
  }

  function toCells(items) {
    const cells = [];
    let cur = null;
    for (const it of items) {
      const cw = it.str.length ? (it.w / it.str.length) || it.h * 0.5 : it.h * 0.5;
      if (cur) {
        const gap = it.x - cur.xEnd;
        if (gap < Math.max(cw, it.h * 0.5) * 1.6) {
          cur.text += (gap > cw * 0.2 && !/\s$/.test(cur.text) && !/^\s/.test(it.str) ? ' ' : '') + it.str;
          cur.xEnd = Math.max(cur.xEnd, it.x + it.w);
          continue;
        }
        cells.push(cur);
      }
      cur = { text: it.str, x: it.x, xEnd: it.x + it.w };
    }
    if (cur) cells.push(cur);
    cells.forEach(c => { c.text = c.text.replace(/\s+/g, ' ').trim(); });
    return cells.filter(c => c.text);
  }

  // ---------- Dates ----------
  function readDate(text) {
    let m = text.match(DATE_RE);
    if (m && +m[1] >= 1 && +m[1] <= 31 && +m[2] >= 1 && +m[2] <= 12) {
      return { d: +m[1], m: +m[2], y: m[3] ? fullYear(m[3]) : null, len: m[0].length };
    }
    m = text.match(DATE_TXT_RE);
    if (m) {
      const mo = MONTHS[normalize(m[2]).replace(/\.$/, '')];
      if (mo && +m[1] >= 1 && +m[1] <= 31) return { d: +m[1], m: mo, y: m[3] ? +m[3] : null, len: m[0].length };
    }
    return null;
  }
  function fullYear(y) { y = parseInt(y, 10); return y < 100 ? 2000 + y : y; }
  const pad = n => String(n).padStart(2, '0');

  /** Date de fin de période du relevé (pour compléter les dates sans année). */
  function findStatementEnd(allText) {
    const t = normalize(allText);
    const D = '(\\d{1,2})[/.\\-](\\d{1,2})[/.\\-](\\d{2,4})';
    let m = t.match(new RegExp('(?:du|periode du|from)\\s+' + D + '\\s+(?:au|to)\\s+' + D));
    if (m) return { y: fullYear(m[6]), m: +m[5], d: +m[4] };
    m = t.match(new RegExp('(?:au|arrete au|solde au|date d\'arrete|edite le|releve du)\\s*:?\\s*' + D));
    if (m) return { y: fullYear(m[3]), m: +m[2], d: +m[1] };
    m = t.match(/(?:du|periode du)\s+\d{1,2}(?:er)?\s+[a-z]+\s+(?:\d{4}\s+)?au\s+(\d{1,2})\s+([a-z]+)\.?\s+(\d{4})/);
    if (m && MONTHS[m[2]]) return { y: +m[3], m: MONTHS[m[2]], d: +m[1] };
    // à défaut : la date complète la plus récente trouvée dans le document
    let best = null;
    const re = new RegExp(D, 'g');
    while ((m = re.exec(t))) {
      const y = fullYear(m[3]), mo = +m[2], d = +m[1];
      if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) continue;
      const v = y * 10000 + mo * 100 + d;
      if (!best || v > best.v) best = { y, m: mo, d, v };
    }
    return best;
  }

  function toISO(dt, end) {
    let y = dt.y;
    if (!y) {
      if (!end) return null;
      y = end.y;
      // relevé de janvier contenant des opérations de décembre
      if (dt.m > end.m + 1) y--;
    }
    const iso = `${y}-${pad(dt.m)}-${pad(dt.d)}`;
    const t = new Date(iso + 'T00:00:00Z');
    return t.getUTCMonth() + 1 === dt.m ? iso : null;
  }

  // ---------- Colonnes ----------
  function findColumns(line) {
    const cols = {};
    for (const c of line.cells) {
      const n = normalize(c.text);
      if (/^(debit|debits|debit eur|debit euros|debit en euros|montant debit|sorties?|montant sortant|paid out|withdrawals?)\b/.test(n)) cols.debit = c;
      else if (/^(credit|credits|credit eur|credit euros|credit en euros|montant credit|entrees?|montant entrant|paid in|deposits?)\b/.test(n)) cols.credit = c;
      else if (/^(solde|balance)\b/.test(n)) cols.balance = c;
      else if (/^(montant|amount|somme)\b/.test(n)) cols.amount = c;
    }
    const hasDate = line.cells.some(c => /^date|^jour/.test(normalize(c.text)));
    if ((cols.debit && cols.credit) || (hasDate && (cols.amount || cols.debit || cols.credit))) return cols;
    return null;
  }

  const center = c => (c.x + c.xEnd) / 2;
  /** Colonne la plus proche d'une cellule montant (comparaison des bords droits et des centres). */
  function nearestColumn(cell, cols) {
    let best = null, bestD = Infinity;
    for (const k of ['debit', 'credit', 'balance', 'amount']) {
      const c = cols[k];
      if (!c) continue;
      const d = Math.min(Math.abs(c.xEnd - cell.xEnd), Math.abs(center(c) - center(cell)));
      if (d < bestD) { bestD = d; best = k; }
    }
    return best;
  }

  const CREDIT_HINT = /(vir(ement)?\s*(sepa\s*)?(recu|inst(antane)? recu|de\s)|\bvir\s+de\b|remise|salaire|paie\b|avoir|rembours|rembt|\bremb\b|versement|depot|interets crediteurs|allocation|prime|caf\b|cpam|credit\b)/;

  function signedAmount(cell, cols, label) {
    const raw = cell.text.trim();
    let v = P.parseAmount(raw.replace(/\s?(€|eur)$/i, ''));
    if (isNaN(v)) return NaN;
    if (/^-|-$/.test(raw)) return -Math.abs(v);
    if (/^\+/.test(raw)) return Math.abs(v);
    const col = cols && nearestColumn(cell, cols);
    if (col === 'debit') return -Math.abs(v);
    if (col === 'credit') return Math.abs(v);
    if (col === 'amount') return v; // colonne unique : montant non signé = crédit
    return CREDIT_HINT.test(normalize(label)) ? Math.abs(v) : -Math.abs(v);
  }

  // ---------- Analyse ----------
  function parsePdfStatement(pages, opts) {
    opts = opts || {};
    const pageLines = pages.map(buildLines);
    const allText = pageLines.map(ls => ls.map(l => l.text).join('\n')).join('\n');
    if (allText.replace(/\s/g, '').length < 20) {
      throw new Error('Ce PDF ne contient pas de texte exploitable (document scanné ?). Exportez plutôt le relevé en CSV depuis votre banque.');
    }
    const end = findStatementEnd(allText);
    const out = [];
    const warnings = [];
    let cols = null, current = null, contLines = 0;
    let oldBal = null, newBal = null;
    const seen = {};
    let noYear = false;

    const balanceValue = (line) => {
      const amts = line.cells.filter(c => isAmount(c.text));
      if (!amts.length) return null;
      const c = amts[amts.length - 1];
      let v = P.parseAmount(c.text.replace(/\s?(€|eur)$/i, ''));
      const n = normalize(line.text);
      if (/debiteur/.test(n) || (cols && nearestColumn(c, cols) === 'debit' && v > 0)) v = -Math.abs(v);
      return v;
    };

    for (const lines of pageLines) {
      current = null; // un libellé ne se poursuit pas sur la page suivante
      for (const line of lines) {
        const n = normalize(line.text);
        const headerCols = findColumns(line);
        if (headerCols) { cols = headerCols; current = null; continue; }

        if (OLD_BAL_RE.test(n) && oldBal == null) { const v = balanceValue(line); if (v != null) oldBal = v; current = null; continue; }
        if (NEW_BAL_RE.test(n)) { const v = balanceValue(line); if (v != null) newBal = v; current = null; continue; }

        const first = line.cells[0];
        const dt = first && readDate(first.text);
        // montants en fin de ligne (cellules entières)
        const amountCells = [];
        for (let k = line.cells.length - 1; k >= 1 && amountCells.length < 3; k--) {
          if (isAmount(line.cells[k].text)) amountCells.unshift(line.cells[k]); else break;
        }

        if (dt && amountCells.length) {
          // libellé : reste de la 1re cellule + cellules intermédiaires, sans la date de valeur
          let rest = first.text.slice(dt.len).trim();
          const restDate = readDate(rest);
          if (restDate) rest = rest.slice(restDate.len).trim();
          const mid = line.cells.slice(1, line.cells.length - amountCells.length).map(c => c.text);
          let parts = (rest ? [rest] : []).concat(mid);
          if (parts.length && readDate(parts[0]) && readDate(parts[0]).len === parts[0].length) parts.shift();
          if (parts.length > 1 && readDate(parts[parts.length - 1]) && readDate(parts[parts.length - 1]).len === parts[parts.length - 1].length) parts.pop();
          let label = parts.join(' ').replace(/\s+/g, ' ').trim();
          // une date de valeur collée à la fin du libellé
          label = label.replace(/\s+\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?$/, '').trim();
          if (SUMMARY_RE.test(normalize(label))) { current = null; continue; }

          // choix du montant de l'opération : on ignore la colonne Solde
          let cell = amountCells[0];
          if (cols && cols.balance && amountCells.length > 1) {
            const notBal = amountCells.filter(c => nearestColumn(c, cols) !== 'balance');
            cell = notBal[notBal.length - 1] || amountCells[0];
          } else if (amountCells.length > 1 && !cols) {
            cell = amountCells[0];
          } else if (cols && amountCells.length > 1) {
            cell = amountCells.find(c => nearestColumn(c, cols) !== 'balance') || amountCells[0];
          }
          const amount = signedAmount(cell, cols, label);
          const date = toISO(dt, end);
          if (!date) { noYear = true; continue; }
          if (isNaN(amount) || amount === 0) continue;
          current = { date, label: label || 'Opération', amount, x: first.x };
          out.push(current);
          contLines = 0;
          continue;
        }

        // ligne de complément du libellé
        if (current && !dt && !amountCells.length && contLines < 3 && line.cells.length <= 3 && line.x > current.x + 4 &&
            !SUMMARY_RE.test(n) && !/^(page|p\.)\s*\d|^\d+\s*\/\s*\d+$|^date\b|www\.|^iban|^bic|^rib\b|^tel|^n[°o] |^releve/.test(n) &&
            line.text.length < 120) {
          current.label = (current.label + ' ' + line.text).replace(/\s+/g, ' ').trim();
          contLines++;
          continue;
        }
        if (dt || amountCells.length || line.cells.length > 3) current = null;
      }
    }

    if (noYear && !out.length) throw new Error("Impossible de déterminer l'année des opérations (aucune date complète dans le relevé).");
    if (!out.length) throw new Error("Aucune opération reconnue dans ce PDF. Le format de ce relevé n'est peut-être pas pris en charge : essayez l'export CSV de votre banque.");

    const transactions = out.map(t => {
      const key = `bank|${opts.account || ''}|${t.date}|${t.amount}|${normalize(t.label)}`;
      seen[key] = (seen[key] || 0) + 1;
      return { id: 'b' + P.hash(key + '|' + seen[key]), date: t.date, label: t.label, amount: t.amount, source: 'bank', account: opts.account || 'Compte bancaire', fromPdf: true };
    });

    let check = null;
    if (oldBal != null && newBal != null) {
      const sum = Math.round(transactions.reduce((s, t) => s + t.amount, 0) * 100) / 100;
      const diff = Math.round((oldBal + sum - newBal) * 100) / 100;
      check = { oldBalance: oldBal, newBalance: newBal, sum, diff, ok: Math.abs(diff) < 0.02 };
      if (!check.ok) warnings.push(`Le total des opérations lues (${sum.toFixed(2)}) ne correspond pas à l'écart entre ancien et nouveau solde (${(newBal - oldBal).toFixed(2)}) : vérifiez les montants importés.`);
    }
    return { transactions, check, warnings };
  }

  /**
   * Extrait le texte positionné de chaque page avec pdf.js (navigateur ou Node).
   * pdfjsLib : module pdf.js chargé ; data : Uint8Array du fichier.
   */
  async function extractPages(pdfjsLib, data, password) {
    const task = pdfjsLib.getDocument({ data, password, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
    const doc = await task.promise;
    const pages = [];
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const tc = await page.getTextContent();
        pages.push(tc.items.filter(it => typeof it.str === 'string').map(it => ({
          str: it.str,
          x: it.transform[4],
          y: it.transform[5],
          w: it.width,
          h: it.height || Math.hypot(it.transform[2], it.transform[3]) || 8
        })));
        page.cleanup();
      }
    } finally {
      task.destroy();
    }
    return pages;
  }

  const api = { parsePdfStatement, extractPages, buildLines, findStatementEnd, readDate, isAmount };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BudgetPdfStatement = api;
})(typeof window !== 'undefined' ? window : globalThis);
