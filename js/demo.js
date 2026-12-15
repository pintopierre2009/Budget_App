/*
 * Générateur de données de démonstration (fictives) : un relevé bancaire CSV
 * au format « banque française » et un historique d'activité PayPal CSV.
 * Déterministe : produit toujours les mêmes fichiers.
 */
(function (root) {
  'use strict';

  function rng(seed) {
    return function () {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const pad = n => String(n).padStart(2, '0');
  const fr = n => n.toFixed(2).replace('.', ',');
  const frDate = d => `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  const day = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
  const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

  function generate(opts) {
    opts = opts || {};
    const r = rng(opts.seed || 42);
    const pick = a => a[Math.floor(r() * a.length)];
    const amt = (min, max) => Math.round((min + r() * (max - min)) * 100) / 100;
    const endY = opts.year || 2026, endM = opts.month || 11, nMonths = opts.months || 6;

    const bank = [];   // {date, label, amount}
    const paypal = []; // lignes PayPal
    let txn = 1000;
    const tid = () => '9' + (txn++) + 'AB' + Math.floor(r() * 1e6) + 'X';

    function ppPurchase(date, merchant, item, amount, currency, eurAmount) {
      const id = tid();
      paypal.push({ date, name: merchant, type: 'Paiement Express Checkout', cur: currency || 'EUR', net: -amount, id, item });
      let eurVal = amount;
      if (currency && currency !== 'EUR') {
        eurVal = eurAmount;
        paypal.push({ date, name: '', type: 'Conversion de devise générale', cur: 'EUR', net: -eurAmount, id: tid(), ref: id });
        paypal.push({ date, name: '', type: 'Conversion de devise générale', cur: currency, net: amount, id: tid(), ref: id });
      }
      paypal.push({ date, name: '', type: 'Virement bancaire sur le compte PayPal', cur: 'EUR', net: eurVal, id: tid(), ref: id });
      bank.push({ date: addDays(date, 1 + Math.floor(r() * 3)), label: `PRLV SEPA PAYPAL EUROPE S.A.R.L. ET CIE S.C.A ${Math.floor(r() * 1e10)}/PAYPAL`, amount: -eurVal });
    }

    for (let k = nMonths - 1; k >= 0; k--) {
      let y = endY, m = endM - k;
      while (m < 1) { m += 12; y--; }
      bank.push({ date: day(y, m, 1), label: 'VIR SEPA RECU /DE ACME SOLUTIONS SAS /MOTIF SALAIRE ' + pad(m) + '/' + y, amount: 2480 + (m === 12 ? 1200 : 0) });
      bank.push({ date: day(y, m, 5), label: 'PRLV SEPA FONCIA LOYER ' + pad(m), amount: -890 });
      bank.push({ date: day(y, m, 8), label: 'PRLV SEPA EDF CLIENTS PARTICULIERS', amount: -amt(55, 95) });
      bank.push({ date: day(y, m, 10), label: 'PRLV SEPA FREE MOBILE', amount: -19.99 });
      bank.push({ date: day(y, m, 12), label: 'PRLV SEPA MAIF ASSURANCE HABITATION', amount: -28.4 });
      bank.push({ date: day(y, m, 15), label: 'CB NETFLIX.COM ' + pad(14) + '/' + pad(m), amount: -13.49 });
      bank.push({ date: day(y, m, 3), label: 'VIR PERMANENT VERS LIVRET A', amount: -200 });
      bank.push({ date: day(y, m, 28), label: 'FRAIS COTISATION CARTE VISA', amount: -2.5 });
      if (m % 2 === 0) bank.push({ date: day(y, m, 6), label: 'VIR SEPA RECU /DE CAF DES HAUTS DE SEINE', amount: 112.5 });

      for (let i = 0; i < 9; i++) {
        const d = day(y, m, 1 + Math.floor(r() * 28));
        bank.push({ date: d, label: `CB ${pick(['CARREFOUR MARKET', 'LIDL', 'MONOPRIX', 'BIOCOOP', 'PICARD SURGELES', 'E.LECLERC'])} ${frDate(d).slice(0, 5)}`, amount: -amt(12, 95) });
      }
      for (let i = 0; i < 5; i++) {
        const d = day(y, m, 1 + Math.floor(r() * 28));
        bank.push({ date: d, label: `CB ${pick(['BOULANGERIE DU MARCHE', 'LE PETIT BISTROT', 'SUSHI SHOP', 'STARBUCKS', 'UBER EATS', 'PIZZA NAPOLI'])} ${frDate(d).slice(0, 5)}`, amount: -amt(4, 48) });
      }
      for (let i = 0; i < 3; i++) {
        const d = day(y, m, 1 + Math.floor(r() * 28));
        bank.push({ date: d, label: `CB ${pick(['TOTALENERGIES', 'SNCF CONNECT', 'RATP', 'INDIGO PARKING', 'ESSO'])} ${frDate(d).slice(0, 5)}`, amount: -amt(8, 70) });
      }
      if (r() < 0.7) { const d = day(y, m, 2 + Math.floor(r() * 25)); bank.push({ date: d, label: `CB PHARMACIE DE LA GARE ${frDate(d).slice(0, 5)}`, amount: -amt(6, 35) }); }
      if (r() < 0.5) { const d = day(y, m, 2 + Math.floor(r() * 25)); bank.push({ date: d, label: `RETRAIT DAB ${frDate(d).slice(0, 5)} PARIS`, amount: -pick([20, 40, 60]) }); }
      if (r() < 0.4) { const d = day(y, m, 2 + Math.floor(r() * 25)); bank.push({ date: d, label: `CB DECATHLON ${frDate(d).slice(0, 5)}`, amount: -amt(15, 120) }); }

      // Achats PayPal (apparaissent dans PayPal ET comme prélèvement « PAYPAL » à la banque)
      ppPurchase(day(y, m, 4 + Math.floor(r() * 5)), 'Spotify AB', 'Spotify Premium', 11.12);
      ppPurchase(day(y, m, 9 + Math.floor(r() * 10)), pick(['Vinted', 'eBay Marketplaces', 'Zalando SE', 'Fnac Darty']), pick(['Veste', 'Livre', 'Écouteurs', 'Chaussures']), amt(15, 90));
      if (r() < 0.6) ppPurchase(day(y, m, 15 + Math.floor(r() * 10)), 'Deliveroo France', 'Commande repas', amt(18, 38));
      if (m % 3 === 0) {
        const usd = amt(25, 60);
        ppPurchase(day(y, m, 20), 'Steam Games', 'Jeu vidéo', usd, 'USD', Math.round(usd * 0.93 * 100) / 100);
      }
      if (m % 2 === 1) {
        // Vente sur un site d'occasion : reçu sur PayPal puis viré vers la banque
        const d = day(y, m, 18), v = amt(20, 60), id = tid();
        paypal.push({ date: d, name: 'Camille Martin', type: 'Paiement reçu', cur: 'EUR', net: v, id, item: 'Vente console' });
        paypal.push({ date: addDays(d, 1), name: '', type: 'Virement standard', cur: 'EUR', net: -v, id: tid(), ref: id });
        bank.push({ date: addDays(d, 2), label: 'VIR SEPA RECU /DE PAYPAL EUROPE S.A.R.L. ET CIE', amount: v });
      }
    }

    bank.sort((a, b) => b.date - a.date);
    paypal.sort((a, b) => b.date - a.date);

    const last = bank[0].date;
    const bankCsv = [
      'Compte de Dépôt carte n° 4974XXXXXXXX1234;',
      `Solde au ${frDate(last)} 2 431,18 €;`,
      '',
      `Liste des opérations du compte entre le ${frDate(bank[bank.length - 1].date)} et le ${frDate(last)};`,
      '',
      'Date;Libellé;Débit euros;Crédit euros;'
    ].concat(bank.map(b => `${frDate(b.date)};"${b.label}";${b.amount < 0 ? fr(-b.amount) : ''};${b.amount > 0 ? fr(b.amount) : ''};`)).join('\r\n');

    const H = ['Date', 'Heure', 'Fuseau horaire', 'Nom', 'Type', 'État', 'Devise', 'Avant commission', 'Commission', 'Net',
      "De l'adresse e-mail", "À l'adresse e-mail", 'Numéro de transaction', "Titre de l'objet", 'Numéro de transaction de référence', 'Solde', 'Impact sur le solde'];
    const q = v => `"${String(v).replace(/"/g, '""')}"`;
    const ppCsv = [H.map(q).join(',')].concat(paypal.map(p => [
      frDate(p.date), `${pad(8 + Math.floor(r() * 12))}:${pad(Math.floor(r() * 60))}:${pad(Math.floor(r() * 60))}`, 'Europe/Paris',
      p.name, p.type, 'Terminé', p.cur, fr(p.net), '0,00', fr(p.net), '', '', p.id, p.item || '', p.ref || '', '0,00', p.net < 0 ? 'Débit' : 'Crédit'
    ].map(q).join(','))).join('\r\n');

    return [
      { name: 'releve-compte-courant.csv', account: 'Compte courant', text: bankCsv },
      { name: 'paypal-historique.csv', account: 'PayPal', text: ppCsv }
    ];
  }

  const api = { generate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BudgetDemo = api;
})(typeof window !== 'undefined' ? window : globalThis);
