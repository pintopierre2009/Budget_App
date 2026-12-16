/* Application de suivi budgétaire – logique d'interface. */
(function () {
  'use strict';
  const P = window.BudgetParser;
  const C = window.BudgetCategorize;
  const STORAGE_KEY = 'budget-app-v1';

  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
  const eur0 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const fmt = n => eur.format(n);
  const fmt0 = n => eur0.format(n);
  const MONTH_NAMES = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const MONTH_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const monthLabel = ym => { const [y, m] = ym.split('-'); return `${MONTH_NAMES[+m - 1]} ${y.slice(2)}`; };
  const monthLong = ym => { const [y, m] = ym.split('-'); return `${MONTH_LONG[+m - 1]} ${y}`; };
  const fmtDate = d => d.split('-').reverse().join('/');

  // ---------------- État ----------------
  let state = load();
  let compiledUser = [], compiledDefault = C.compile(C.DEFAULT_RULES);
  let txLimit = 300;
  compileRules();

  function defaultState() {
    return { version: 1, transactions: [], userRules: [], categories: C.DEFAULT_CATEGORIES.map(c => ({ ...c })), budgets: {} };
  }
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (s && Array.isArray(s.transactions)) return Object.assign(defaultState(), s);
    } catch (e) { /* ignore */ }
    return defaultState();
  }
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (e) { toast('Impossible d\'enregistrer : stockage du navigateur plein.'); }
  }
  function compileRules() { compiledUser = C.compile(state.userRules); }
  function catType(name) { const c = state.categories.find(x => x.name === name); return c ? c.type : 'expense'; }
  function autoCategory(t) { return C.categorize(t, compiledUser, compiledDefault, state.categories); }

  /** Transactions prises en compte dans les calculs */
  function counted(t) { return !t.duplicate && !t.excluded && catType(t.category) !== 'transfer'; }

  // ---------------- Import ----------------
  async function readFileText(file, encoding) {
    const buf = await file.arrayBuffer();
    if (encoding && encoding !== 'auto') return new TextDecoder(encoding).decode(buf);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) { return new TextDecoder('windows-1252').decode(buf); }
  }

  function addTransactions(list) {
    const existing = new Set(state.transactions.map(t => t.id));
    let added = 0;
    for (const t of list) {
      if (existing.has(t.id)) continue;
      t.category = autoCategory(t);
      state.transactions.push(t);
      existing.add(t.id);
      added++;
    }
    const matched = P.reconcile(state.transactions);
    state.transactions.sort((a, b) => b.date.localeCompare(a.date));
    save();
    return { added, skipped: list.length - added, matched };
  }

  // ---------------- PDF ----------------
  let pdfjsPromise = null;
  function loadPdfjs() {
    if (!pdfjsPromise) {
      const base = new URL('vendor/pdfjs/', document.baseURI).href;
      pdfjsPromise = import(base + 'pdf.min.mjs').then(lib => {
        lib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
        return lib;
      }).catch(err => {
        pdfjsPromise = null;
        throw new Error(location.protocol === 'file:'
          ? "La lecture des PDF ne fonctionne pas en ouvrant index.html directement : utilisez le site en ligne ou lancez « npm start »."
          : 'Impossible de charger le lecteur PDF (' + err.message + ').');
      });
    }
    return pdfjsPromise;
  }
  function isPdf(file) { return /\.pdf$/i.test(file.name) || file.type === 'application/pdf'; }

  async function readPdfPages(file) {
    const lib = await loadPdfjs();
    const buf = await file.arrayBuffer();
    let password;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        return await window.BudgetPdfStatement.extractPages(lib, new Uint8Array(buf.slice(0)), password);
      } catch (e) {
        if (e && e.name === 'PasswordException') {
          password = await askPassword(file.name, e.code === 2);
          if (password == null) throw new Error('PDF protégé par mot de passe : import annulé.');
          continue;
        }
        if (e && e.name === 'InvalidPDFException') throw new Error('Fichier PDF invalide ou endommagé.');
        throw e;
      }
    }
    throw new Error('Mot de passe incorrect.');
  }

  async function importFiles(files) {
    const log = $('#import-log');
    for (const file of files) {
      const progress = document.createElement('div');
      progress.textContent = `⏳ Lecture de ${file.name}…`;
      log.prepend(progress);
      try {
        const account = $('#imp-account').value.trim() || file.name.replace(/\.[^.]+$/, '');
        let kind, transactions, check = null, warnings = [];
        if (isPdf(file)) {
          if ($('#imp-kind').value === 'paypal') throw new Error("Les relevés PayPal en PDF ne sont pas pris en charge : téléchargez l'historique d'activité PayPal au format CSV.");
          const pages = await readPdfPages(file);
          ({ transactions, check, warnings } = window.BudgetPdfStatement.parsePdfStatement(pages, { account }));
          kind = 'pdf';
        } else {
          const text = await readFileText(file, $('#imp-encoding').value);
          ({ kind, transactions } = P.parseFile(text, { kind: $('#imp-kind').value, account }));
        }
        if (!transactions.length) throw new Error('Aucune transaction reconnue.');
        const r = addTransactions(transactions);
        const dates = transactions.map(t => t.date).sort();
        const foreign = transactions.filter(t => t.foreignUnconverted).length;
        const kindLabel = kind === 'paypal' ? 'PayPal' : kind === 'pdf' ? 'relevé bancaire PDF' : 'relevé bancaire';
        let html = `✅ <b>${esc(file.name)}</b> (${kindLabel}) : ${r.added} transaction(s) ajoutée(s)` +
          (r.skipped ? `, ${r.skipped} déjà présente(s)` : '') +
          ` — du ${fmtDate(dates[0])} au ${fmtDate(dates[dates.length - 1])}` +
          (r.matched ? `. ${r.matched} paiement(s) PayPal rapproché(s) avec le relevé bancaire (doublons masqués).` : '.') +
          (foreign ? ` ⚠️ ${foreign} paiement(s) en devise étrangère sans conversion trouvée : montant conservé dans la devise d'origine.` : '');
        if (check && check.ok) html += ` Soldes vérifiés : ${esc(fmt(check.oldBalance))} → ${esc(fmt(check.newBalance))} ✓`;
        else if (kind === 'pdf' && !check) html += ' (Soldes de début et de fin introuvables : vérifiez quelques montants dans l\'onglet Transactions.)';
        warnings.forEach(w => { html += ` ⚠️ ${esc(w)}`; });
        progress.className = warnings.length ? 'warn' : '';
        progress.innerHTML = html;
      } catch (e) {
        progress.className = 'err';
        progress.innerHTML = `❌ <b>${esc(file.name)}</b> : ${esc(e.message)}`;
      }
    }
    refresh();
  }

  // ---------------- Période ----------------
  function allMonths() {
    return Array.from(new Set(state.transactions.map(t => t.date.slice(0, 7)))).sort().reverse();
  }
  function buildPeriodSelect() {
    const sel = $('#period');
    const prev = sel.value;
    const months = allMonths();
    const years = Array.from(new Set(months.map(m => m.slice(0, 4))));
    let html = '<option value="12m">12 derniers mois</option><option value="all">Toute la période</option>';
    html += '<optgroup label="Années">' + years.map(y => `<option value="y:${y}">${y}</option>`).join('') + '</optgroup>';
    html += '<optgroup label="Mois">' + months.map(m => `<option value="m:${m}">${monthLong(m)}</option>`).join('') + '</optgroup>';
    sel.innerHTML = html;
    sel.value = Array.from(sel.options).some(o => o.value === prev) ? prev : '12m';
  }
  function periodRange() {
    const v = $('#period').value || '12m';
    const months = allMonths();
    const last = months[0] || new Date().toISOString().slice(0, 7);
    if (v.startsWith('m:')) return { from: v.slice(2), to: v.slice(2), label: monthLong(v.slice(2)), single: true };
    if (v.startsWith('y:')) return { from: v.slice(2) + '-01', to: v.slice(2) + '-12', label: v.slice(2) };
    if (v === 'all') return { from: months[months.length - 1] || last, to: last, label: 'toute la période' };
    const first = months[months.length - 1] || last;
    const from = addMonths(last, -11);
    return { from: from < first ? first : from, to: last, label: '12 derniers mois' };
  }
  function addMonths(ym, n) {
    let [y, m] = ym.split('-').map(Number);
    m += n;
    while (m < 1) { m += 12; y--; }
    while (m > 12) { m -= 12; y++; }
    return `${y}-${String(m).padStart(2, '0')}`;
  }
  function monthsBetween(from, to) {
    const out = [];
    for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
    return out;
  }
  function inRange(t, r) { const m = t.date.slice(0, 7); return m >= r.from && m <= r.to; }

  // ---------------- Tableau de bord ----------------
  function renderDashboard() {
    const empty = !state.transactions.length;
    $('#empty-state').classList.toggle('hidden', !empty);
    $('#dashboard-content').classList.toggle('hidden', empty);
    if (empty) return;

    const r = periodRange();
    const txs = state.transactions.filter(t => counted(t) && inRange(t, r));
    const income = txs.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0);
    const expense = -txs.filter(t => t.amount < 0).reduce((s, t) => s + t.amount, 0);
    const bal = income - expense;
    $('#kpi-income').textContent = fmt0(income);
    $('#kpi-expense').textContent = fmt0(expense);
    $('#kpi-balance').textContent = (bal > 0 ? '+' : '') + fmt0(bal);
    $('#kpi-rate').textContent = income > 0 ? Math.round(bal / income * 100) + ' %' : '–';

    // Dépenses par catégorie (net des remboursements classés dans la même catégorie)
    const byCat = {};
    txs.forEach(t => { if (catType(t.category) === 'expense') byCat[t.category] = (byCat[t.category] || 0) - t.amount; });
    const cats = Object.entries(byCat).filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1]);
    const total = cats.reduce((s, [, v]) => s + v, 0);
    const max = cats.length ? cats[0][1] : 1;
    $('#cat-sub').textContent = r.label;
    $('#chart-categories').innerHTML = cats.length ? cats.map(([name, v]) => `
      <div class="hbar" data-cat="${esc(name)}" title="Voir les transactions">
        <span class="hbar-label">${esc(name)}</span>
        <span class="hbar-track"><span class="hbar-fill" style="display:block;width:${(v / max * 100).toFixed(1)}%"></span></span>
        <span class="hbar-value">${fmt0(v)} <span class="hbar-pct">${Math.round(v / total * 100)} %</span></span>
      </div>`).join('') : '<p class="muted">Aucune dépense sur la période.</p>';

    renderMonthChart(r);
    renderTopMerchants(txs);
    renderBudgetSummary();
    renderPayPalSummary();
  }

  function monthlyTotals(months) {
    const map = {};
    months.forEach(m => { map[m] = { inc: 0, exp: 0 }; });
    state.transactions.forEach(t => {
      if (!counted(t)) return;
      const m = t.date.slice(0, 7);
      if (!map[m]) return;
      if (t.amount > 0) map[m].inc += t.amount; else map[m].exp -= t.amount;
    });
    return months.map(m => ({ m, ...map[m] }));
  }

  function niceMax(v) {
    if (v <= 0) return 100;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const k of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (k * p >= v) return k * p;
    return 10 * p;
  }

  let lastMonthRange = null, lastChartWidth = 0;
  const chartObserver = new ResizeObserver(entries => {
    const w = Math.round(entries[0].contentRect.width);
    if (lastMonthRange && w && Math.abs(w - lastChartWidth) > 4) { lastChartWidth = w; renderMonthChart(lastMonthRange); }
  });
  chartObserver.observe($('#chart-months'));
  function renderMonthChart(r) {
    let from = r.from, to = r.to;
    if (r.single) from = addMonths(to, -11);
    let months = monthsBetween(from, to);
    if (months.length > 24) months = months.slice(-24);
    const data = monthlyTotals(months);
    lastMonthRange = r;
    const W = Math.max(280, $('#chart-months').clientWidth || 600), H = 260, L = 46, B = 24, T = 8, Rp = 4;
    const max = niceMax(Math.max(...data.map(d => Math.max(d.inc, d.exp)), 1));
    const y = v => T + (H - T - B) * (1 - v / max);
    const step = (W - L - Rp) / data.length;
    const bw = Math.max(2, Math.min(18, (step - 8) / 2));
    let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Revenus et dépenses par mois">`;
    for (let i = 0; i <= 4; i++) {
      const v = max * i / 4, yy = y(v);
      svg += `<line class="${i ? 'gridline' : 'baseline'}" x1="${L}" x2="${W - Rp}" y1="${yy}" y2="${yy}"/>`;
      svg += `<text class="tick" x="${L - 6}" y="${yy + 4}" text-anchor="end">${fmt0(v).replace(/\s?€/, '')}</text>`;
    }
    const every = Math.ceil(data.length / Math.max(1, Math.floor((W - L) / 48)));
    data.forEach((d, i) => {
      const cx = L + step * i + step / 2;
      const bar = (v, x, cls) => {
        if (v <= 0) return '';
        const top = y(v), h = y(0) - top, rr = Math.min(4, h / 2, bw / 2);
        return `<path class="${cls}" d="M${x},${y(0)} V${top + rr} Q${x},${top} ${x + rr},${top} H${x + bw - rr} Q${x + bw},${top} ${x + bw},${top + rr} V${y(0)} Z"/>`;
      };
      svg += bar(d.inc, cx - bw - 1, 'bar-in') + bar(d.exp, cx + 1, 'bar-out');
      if (i % every === 0) svg += `<text class="tick" x="${cx}" y="${H - 6}" text-anchor="middle">${monthLabel(d.m)}</text>`;
      svg += `<rect class="hit" data-i="${i}" x="${L + step * i}" y="${T}" width="${step}" height="${H - T - B}"/>`;
    });
    svg += '</svg>';
    const el = $('#chart-months');
    el.innerHTML = svg;
    el.querySelectorAll('.hit').forEach(h => {
      const d = data[+h.dataset.i];
      h.addEventListener('mousemove', e => showTip(e, `<b>${monthLong(d.m)}</b>
        <div class="tt-row"><span><i class="sw s1"></i>Revenus</span><span>${fmt(d.inc)}</span></div>
        <div class="tt-row"><span><i class="sw s2"></i>Dépenses</span><span>${fmt(d.exp)}</span></div>
        <div class="tt-row"><span>Solde</span><span>${fmt(d.inc - d.exp)}</span></div>`));
      h.addEventListener('mouseleave', hideTip);
      h.addEventListener('click', () => { $('#period').value = 'm:' + d.m; refresh(); });
    });
    $('#months-table').innerHTML = `<table class="mini"><thead><tr><th>Mois</th><th class="num">Revenus</th><th class="num">Dépenses</th><th class="num">Solde</th></tr></thead><tbody>` +
      data.map(d => `<tr><td>${monthLong(d.m)}</td><td class="num">${fmt(d.inc)}</td><td class="num">${fmt(d.exp)}</td><td class="num">${fmt(d.inc - d.exp)}</td></tr>`).join('') + '</tbody></table>';
  }

  function merchantKey(t) {
    if (t.merchant) return t.merchant;
    let s = P.normalize(t.label)
      .replace(/^(paiement|achat|prlv|prelevement|vir|virement|carte|cb|facture carte|pmt|debit)( (par|sepa|inst|instantane|carte|cb|recu|emis|x?\d{4}))*\s*/g, '')
      .replace(/\b\d{2}[/.]\d{2}([/.]\d{2,4})?\b/g, '')
      .replace(/\b(cb|carte|x+\d+|\d+)\b/g, '')
      .replace(/[*]/g, ' ').replace(/\s+/g, ' ').trim();
    s = s.split(' ').slice(0, 3).join(' ');
    return s ? s.replace(/\b\w/g, c => c.toUpperCase()) : t.label;
  }

  function renderTopMerchants(txs) {
    const map = {};
    txs.filter(t => t.amount < 0 && catType(t.category) === 'expense').forEach(t => {
      const k = merchantKey(t);
      map[k] = map[k] || { total: 0, n: 0, cat: t.category, paypal: false };
      map[k].total -= t.amount; map[k].n++;
      if (t.source === 'paypal') map[k].paypal = true;
    });
    const top = Object.entries(map).sort((a, b) => b[1].total - a[1].total).slice(0, 10);
    $('#top-merchants').innerHTML = top.length ? `<table class="mini"><tbody>` + top.map(([k, v]) =>
      `<tr><td>${esc(k)} ${v.paypal ? '<span class="badge paypal">PayPal</span>' : ''}<span class="sub">${esc(v.cat)} · ${v.n} opération${v.n > 1 ? 's' : ''}</span></td><td class="num">${fmt(v.total)}</td></tr>`).join('') + '</tbody></table>'
      : '<p class="muted">Aucune dépense.</p>';
  }

  function budgetMonth() {
    const v = $('#period').value || '';
    return v.startsWith('m:') ? v.slice(2) : (allMonths()[0] || new Date().toISOString().slice(0, 7));
  }
  function spentByCat(months) {
    const set = new Set(months), out = {};
    state.transactions.forEach(t => {
      if (!counted(t) || !set.has(t.date.slice(0, 7)) || catType(t.category) !== 'expense') return;
      out[t.category] = (out[t.category] || 0) - t.amount;
    });
    return out;
  }

  function renderBudgetSummary() {
    const m = budgetMonth();
    const spent = spentByCat([m]);
    const entries = Object.entries(state.budgets).filter(([, v]) => v > 0);
    if (!entries.length) {
      $('#budget-summary').innerHTML = '<p class="muted">Aucun budget défini. <button class="link" data-goto="budgets">Définir des budgets</button></p>';
      return;
    }
    $('#budget-summary').innerHTML = `<p class="muted small">${monthLong(m)}</p>` + entries
      .map(([cat, b]) => ({ cat, b, s: Math.max(0, spent[cat] || 0) }))
      .sort((x, y) => y.s / y.b - x.s / x.b)
      .map(({ cat, b, s }) => {
        const pct = s / b * 100;
        const cls = pct > 100 ? 'over' : pct > 85 ? 'warn' : '';
        return `<div style="margin:8px 0"><div class="card-head" style="margin:0 0 3px"><span>${esc(cat)}</span><span class="small ${pct > 100 ? 'status over' : 'muted'}">${pct > 100 ? '⚠ ' : ''}${fmt0(s)} / ${fmt0(b)}</span></div>
          <div class="progress ${cls}"><div style="width:${Math.min(100, pct)}%"></div></div></div>`;
      }).join('');
  }

  function renderPayPalSummary() {
    const pp = state.transactions.filter(t => t.source === 'paypal');
    const bankPP = state.transactions.filter(P.isPayPalBankLine);
    const matched = bankPP.filter(t => t.duplicate).length;
    const card = $('#paypal-card');
    if (!pp.length && !bankPP.length) { card.classList.add('hidden'); return; }
    card.classList.remove('hidden');
    let msg = `${pp.length} transaction(s) PayPal importée(s). ${bankPP.length} prélèvement(s) « PayPal » sur le relevé bancaire, dont ${matched} rapproché(s) avec le détail PayPal (comptés une seule fois, avec le vrai marchand).`;
    const unmatched = bankPP.length - matched;
    if (unmatched > 0) msg += ` ${unmatched} prélèvement(s) PayPal sans correspondance : ${pp.length ? 'vérifiez que l\'historique PayPal couvre la même période' : 'importez votre historique PayPal pour connaître le détail de ces achats'}.`;
    $('#paypal-summary').textContent = msg;
  }

  // ---------------- Transactions ----------------
  function categoryOptions(selected) {
    const groups = { expense: 'Dépenses', income: 'Revenus', transfer: 'Ignorées' };
    return Object.entries(groups).map(([type, label]) => `<optgroup label="${label}">` +
      state.categories.filter(c => c.type === type).map(c => `<option${c.name === selected ? ' selected' : ''}>${esc(c.name)}</option>`).join('') + '</optgroup>').join('');
  }

  function filteredTransactions() {
    const r = periodRange();
    const q = P.normalize($('#f-search').value);
    const cat = $('#f-category').value, src = $('#f-source').value, kind = $('#f-kind').value;
    const showHidden = $('#f-hidden').checked;
    return state.transactions.filter(t => inRange(t, r) &&
      (showHidden || (!t.duplicate && !t.excluded)) &&
      (!q || P.normalize(t.label + ' ' + (t.note || '')).includes(q)) &&
      (!cat || t.category === cat) && (!src || t.source === src) &&
      (!kind || (kind === 'expense' ? t.amount < 0 : t.amount > 0)));
  }

  function renderTransactions() {
    const fc = $('#f-category'), prev = fc.value;
    fc.innerHTML = '<option value="">Toutes les catégories</option>' + categoryOptions(prev);
    fc.value = prev;
    const list = filteredTransactions();
    const sum = list.filter(t => !t.duplicate && !t.excluded).reduce((s, t) => s + t.amount, 0);
    $('#tx-count').textContent = `${list.length} transaction(s) · ${periodRange().label} · total ${fmt(sum)}`;
    const rows = list.slice(0, txLimit).map(t => {
      const link = t.linkedId && state.transactions.find(x => x.id === t.linkedId);
      let sub = '';
      if (t.duplicate) sub = `Doublon du paiement PayPal « ${esc(link ? link.label : '')} » — non compté`;
      else if (t.source === 'paypal' && link) sub = `Rapproché du prélèvement bancaire du ${fmtDate(link.date)}`;
      if (t.originalAmount) sub += (sub ? ' · ' : '') + `Montant d'origine : ${esc(t.originalAmount)}`;
      if (t.excluded) sub += (sub ? ' · ' : '') + 'Exclu des calculs';
      return `<tr data-id="${t.id}" class="${t.duplicate ? 'duplicate' : ''} ${t.excluded ? 'excluded' : ''}">
        <td class="num">${fmtDate(t.date)}</td>
        <td class="label-cell"><span class="lbl">${esc(t.label)}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</td>
        <td><span class="badge ${t.source}">${t.source === 'paypal' ? 'PayPal' : esc(t.account)}</span></td>
        <td><select class="cat-select">${categoryOptions(t.category)}</select></td>
        <td class="num ${t.amount > 0 ? 'pos' : ''}">${t.amount > 0 ? '+' : ''}${fmt(t.amount)}</td>
        <td><button class="icon-btn toggle-excl" title="${t.excluded ? 'Réinclure' : 'Exclure des calculs'}">${t.excluded ? '↩' : '⊘'}</button></td>
      </tr>`;
    });
    if (list.length > txLimit) rows.push(`<tr><td colspan="6" style="text-align:center"><button class="btn" id="more-tx">Afficher plus (${list.length - txLimit} restantes)</button></td></tr>`);
    $('#tx-body').innerHTML = rows.join('') || '<tr><td colspan="6" class="muted">Aucune transaction.</td></tr>';
  }

  async function onCategoryChange(t, newCat) {
    t.category = newCat;
    t.manual = true;
    const key = merchantKey(t);
    const similar = state.transactions.filter(x => x !== t && !x.manual && x.category !== newCat && merchantKey(x) === key);
    if (key && await ask(`Créer une règle « ${key} » → ${newCat} ?`, `Elle s'appliquera aux futurs imports` + (similar.length ? ` et à ${similar.length} transaction(s) similaire(s) déjà importée(s).` : '.'), 'Créer la règle', 'Non, juste celle-ci')) {
      state.userRules.unshift({ pattern: key, category: newCat });
      compileRules();
      similar.forEach(x => { x.category = newCat; });
    }
    save();
    refresh();
  }

  // ---------------- Budgets ----------------
  function renderBudgets() {
    const m = budgetMonth();
    $('#budget-month').textContent = monthLong(m);
    const spent = spentByCat([m]);
    const last3 = spentByCat([addMonths(m, -2), addMonths(m, -1), m]);
    $('#budget-list').innerHTML = state.categories.filter(c => c.type === 'expense').map(c => {
      const b = state.budgets[c.name] || 0, s = Math.max(0, spent[c.name] || 0);
      const pct = b ? s / b * 100 : 0;
      const cls = !b ? '' : pct > 100 ? 'over' : pct > 85 ? 'warn' : '';
      const status = !b ? `<span class="muted">${fmt0(s)} dépensés</span>` :
        pct > 100 ? `<span class="status over">⚠ Dépassé de ${fmt0(s - b)}</span>` : `<span class="muted">${fmt0(s)} · reste ${fmt0(b - s)}</span>`;
      return `<div class="budget"><span>${esc(c.name)}</span>
        <div class="progress ${cls}"><div style="width:${b ? Math.min(100, pct) : 0}%"></div></div>
        <span class="status">${status}</span>
        <span class="small muted"><input type="number" min="0" step="10" data-budget="${esc(c.name)}" value="${b || ''}" placeholder="0"> € · moy. ${fmt0(Math.max(0, last3[c.name] || 0) / 3)}</span></div>`;
    }).join('');
  }

  // ---------------- Règles & catégories ----------------
  function renderRules() {
    $('#rule-category').innerHTML = categoryOptions();
    $('#rule-list').innerHTML = state.userRules.map((r, i) =>
      `<li><span>« ${esc(r.pattern)} » → <b>${esc(r.category)}</b></span><button class="icon-btn" data-del-rule="${i}" title="Supprimer">✕</button></li>`).join('') ||
      '<li class="muted">Aucune règle personnelle. Changer la catégorie d\'une transaction propose d\'en créer une.</li>';
    const counts = {};
    state.transactions.forEach(t => { counts[t.category] = (counts[t.category] || 0) + 1; });
    const typeLabel = { expense: 'Dépense', income: 'Revenu', transfer: 'Ignorée' };
    $('#cat-list').innerHTML = state.categories.map((c, i) =>
      `<li><span>${esc(c.name)} <span class="badge">${typeLabel[c.type]}</span> <span class="muted small">${counts[c.name] || 0} opération(s)</span></span>
       ${c.name === 'Non catégorisé' ? '' : `<button class="icon-btn" data-del-cat="${i}" title="Supprimer">✕</button>`}</li>`).join('');
  }

  // ---------------- Outils ----------------
  const tip = $('#tooltip');
  function showTip(e, html) {
    tip.innerHTML = html;
    tip.classList.remove('hidden');
    const w = tip.offsetWidth;
    tip.style.left = Math.min(window.innerWidth - w - 8, e.clientX + 14) + 'px';
    tip.style.top = (e.clientY + 14) + 'px';
  }
  function hideTip() { tip.classList.add('hidden'); }
  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3500);
  }
  /** Boîte de dialogue intégrée (les confirm() natifs sont bloqués dans certains cadres). */
  function ask(title, text, okLabel, cancelLabel, withInput) {
    return new Promise(resolve => {
      const dlg = $('#dialog');
      const input = $('#dlg-input');
      input.value = '';
      input.classList.toggle('hidden', !withInput);
      $('#dlg-title').textContent = title;
      $('#dlg-text').textContent = text || '';
      $('#dlg-ok').textContent = okLabel || 'OK';
      $('#dlg-cancel').textContent = cancelLabel || 'Annuler';
      const done = v => { dlg.classList.add('hidden'); $('#dlg-ok').onclick = $('#dlg-cancel').onclick = null; document.removeEventListener('keydown', onKey); resolve(v); };
      const onKey = e => { if (e.key === 'Escape') done(withInput ? null : false); };
      $('#dlg-ok').onclick = () => done(withInput ? input.value : true);
      input.onkeydown = e => { if (e.key === 'Enter') done(input.value); };
      $('#dlg-cancel').onclick = () => done(withInput ? null : false);
      document.addEventListener('keydown', onKey);
      dlg.classList.remove('hidden');
      (withInput ? input : $('#dlg-ok')).focus();
    });
  }
  function askPassword(name, retry) {
    return ask(retry ? 'Mot de passe incorrect' : 'PDF protégé', `Saisissez le mot de passe de « ${name} ». Il sert uniquement à ouvrir le fichier et n'est pas enregistré.`, 'Ouvrir', 'Annuler', true);
  }
  let dl = null;
  if (window.claude && typeof window.claude.use === 'function') {
    Promise.resolve(window.claude.use('downloads')).then(d => { dl = d; }).catch(() => {});
  }
  async function download(name, content, type) {
    if (dl) {
      try { await dl.save({ filename: name, data: content }); toast('Fichier enregistré'); }
      catch (e) { if (e && e.code !== 'declined') toast('Téléchargement impossible ici.'); }
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function showView(name) {
    $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === name));
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
    refresh();
  }
  function currentView() { const t = $('.tab.active'); return t ? t.dataset.view : 'dashboard'; }

  function refresh() {
    buildPeriodSelect();
    const v = currentView();
    if (v === 'dashboard') renderDashboard();
    if (v === 'transactions') renderTransactions();
    if (v === 'budgets') renderBudgets();
    if (v === 'rules') renderRules();
  }

  // ---------------- Événements ----------------
  $$('.tab').forEach(t => t.addEventListener('click', () => showView(t.dataset.view)));
  document.addEventListener('click', e => {
    const g = e.target.closest('[data-goto]');
    if (g) showView(g.dataset.goto);
    const bar = e.target.closest('.hbar');
    if (bar) {
      showView('transactions');
      $('#f-category').value = bar.dataset.cat;
      $('#f-kind').value = '';
      renderTransactions();
    }
  });
  $('#period').addEventListener('change', () => { txLimit = 300; refresh(); });
  ['#f-search', '#f-category', '#f-source', '#f-kind', '#f-hidden'].forEach(s =>
    $(s).addEventListener('input', () => { txLimit = 300; renderTransactions(); }));

  $('#tx-body').addEventListener('change', e => {
    if (!e.target.classList.contains('cat-select')) return;
    const t = state.transactions.find(x => x.id === e.target.closest('tr').dataset.id);
    if (t) onCategoryChange(t, e.target.value);
  });
  $('#tx-body').addEventListener('click', e => {
    if (e.target.id === 'more-tx') { txLimit += 300; renderTransactions(); return; }
    if (!e.target.classList.contains('toggle-excl')) return;
    const t = state.transactions.find(x => x.id === e.target.closest('tr').dataset.id);
    if (t) { t.excluded = !t.excluded; save(); renderTransactions(); }
  });

  $('#budget-list').addEventListener('change', e => {
    const cat = e.target.dataset.budget;
    if (cat == null) return;
    const v = parseFloat(e.target.value);
    if (v > 0) state.budgets[cat] = v; else delete state.budgets[cat];
    save();
    renderBudgets();
  });

  $('#rule-form').addEventListener('submit', e => {
    e.preventDefault();
    const pattern = $('#rule-pattern').value.trim();
    if (!pattern) return;
    state.userRules.unshift({ pattern, category: $('#rule-category').value });
    compileRules();
    const n = recategorize();
    $('#rule-pattern').value = '';
    toast(`Règle ajoutée · ${n} transaction(s) recatégorisée(s)`);
  });
  $('#rule-list').addEventListener('click', e => {
    const i = e.target.dataset.delRule;
    if (i == null) return;
    state.userRules.splice(+i, 1);
    compileRules();
    save();
    renderRules();
  });
  $('#cat-form').addEventListener('submit', e => {
    e.preventDefault();
    const name = $('#cat-name').value.trim();
    if (!name || state.categories.some(c => c.name === name)) return toast('Cette catégorie existe déjà.');
    state.categories.push({ name, type: $('#cat-type').value });
    $('#cat-name').value = '';
    save();
    renderRules();
  });
  $('#cat-list').addEventListener('click', async e => {
    const i = e.target.dataset.delCat;
    if (i == null) return;
    const cat = state.categories[+i];
    if (!await ask(`Supprimer la catégorie « ${cat.name} » ?`, 'Ses transactions passeront en « Non catégorisé ».', 'Supprimer')) return;
    state.categories.splice(+i, 1);
    state.transactions.forEach(t => { if (t.category === cat.name) { t.category = 'Non catégorisé'; t.manual = false; } });
    state.userRules = state.userRules.filter(r => r.category !== cat.name);
    delete state.budgets[cat.name];
    compileRules();
    save();
    renderRules();
  });
  function recategorize() {
    let n = 0;
    state.transactions.forEach(t => {
      if (t.manual) return;
      const c = autoCategory(t);
      if (c !== t.category) { t.category = c; n++; }
    });
    save();
    refresh();
    return n;
  }
  $('#recategorize').addEventListener('click', () => toast(`${recategorize()} transaction(s) recatégorisée(s)`));

  // Import
  const dz = $('#dropzone');
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('over'); }));
  dz.addEventListener('drop', e => importFiles(Array.from(e.dataTransfer.files)));
  $('#file-input').addEventListener('change', e => { importFiles(Array.from(e.target.files)); e.target.value = ''; });

  $('#export-json').addEventListener('click', () =>
    download(`budget-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(state, null, 1), 'application/json'));
  $('#import-json').addEventListener('change', async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const s = JSON.parse(await f.text());
      if (!Array.isArray(s.transactions)) throw new Error();
      if (!await ask('Restaurer cette sauvegarde ?', 'Les données actuelles seront remplacées.', 'Restaurer')) return;
      state = Object.assign(defaultState(), s);
      compileRules();
      save();
      toast('Sauvegarde restaurée');
      refresh();
    } catch (err) { toast('Fichier de sauvegarde invalide.'); }
  });
  $('#export-csv').addEventListener('click', () => {
    const q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lines = ['Date;Libellé;Montant;Catégorie;Source;Compte;Statut'];
    state.transactions.forEach(t => lines.push([t.date, q(t.label), String(t.amount).replace('.', ','), q(t.category), t.source, q(t.account),
      t.duplicate ? 'doublon PayPal' : t.excluded ? 'exclu' : ''].join(';')));
    download('transactions.csv', '﻿' + lines.join('\r\n'), 'text/csv');
  });
  $('#reset').addEventListener('click', async () => {
    if (!await ask('Tout effacer ?', 'Transactions, règles et budgets seront supprimés. Cette action est irréversible.', 'Tout effacer')) return;
    state = defaultState();
    compileRules();
    save();
    $('#import-log').innerHTML = '';
    refresh();
  });
  $('#load-demo').addEventListener('click', () => {
    const demo = window.BudgetDemo.generate();
    let total = 0;
    for (const f of demo) total += addTransactions(P.parseFile(f.text, { account: f.account }).transactions).added;
    if (!Object.keys(state.budgets).length) Object.assign(state.budgets, { 'Alimentation': 450, 'Restaurants & sorties': 150, 'Shopping': 200, 'Transport': 150, 'Loisirs & voyages': 100 });
    save();
    toast(`${total} transactions de démonstration chargées`);
    refresh();
  });

  refresh();
})();
