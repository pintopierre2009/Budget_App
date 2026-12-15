'use strict';
const test = require('node:test');
const assert = require('node:assert');
const P = require('../js/parser.js');
const C = require('../js/categorize.js');
const D = require('../js/demo.js');

test('parseAmount gère les formats FR et EN', () => {
  assert.strictEqual(P.parseAmount('1 234,56'), 1234.56);
  assert.strictEqual(P.parseAmount('-12,50 €'), -12.5);
  assert.strictEqual(P.parseAmount('1,234.56'), 1234.56);
  assert.strictEqual(P.parseAmount('1.234,56'), 1234.56);
  assert.strictEqual(P.parseAmount('+45'), 45);
  assert.strictEqual(P.parseAmount('(10.00)'), -10);
  assert.strictEqual(P.parseAmount('12,00-'), -12);
  assert.ok(isNaN(P.parseAmount('')));
  assert.ok(isNaN(P.parseAmount('abc')));
});

test('parseDate gère plusieurs formats', () => {
  assert.strictEqual(P.parseDate('03/11/2026'), '2026-11-03');
  assert.strictEqual(P.parseDate('03/11/26'), '2026-11-03');
  assert.strictEqual(P.parseDate('2026-11-03'), '2026-11-03');
  assert.strictEqual(P.parseDate('11/03/2026', 'mdy'), '2026-11-03');
  assert.strictEqual(P.parseDate('3 nov. 2026'), '2026-11-03');
  assert.strictEqual(P.parseDate('31/02/2026'), null);
  assert.strictEqual(P.detectDateOrder(['12/25/2026', '01/02/2026']), 'mdy');
});

test('relevé avec préambule et colonnes Débit/Crédit', () => {
  const csv = 'Compte courant;\nSolde au 30/11/2026;1 000,00\n\nDate;Libellé;Débit euros;Crédit euros;\n' +
    '02/11/2026;"CB LIDL 01/11";23,40;;\n01/11/2026;VIR SALAIRE;;2 000,00;\nTotal;;23,40;2 000,00;\n';
  const { kind, transactions } = P.parseFile(csv, { account: 'CC' });
  assert.strictEqual(kind, 'bank');
  assert.strictEqual(transactions.length, 2);
  assert.deepStrictEqual(transactions.map(t => t.amount), [-23.4, 2000]);
  assert.strictEqual(transactions[0].date, '2026-11-02');
});

test('relevé avec colonne Montant unique (virgule)', () => {
  const csv = 'Date operation,Date valeur,Libelle,Montant,Devise\n2026-10-05,2026-10-06,PRLV EDF,-54.20,EUR\n2026-10-07,2026-10-07,CB MONOPRIX,"-1,234.00",EUR\n';
  const { transactions } = P.parseFile(csv);
  assert.deepStrictEqual(transactions.map(t => [t.date, t.label, t.amount]),
    [['2026-10-05', 'PRLV EDF', -54.2], ['2026-10-07', 'CB MONOPRIX', -1234]]);
});

test('historique PayPal en anglais : filtre les approvisionnements et autorisations', () => {
  const csv = '"Date","Time","TimeZone","Name","Type","Status","Currency","Gross","Fee","Net","Transaction ID","Reference Txn ID","Item Title"\n' +
    '"11/20/2026","10:00:00","PST","Shop Inc","Express Checkout Payment","Completed","EUR","-30.00","0.00","-30.00","A1","","Shoes"\n' +
    '"11/20/2026","10:00:00","PST","","Bank Deposit to PP Account","Completed","EUR","30.00","0.00","30.00","A2","A1",""\n' +
    '"11/21/2026","10:00:00","PST","Other","General Authorization","Pending","EUR","-5.00","0.00","-5.00","A3","",""\n' +
    '"11/22/2026","10:00:00","PST","Bad","Express Checkout Payment","Denied","EUR","-9.00","0.00","-9.00","A4","",""\n';
  const { kind, transactions } = P.parseFile(csv);
  assert.strictEqual(kind, 'paypal');
  assert.strictEqual(transactions.length, 1);
  assert.strictEqual(transactions[0].label, 'Shop Inc – Shoes');
  assert.strictEqual(transactions[0].amount, -30);
});

test('données de démo : parsing, conversion de devise et rapprochement', () => {
  const [bankFile, ppFile] = D.generate();
  const bank = P.parseFile(bankFile.text, { account: bankFile.account });
  const pp = P.parseFile(ppFile.text);
  assert.strictEqual(bank.kind, 'bank');
  assert.strictEqual(pp.kind, 'paypal');
  assert.ok(pp.transactions.every(t => !/virement|conversion/i.test(t.paypalType)));
  const steam = pp.transactions.filter(t => t.merchant === 'Steam Games');
  assert.ok(steam.length >= 1);
  assert.ok(steam.every(t => t.originalAmount && /USD/.test(t.originalAmount) && !t.foreignUnconverted));

  const all = bank.transactions.concat(pp.transactions);
  P.reconcile(all);
  const bankPP = all.filter(P.isPayPalBankLine);
  assert.ok(bankPP.length > 0);
  assert.strictEqual(bankPP.filter(t => !t.duplicate).length, 0, 'chaque ligne PayPal du relevé doit être rapprochée');

  // ré-import idempotent : mêmes identifiants
  const again = P.parseFile(bankFile.text, { account: bankFile.account });
  assert.deepStrictEqual(again.transactions.map(t => t.id), bank.transactions.map(t => t.id));
  assert.strictEqual(new Set(bank.transactions.map(t => t.id)).size, bank.transactions.length);
});

test('catégorisation', () => {
  const user = C.compile([{ pattern: 'dupont', category: 'Alimentation' }]);
  const def = C.compile(C.DEFAULT_RULES);
  const cat = (label, amount) => C.categorize({ label, amount }, user, def, C.DEFAULT_CATEGORIES);
  assert.strictEqual(cat('CB CARREFOUR MARKET 02/11', -30), 'Alimentation');
  assert.strictEqual(cat('VIR SEPA RECU SALAIRE', 2000), 'Salaire');
  assert.strictEqual(cat('CB BUREAU VALLEE', -10), 'Non catégorisé'); // « eau » ne doit pas matcher « bureau »
  assert.strictEqual(cat('BOULANGERIE DUPONT', -3), 'Alimentation'); // règle perso prioritaire
  assert.strictEqual(cat('AMAZON REMBT', 25), 'Remboursements');
  assert.strictEqual(cat('VIR PERMANENT VERS LIVRET A', -200), 'Épargne & virements internes');
  assert.strictEqual(cat('CB CAFE DE FLORE', -5), 'Restaurants & sorties');
  assert.strictEqual(cat('VIR CAF', 100), 'Aides & allocations');
});
