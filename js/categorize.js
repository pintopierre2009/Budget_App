/* Catégorisation automatique par mots-clés. */
(function (root) {
  'use strict';
  const normalize = (root.BudgetParser || (typeof require !== 'undefined' ? require('./parser.js') : {})).normalize;

  const DEFAULT_CATEGORIES = [
    { name: 'Alimentation', type: 'expense' },
    { name: 'Restaurants & sorties', type: 'expense' },
    { name: 'Transport', type: 'expense' },
    { name: 'Logement & énergie', type: 'expense' },
    { name: 'Abonnements & télécom', type: 'expense' },
    { name: 'Shopping', type: 'expense' },
    { name: 'Santé', type: 'expense' },
    { name: 'Loisirs & voyages', type: 'expense' },
    { name: 'Assurances', type: 'expense' },
    { name: 'Impôts & taxes', type: 'expense' },
    { name: 'Frais bancaires', type: 'expense' },
    { name: 'Retraits espèces', type: 'expense' },
    { name: 'Enfants & éducation', type: 'expense' },
    { name: 'Dons & cadeaux', type: 'expense' },
    { name: 'Divers', type: 'expense' },
    { name: 'Non catégorisé', type: 'expense' },
    { name: 'Salaire', type: 'income' },
    { name: 'Aides & allocations', type: 'income' },
    { name: 'Remboursements', type: 'income' },
    { name: 'Ventes', type: 'income' },
    { name: 'Autres revenus', type: 'income' },
    { name: 'Épargne & virements internes', type: 'transfer' }
  ];

  const R = (category, keywords) => keywords.map(k => ({ pattern: k, category }));
  const DEFAULT_RULES = [].concat(
    R('Épargne & virements internes', ['vir livret', 'livret a', 'ldds', 'pel', 'assurance vie', 'virement interne', 'vir interne', 'epargne', 'vers livret']),
    R('Salaire', ['salaire', 'paie', 'remuneration', 'traitement']),
    R('Aides & allocations', ['caf', 'allocation', 'pole emploi', 'france travail', 'prime activite', 'apl']),
    R('Remboursements', ['cpam', 'ameli', 'remboursement', 'rembt', 'refund']),
    R('Ventes', ['vente', 'paiement recu']),
    R('Alimentation', ['carrefour', 'leclerc', 'auchan', 'lidl', 'aldi', 'intermarche', 'monoprix', 'franprix', 'casino', 'super u', 'hyper u', 'u express', 'picard', 'biocoop', 'grand frais', 'naturalia', 'netto', 'cora', 'match', 'boucherie', 'primeur', 'epicerie', 'marche']),
    R('Restaurants & sorties', ['restaurant', 'resto', 'mcdonald', 'mc donald', 'mcdo', 'burger king', 'kfc', 'quick', 'subway', 'starbucks', 'uber eats', 'ubereats', 'deliveroo', 'just eat', 'boulangerie', 'brasserie', 'cafe', 'bar', 'pizza', 'sushi', 'paul', 'bistrot', 'traiteur', 'kebab']),
    R('Transport', ['sncf', 'ouigo', 'ratp', 'navigo', 'tisseo', 'tcl', 'uber', 'bolt', 'heetch', 'blablacar', 'totalenergies', 'total', 'esso', 'bp', 'shell', 'avia', 'carburant', 'station', 'autoroute', 'peage', 'vinci', 'sanef', 'aprr', 'parking', 'indigo', 'lime', 'free2move', 'air france', 'easyjet', 'ryanair', 'transavia']),
    R('Logement & énergie', ['loyer', 'edf', 'engie', 'totalenergies electricite', 'veolia', 'suez', 'eau de', 'syndic', 'foncia', 'nexity', 'ekwateur', 'gaz']),
    R('Abonnements & télécom', ['netflix', 'spotify', 'deezer', 'disney', 'prime video', 'amazon prime', 'canal', 'free mobile', 'free telecom', 'freebox', 'orange', 'sfr', 'bouygues', 'sosh', 'red by sfr', 'youtube', 'apple.com', 'icloud', 'google', 'microsoft', 'adobe', 'chatgpt', 'openai', 'anthropic', 'dropbox', 'abonnement']),
    R('Shopping', ['amazon', 'amzn', 'fnac', 'darty', 'boulanger', 'cdiscount', 'zalando', 'ebay', 'aliexpress', 'temu', 'shein', 'decathlon', 'ikea', 'leroy merlin', 'castorama', 'vinted', 'h&m', 'zara', 'uniqlo', 'kiabi', 'action', 'gifi', 'la redoute', 'sephora', 'nocibe']),
    R('Santé', ['pharmacie', 'pharma', 'docteur', 'dr ', 'medecin', 'dentiste', 'kine', 'doctolib', 'opticien', 'laboratoire', 'hopital', 'clinique', 'mutuelle']),
    R('Loisirs & voyages', ['cinema', 'ugc', 'pathe', 'gaumont', 'steam', 'playstation', 'nintendo', 'xbox', 'fnac spectacles', 'ticketmaster', 'booking', 'airbnb', 'hotel', 'club med', 'basic fit', 'fitness', 'salle de sport', 'musee', 'parc']),
    R('Assurances', ['assurance', 'maif', 'macif', 'matmut', 'axa', 'allianz', 'groupama', 'gmf', 'mma', 'generali']),
    R('Impôts & taxes', ['impot', 'dgfip', 'tresor public', 'finances publiques', 'amende', 'ants', 'taxe']),
    R('Frais bancaires', ['frais', 'cotisation', 'commission', 'agios', 'interets debiteurs', 'cotis', 'carte visa', 'tenue de compte']),
    R('Retraits espèces', ['retrait dab', 'retrait', 'dab', 'withdrawal']),
    R('Enfants & éducation', ['ecole', 'creche', 'cantine', 'periscolaire', 'nounou', 'pajemploi', 'universite', 'librairie']),
    R('Dons & cadeaux', ['don ', 'croix rouge', 'unicef', 'restos du coeur', 'cadeau', 'leetchi', 'cagnotte'])
  );

  function compile(rules) {
    return rules.map(r => {
      const kw = normalize(r.pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return { re: new RegExp('(^|[^a-z0-9])' + kw + '($|[^a-z0-9])'), category: r.category, len: kw.length };
    });
  }

  /**
   * Catégorise une transaction. Les règles utilisateur sont prioritaires,
   * puis la règle dont le mot-clé est le plus long (le plus spécifique) l'emporte.
   */
  function categorize(t, userRules, defaultRules, categories) {
    const text = normalize((t.merchant ? t.merchant + ' ' : '') + t.label);
    for (const r of userRules) if (r.re.test(text)) return r.category;
    let best = null;
    for (const r of defaultRules) if (r.re.test(text) && (!best || r.len > best.len)) best = r;
    if (best) {
      const cat = categories && categories.find(c => c.name === best.category);
      // un mot-clé de dépense ne doit pas classer un crédit (ex : remboursement Amazon)
      if (!cat || cat.type === 'transfer' || (cat.type === 'income') === (t.amount > 0)) return best.category;
      if (t.amount > 0) return 'Remboursements';
    }
    return t.amount > 0 ? 'Autres revenus' : 'Non catégorisé';
  }

  const api = { DEFAULT_CATEGORIES, DEFAULT_RULES, compile, categorize };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BudgetCategorize = api;
})(typeof window !== 'undefined' ? window : globalThis);
