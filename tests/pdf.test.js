'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const S = require('../js/pdfstatement.js');

const FX = path.join(__dirname, 'fixtures');
let pdfjs;
async function lib() {
  if (!pdfjs) {
    // build « legacy » de pdf.js pour Node (le navigateur utilise vendor/pdfjs)
    const base = path.join(__dirname, '..', 'node_modules', 'pdfjs-dist', 'legacy', 'build');
    pdfjs = await import(pathToFileURL(path.join(base, 'pdf.mjs')).href);
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(base, 'pdf.worker.mjs')).href;
  }
  return pdfjs;
}
async function readFixture(name) {
  const pages = await S.extractPages(await lib(), new Uint8Array(fs.readFileSync(path.join(FX, name + '.pdf'))));
  const expected = JSON.parse(fs.readFileSync(path.join(FX, name + '.expected.json'), 'utf8'));
  return { res: S.parsePdfStatement(pages, { account: 'Test' }), expected };
}

for (const [name, what] of [
  ['releve-classique', 'colonnes Débit/Crédit, dates sans année, libellés sur 2 lignes, 2 pages'],
  ['releve-janvier', "relevé à cheval sur deux années, solde négatif"],
  ['releve-neobanque', 'montants signés en « € » et colonne Solde à ignorer']
]) {
  test(`PDF ${name} : ${what}`, async () => {
    const { res, expected } = await readFixture(name);
    assert.deepStrictEqual(res.transactions.map(t => [t.date, t.label, t.amount]), expected.transactions);
    assert.ok(res.check && res.check.ok, 'les soldes doivent concorder');
    assert.strictEqual(res.check.oldBalance, expected.oldBalance);
    assert.strictEqual(res.check.newBalance, expected.newBalance);
    assert.deepStrictEqual(res.warnings, []);
    assert.strictEqual(new Set(res.transactions.map(t => t.id)).size, res.transactions.length);
  });
}

// Construit une page à partir de lignes [[x, texte], ...] (une ligne tous les 14 pt)
function page(rows) {
  const items = [];
  rows.forEach((cells, i) => cells.forEach(([x, str]) => items.push({ str, x, y: 800 - i * 14, w: str.length * 5, h: 9 })));
  return items;
}

test('PDF sans en-tête de colonnes : signe déduit du libellé, dates en toutes lettres', () => {
  const res = S.parsePdfStatement([page([
    [[40, 'Extrait de compte du 01/03/2026 au 31/03/2026']],
    [[40, '3 mars'], [120, 'CB MONOPRIX PARIS'], [450, '23,10']],
    [[40, '5 mars'], [120, 'VIR SEPA RECU DE MARTIN'], [450, '150,00']],
    [[40, '7 mars'], [120, 'PRLV FREE MOBILE'], [450, '19,99-']]
  ])]);
  assert.deepStrictEqual(res.transactions.map(t => [t.date, t.amount]),
    [['2026-03-03', -23.1], ['2026-03-05', 150], ['2026-03-07', -19.99]]);
  assert.strictEqual(res.check, null);
});

test('PDF : soldes incohérents signalés', () => {
  const res = S.parsePdfStatement([page([
    [[40, 'Relevé du 01/03/2026 au 31/03/2026']],
    [[40, 'Date'], [100, 'Libellé'], [400, 'Débit'], [480, 'Crédit']],
    [[100, 'Ancien solde'], [480, '100,00']],
    [[40, '02/03'], [100, 'CB LIDL'], [400, '10,00']],
    [[100, 'Nouveau solde'], [480, '80,00']]
  ])]);
  assert.strictEqual(res.transactions.length, 1);
  assert.strictEqual(res.check.ok, false);
  assert.strictEqual(res.warnings.length, 1);
});

test('PDF sans texte : message explicite', () => {
  assert.throws(() => S.parsePdfStatement([[]]), /scanné/);
});
