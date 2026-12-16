# 💶 Budget – suivi budgétaire à partir de vos relevés et de PayPal

Application web **100 % locale** (aucun serveur, aucune dépendance) pour suivre son budget à partir :

- des **relevés de compte bancaire** exportés en CSV ;
- de l'**historique d'activité PayPal** exporté en CSV.

Les données restent dans le navigateur (`localStorage`) : rien n'est envoyé sur Internet.

## Démarrer

**En ligne (GitHub Pages)** : https://pintopierre2009.github.io/Budget_App/

Pour activer la publication : sur GitHub, *Settings → Pages → Build and deployment → Source : Deploy from a branch*, choisir la branche par défaut et le dossier `/ (root)`, puis *Save*. Le site est mis à jour à chaque push.

**En local** :

Ouvrez simplement `index.html` dans un navigateur, ou lancez un petit serveur :

```bash
npm start          # http://localhost:8080
```

Pas de fichiers sous la main ? Cliquez sur **« Charger des données de démonstration »**, ou importez les fichiers fictifs du dossier `samples/`.

## Fonctionnalités

| | |
|---|---|
| **Import CSV** | Glisser-déposer de plusieurs fichiers, détection automatique du type (banque / PayPal), du séparateur (`;` `,` tabulation), de l'encodage (UTF-8 / Windows-1252), du format de date (JJ/MM/AAAA, AAAA-MM-JJ, MM/JJ/AAAA) et des montants (`1 234,56`, `-12,50 €`, `1,234.56`). Les lignes d'en-tête ou de solde en début de fichier sont ignorées. |
| **Banques** | Colonnes reconnues : date d'opération, libellé (+ informations complémentaires), montant unique **ou** débit/crédit. Compatible avec la plupart des exports (Crédit Agricole, BNP, SG, LCL, Caisse d'Épargne, CIC, Crédit Mutuel, Banque Postale, Boursorama, Fortuneo, Revolut, N26…). |
| **PayPal** | Export FR ou EN. Les lignes techniques sont filtrées (approvisionnement depuis la banque, conversions de devise, autorisations, virements vers la banque, transactions refusées/annulées). Les paiements en devise étrangère sont convertis grâce à la ligne de conversion PayPal correspondante. |
| **Rapprochement banque ↔ PayPal** | Chaque prélèvement « PAYPAL » du relevé est associé au paiement PayPal de même montant (±6 jours) et marqué comme doublon : la dépense est comptée **une seule fois**, avec le vrai nom du marchand. |
| **Dédoublonnage** | Réimporter un même fichier (ou des relevés qui se chevauchent) n'ajoute pas de doublons. |
| **Catégorisation automatique** | ~250 mots-clés (enseignes françaises courantes). Changer la catégorie d'une transaction propose de créer une règle et de l'appliquer aux opérations similaires. Catégories et règles personnalisables. |
| **Tableau de bord** | Revenus, dépenses, solde, taux d'épargne ; dépenses par catégorie ; revenus/dépenses par mois (avec info-bulles et vue tableau) ; principaux bénéficiaires ; état des budgets. |
| **Budgets** | Plafond mensuel par catégorie, avec progression, alerte de dépassement et moyenne des 3 derniers mois. |
| **Sauvegarde** | Export / restauration JSON, export des transactions en CSV. |

Les catégories de type « Virement interne » (épargne, virements entre vos comptes) et les transactions exclues manuellement ne sont pas comptées dans les revenus/dépenses.

## Exporter l'historique PayPal

PayPal → **Activité** → **Relevés** → **Rapports d'activité / Télécharger l'historique** → format **CSV** → choisir la période.

## Structure

```
index.html          interface
css/style.css       styles (thème clair / sombre automatique)
js/parser.js        lecture CSV, détection des colonnes, PayPal, rapprochement
js/categorize.js    catégories et règles de catégorisation
js/app.js           logique de l'interface
js/demo.js          générateur de données fictives
samples/            exemples de fichiers CSV (fictifs)
tests/              tests (node --test)
```

## Tests

```bash
npm test
```
