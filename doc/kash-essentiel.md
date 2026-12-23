# Kash Essentiel — serveur commerçant en lecture seule

Le serveur `https://mcp-essentiel.kash.click/mcp` annonce la version 1.0.0-rc.1. Les deux composants vérifient la même audience. Voir la [recette des cinq catalogues](release-catalogues.md) pour reconstruire le paquet de façon isolée.

## Périmètre

| Droit OAuth | Outils |
| --- | --- |
| Connexion à une boutique, avec au moins une des trois lectures | `shop_get_capabilities` |
| `catalog.read` | `product_list`, `inventory_balances`, `plu_get`, `stock_recommendations` |
| `sales.read` | `order_list`, `order_get`, `data_list_pending_orders` |
| `reports.read` | `sales_summary`, `report_vat`, `report_sales_breakdown`, `timeline_sales`, `timeline_get_range`, `business_overview`, `sales_compare`, `product_performance`, `sales_patterns` |

Le serveur conserve les règles métier de Kash, les droits de la boutique et les contrôles de pagination. Il ne propose ni mutation, ni envoi, ni traitement de paiement. Les filtres par client et par moyen de paiement, les blocs client et documents, les prix d’achat, les réceptions attendues et la ventilation par vendeur sont exclus. Les capacités retournées décrivent la boutique et les droits accordés. La liste étendue des actions métier et les options d’achat restent absentes. Le point d’entrée partenaire et le guide des opérations du catalogue complet ne sont pas montés.

## Interpréter les résultats dans ChatGPT

Pour « aujourd’hui » et « hier », lire `business_day`, `opening_time` et `timezone` dans `shop_get_capabilities`. Une journée commerciale commence à l’heure d’ouverture de la boutique. Pour isoler une caisse, fournir uniquement `cash_register_id`. Omettre ce filtre pour toutes les caisses. Les anciens noms de filtre restent acceptés par leurs outils respectifs. Deux valeurs contradictoires sont refusées avant la lecture métier.

| Question sur le 25 novembre 2026 | Outil | `from` | `to` |
| --- | --- | --- | --- |
| Quel est le chiffre d’affaires net après remboursements ? | `sales_summary` | 2026-11-25 | 2026-11-25 inclus |
| Quelle TVA par taux et quelles ventes par produit ? | `report_vat`, `report_sales_breakdown` | 2026-11-25 | 2026-11-25 inclus |
| Quelles ventes validées composent ce total ? | `order_list` avec `status=validated` | 2026-11-25 | 2026-11-26 exclu |
| La frise couvre-t-elle la journée ? | `timeline_sales` | 2026-11-25 | 2026-11-26 exclu |

Les trois rapports inclusifs acceptent jusqu’à 360 journées. Vérifier `summary.complete` sur les ventilations et `covered_days` sur la frise. Signaler toute couverture partielle. Pour la péremption des produits, `expiryTo` est également exclue.

- **« Quels produits sont en rupture ? »** Utiliser `inventory_balances` avec `stockStatus=out`. Dans `plu_get` et `product_list`, `stock_state` accompagne la quantité quand elle est fournie. `untracked` indique un stock non suivi (`null` ou −1), `out` un stock suivi à zéro ou négatif et `in_stock` une quantité positive. Le seuil d’alerte est une information distincte.
- **« Quels produits ont généré le plus de ventes nettes ? »** Utiliser `report_sales_breakdown` avec `axis=product`. Le filtre `top` classe par chiffre d’affaires net. Pour les quantités, omettre `top` et parcourir toutes les pages avant de classer. Les totaux du rapport couvrent déjà l’ensemble des groupes.
- Le champ `key` reste la référence du produit vendu. Avec `catalog.read`, `product_name` donne son nom actuel quand il est disponible. Chaque page de rapport déclenche au plus une lecture supplémentaire du catalogue de la même boutique, ciblée pour une seule référence ou limitée aux 200 premiers articles pour plusieurs références. Si le nom manque, si le droit est absent ou si la lecture échoue, `product_name` vaut `null`. Afficher la référence dans ce cas et conserver les montants du rapport.

## Analyser l’activité dans ChatGPT

Les cinq analyses reprennent les données de la boutique autorisée. Elles restent en lecture seule. La caisse exécute les calculs en décimal, y compris les classements et les pourcentages. Conserver les montants dans la devise du rapport.

| Question | Outil et réglage suggéré | Interprétation |
| --- | --- | --- |
| « Fais-moi le bilan de ma journée. » | `business_overview`, aujourd’hui par défaut | Ventes brutes, remboursements signés, ventes nettes, nombres de tickets et d’avoirs, panier moyen brut et dix premières caisses par ventes nettes. |
| « Comment se porte mon commerce cette semaine ? Pourquoi la baisse ? » | `sales_compare`, `period=this_week` par défaut | Comparer les ventes, le nombre de tickets, le panier moyen et les remboursements. Ces écarts donnent des pistes. Ils ne prouvent pas la cause du changement. |
| « Quels produits se vendent moins bien que le mois dernier, en unités ? » | `product_performance`, `period=this_month`, `metric=quantity`, `direction=declines` | Le classement porte sur la variation en unités. Pour le chiffre d’affaires, choisir `net_sales_amount`. La présence dans un seul rapport indique une différence d’activité commerciale. |
| « Quels articles faut-il réapprovisionner ? » | `stock_recommendations`, `alerts_only=true` pour cibler les articles suivis au seuil ou en dessous | Les ruptures passent en premier sur chaque page. L’écart à un seuil positif est exprimé dans l’unité du produit. Le délai fournisseur, les ventes futures et les réceptions en cours restent inconnus. Aucune commande n’est créée. |
| « Quel jour rapporte le plus et à quelles heures passe-t-on le plus de commandes ? » | `sales_patterns`, `last_28_days` par défaut | Moyennes par occurrence du jour de semaine, jours sans vente inclus. Heures locales par total net ou nombre de pièces, avoirs compris. Ce dernier indicateur ne mesure pas le nombre de visiteurs. |

### Périodes et comparaisons

Les quatre analyses de ventes récupèrent la journée commerciale, le fuseau et l’heure d’ouverture de la boutique avant les rapports. Indiquer soit `period`, soit `from` et `to` inclus, pour 1 à 360 journées sans date future. Le filtre facultatif `cash_register_id` s’applique aux deux périodes.

- `today` et `yesterday` comparent à la journée précédente. `last_7_days`, `last_28_days` et `last_30_days` couvrent des journées terminées. Une plage personnalisée ou glissante est comparée aux jours immédiatement précédents, à durée égale.
- `this_week` va du lundi à aujourd’hui et se compare aux mêmes jours de la semaine passée. `last_week` compare deux semaines entières.
- `this_month` s’arrête à aujourd’hui et compare avec le début du mois précédent jusqu’au même numéro de jour, ou à son dernier jour. `last_month` compare deux mois entiers. Pour choisir une autre référence, donner ensemble `previous_from` et `previous_to` sur une période strictement antérieure.
- Signaler `includes_open_day=true` et `equal_duration=false`. La journée ouverte est provisoire. Elle peut être comparée à une journée passée entière. Pour des durées différentes, consulter aussi `net_per_business_day`.
- Les écarts sont calculés dans le sens période étudiée moins période antérieure. Le taux de variation reste `null` si la base est nulle ou négative. Sans vente, le panier moyen reste inconnu. Les moyennes et taux sont arrondis à deux décimales après calcul.

### Couverture des résultats

Les analyses lisent uniquement les routes déjà disponibles, avec le même consentement et un budget de 14 secondes par appel. Le bilan fait deux lectures, la comparaison et les tendances horaires trois, les priorités de stock une par page.

- `product_performance` examine au plus deux pages de 200 groupes par période, sans filtre de classement préalable. Il renvoie dix résultats par défaut, cinquante au plus. `truncated` signale la limite d’affichage. `complete=false` signale des données ou une couverture insuffisantes. Une référence absente d’une période incomplète reste inconnue. Les noms actuels suivent la règle de lecture du catalogue décrite ci-dessus, avec au plus une lecture supplémentaire pour les deux périodes réunies.
- Les compteurs de stock portent sur la page courante. Poursuivre avec `pagination.next_cursor` et les mêmes filtres, même si aucune alerte n’apparaît sur la page. Pour connaître les références sans suivi, omettre `alerts_only`.
- Pour les tendances, vérifier séparément `weekdays.status` et `hours.status`. Un classement incomplet est suspendu. Les bases comptables et les arrondis des rapports peuvent différer. Signaler `totals_match=false` sans additionner les deux résultats.

## Affichages interactifs dans les clients MCP Apps

Neuf des dix-sept lectures partagent un composant MCP Apps. Les huit autres restent textuelles. Le client qui prend en charge les composants peut afficher les données sous forme de graphique ou de tableau. Les autres clients conservent le texte et les résultats structurés de chaque lecture.

| Exemple de demande | Outil | Interaction |
| --- | --- | --- |
| Fais le bilan de la journée du 22 novembre 2026. | `business_overview` | Passer du détail des ventes aux montants nets par caisse. |
| Compare mes ventes du 16 au 22 novembre avec la semaine précédente. | `sales_compare` | Choisir le montant net, la moyenne par jour, les tickets, le panier brut ou les remboursements. |
| Trace mes ventes nettes du 9 au 22 novembre inclus. | `timeline_sales` avec `to=2026-11-23` | Sélectionner une barre au toucher, avec les flèches ou au clavier. Le tableau donne les montants par période. |
| Affiche mes cinq meilleures ventes en chiffre d’affaires net. | `report_sales_breakdown` avec `axis=product` et `top=5` | Consulter les montants puis afficher les quantités. Le tri du rapport est conservé. |
| Quels articles sont en rupture ou au seuil ? | `stock_recommendations` | Filtrer par état. Les écarts au seuil s’expriment dans l’unité de chaque produit. |
| Quels produits ont le plus progressé entre les deux semaines ? | `product_performance` | Passer de la variation aux valeurs des deux périodes. |
| À quelle heure vend-on le plus ? | `sales_patterns` | Afficher les jours ou les heures, puis les montants ou le nombre de commandes. |
| Distingue mes ventes et mes règlements. | `sales_summary` | Parcourir les montants par jour, par caisse et par mode de paiement. |
| Quelle TVA a été collectée par taux ? | `report_vat` | Lire le tableau par taux et les totaux HT, TVA et TTC. |

Les contrôles portent sur les données du résultat affiché. La pagination du composant parcourt les lignes reçues. Si le rapport indique d’autres pages, il faut demander la suite de la consultation dans la conversation. Le graphique conserve la même échelle sur toutes ses pages et montre au plus 28 barres par page. Les journées absentes restent distinctes des zéros. Un écart de durée entre deux périodes privilégie la comparaison par jour. Pour les stocks, un tiret indique une valeur indisponible.

### Intégration et confidentialité

La ressource statique `ui://kash-essentiel/dashboard-v1.html` est servie par `resources/read` sur la route MCP existante, avec le type `text/html;profile=mcp-app`. L’URI exacte est publique et son contenu est identique pour toutes les boutiques. Les résultats restent protégés par OAuth. Le composant reçoit `structuredContent` après la lecture et ne demande jamais de jeton. Il ne fait aucun appel réseau, ne conserve rien dans le navigateur et n’ouvre aucune action sur la caisse. Les libellés de produits sont insérés comme texte. Le thème et la langue suivent l’hôte en français et en anglais.

La vue par vendeur reste réservée au connecteur commerçant complet. Aucune des neuf vues ne demande de droit supplémentaire.

Le composant ne partage aucun stockage entre conversations. Le serveur laisse donc [Claude choisir son origine isolée](https://claude.com/docs/connectors/building/mcp-apps/troubleshooting) en omettant `_meta.ui.domain`. Il indique le domaine HTTPS de chaque service dans `_meta["openai/widgetDomain"]`, [accepté par ChatGPT](https://developers.openai.com/plugins/build/chatgpt-ui). Les listes de domaines autorisés restent vides.

Le standard [MCP Apps dans ChatGPT](https://developers.openai.com/plugins/build/chatgpt-ui) utilise `_meta.ui.resourceUri` et les messages `ui/*`. Le modèle HTML est incorporé au serveur Node.js. Conserver une URI versionnée et changer de version lors d’une évolution incompatible du composant. Aucun chemin HTTP supplémentaire n’est nécessaire au proxy.

### Vérification locale et recette réelle

Après `npm run build`, lancer `node --import tsx --test tests/essential-widget-http.test.mjs tests/essential.test.mjs` pour contrôler les deux protocoles, les lectures et la séparation des accès.

Le contrôle visuel facultatif utilise Playwright et Chromium installés séparément. Si nécessaire, indiquer le chemin du module Playwright dans `KASH_WIDGET_PLAYWRIGHT` et celui de l’exécutable Chrome dans `KASH_WIDGET_CHROME`. La commande `node scripts/check-essential-widget.mjs` simule l’hôte MCP Apps dans une iframe isolée à partir d’une boulangerie fictive. Un chemin de dossier en argument enregistre les captures. Aucune connexion à ChatGPT ou à Kash n’est utilisée.

Pour générer un aperçu autonome sans données de boutique, utiliser `node scripts/preview-merchant.mjs ../Apercu-Kash-Essentiel.html --essential`. La commande `node scripts/check-essential-widget.mjs ../captures --essential ../Apercu-Kash-Essentiel.html` contrôle également cet aperçu.

Après déploiement et actualisation de la découverte, vérifier dans ChatGPT et Claude l’identité de la boutique de démonstration et ses trois lectures. Lancer les neuf demandes séparément, contrôler les montants et tester les interactions dans les cartes elles-mêmes. Confirmer aussi la présence du texte pour un client sans interface graphique.

## Supervision et tests de non-régression

Le [guide de supervision](../ops/monitor/README.md) décrit les sondes publiques, les compteurs OAuth sur les frontaux, le contrôle des plages OpenAI et les quatre minuteurs systemd. La supervision est indépendante du serveur Node.js. Elle peut suivre la version à douze lectures, la version à dix-sept lectures ou celle avec les vues interactives. Sélectionner la référence correspondant à la version déployée.

La suite `npm test` inclut les 12 lectures historiques et les 5 analyses, sur les protocoles 2025-11-25 et 2026-07-28. Le test démarre un serveur Essentiel sur la boucle locale avec une boutique fictive et simule les réponses de l’introspection et de l’API PHP. Il vérifie les paramètres, les appels effectués, les montants, la confidentialité et la cohérence des réponses. Il ne valide pas à lui seul un renouvellement dans ChatGPT.

Pour rejouer uniquement les contrôles du lot 4 depuis le projet Node.js, lancer `node --import tsx --test tests/essential-all-reads.test.mjs tests/monitor-mcp.test.mjs tests/monitor-oauth.test.mjs`.

## Construction isolée

Utiliser la version Node.js 24 du projet avec le verrou de dépendances du dépôt. Dans une copie propre des sources contenant le correctif, exécuter les commandes suivantes. Le chemin de sortie doit être neuf.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
node --test tests/essential.test.mjs
node --import tsx --test "tests/*.test.mjs"
node scripts/build-essential.mjs ../kash-essentiel-rc
```

Le constructeur compile les dépendances de `src/essential.ts`, les dictionnaires FR/EN et le manifeste privé avec son verrou. Le seul lanceur de ce paquet est `node build/essential.js`. Les autres serveurs utilisent toujours leur propre point d’entrée. Ne pas remplacer le processus commerçant complet. Son ancien mode `read-only` à six outils reste inchangé.

## Configuration prévue après accord de production

1. Préparer un hôte TLS distinct au nom proposé. Un autre nom demande une reconstruction coordonnée des constantes et des tests Node et PHP. L’émetteur OAuth reste `https://kash.click`. La découverte d’autorisation de cet émetteur est commune aux ressources. Les métadonnées de la ressource Essentiel et son formulaire de consentement sont limités aux trois droits ci-dessus.
2. Conserver les réglages OAuth existants sur les frontaux, dont la liste des boutiques autorisées. Fournir un nouveau secret de service aléatoire de 32 octets encodé en base64url sans remplissage au seul processus Essentiel, sous le nom `MCP_KASH_ESSENTIAL_SERVICE_TOKEN`. Sur les trois frontaux, renseigner uniquement son empreinte SHA-256 hexadécimale minuscule, calculée sur la chaîne encodée sans retour de ligne, dans `KASH_MCP_OAUTH_ESSENTIAL_SERVICE_HASH`. Une empreinte absente, invalide ou égale à celle du service principal désactive Essentiel. Aucun secret n’est livré. Passer par le système de secrets de l’exploitation et exclure les valeurs des commandes, journaux, fichiers suivis et exports de configuration.
3. Prévoir le correctif PHP 8.5 des frontaux avant l’ouverture du nouveau serveur. Il s’appuie sur les tables OAuth existantes. Aucune migration supplémentaire. L’administration des connexions permet de distinguer et de révoquer Essentiel. La tâche de conservation existante couvre aussi cette audience 30 jours après la première des dates de révocation et d’expiration. Le paquet n’installe ni ne lance cette tâche. Les archives fiscales sont hors périmètre.
4. Dans un répertoire isolé contenant le paquet Node, installer les dépendances par `npm ci --omit=dev --ignore-scripts --no-audit --no-fund`. Prévoir un processus PM2 distinct. Écoute locale sur `127.0.0.1:8792` par défaut, surcharge possible avec `PORT`. Langue par `MCP_LANG=en` ou `fr`. Ne pas hériter des variables du serveur complet, notamment `MCP_KASH_OAUTH_SERVICE_TOKEN`, `MCP_KASH_OAUTH_RESOURCE`, `MCP_KASH_OAUTH_ISSUER`, `MCP_KASH_MERCHANT_CATALOG` et `MCP_KASH_IMPORT_TRIAL`. L’absence du secret dédié doit empêcher le démarrage.
5. Le reverse proxy HTTPS doit conserver les en-têtes MCP et Authorization, désactiver la mise en cache et ne publier que `POST /mcp`, `GET /.well-known/oauth-protected-resource/mcp` et `GET /.well-known/oauth-protected-resource`. Réserver `GET /healthz` à la boucle locale. Il confirme le démarrage du processus, sans interroger les frontaux. Prévoir la rotation des journaux du processus dédié et exclure les en-têtes, paramètres et corps des traces.
6. Faire une connexion neuve sur la boutique de démonstration isolée. Vérifier l’établissement avant les autres lectures, la liste exacte des dix-sept outils et les trois droits sur chaque frontal. Exercer les deux protocoles MCP, deux pages de stock en parallèle d’un renouvellement, le refus d’une action hors périmètre, la réduction des droits et la déconnexion. Contrôler aussi les 198 outils de l’adresse historique. Maintenir le nouveau domaine fermé si l’une des vérifications échoue.

## Contrat OAuth

Le serveur Essentiel accepte trois identités exactes après introspection. Le client ChatGPT privé et la fiche ChatGPT Essentiel présentent chacun une assertion signée à Kash. Claude conserve son parcours avec PKCE. L’autorisation requiert PKCE S256. Les trois droits admis restent `catalog.read`, `reports.read` et `sales.read`.

La fiche Essentiel utilise `https://chatgpt.com/oauth/Pc1EgopNpJWQ/client.json` et l’adresse de retour `https://chatgpt.com/connector/oauth/Pc1EgopNpJWQ`. Le serveur OAuth PHP doit connaître cette paire et la signature doit être valide. La révision SVN 15844 inclut cette prise en charge. Si la fiche omet `resource` à l’autorisation ou à l’échange de code, Kash fixe la cible à Essentiel. Les autres clients doivent indiquer la ressource à l’autorisation. Le serveur rattache un renouvellement sans ressource à l’autorisation déjà enregistrée. Il contrôle toujours le client, l’audience et la boutique.

Vérifier `tools/list` avec un accès de la fiche, puis `shop_get_capabilities` sur la boutique autorisée. La découverte publique seule ne vérifie pas cette identité. Les identités de la fiche commerçante principale et de Kash Nearby restent exclues.

Le renouvellement signé du client ChatGPT privé conserve l’accès précédent pendant cinq secondes au plus si les droits du consentement, de l’ancien accès et du nouveau correspondent tous aux trois lectures. La durée est aussi bornée par les échéances d’origine. Ce délai peut accepter une nouvelle lecture avec l’ancien accès pendant ces quelques secondes. Il ne réactive aucun accès expiré ou révoqué. La déconnexion et la réduction des droits restent immédiates. L’ancien jeton de renouvellement est consommé immédiatement. Sa réutilisation invalide l’autorisation. La fiche Essentiel, Claude, les partenaires et le serveur complet conservent leur rotation normale.

## Retour arrière

Fermer d’abord le nouvel hôte au proxy et arrêter uniquement le processus Essentiel. Pour une suspension temporaire, conserver la possibilité de gérer les autorisations. Pour un retrait définitif, révoquer les autorisations de cette seule audience avant de retirer son empreinte des frontaux et de neutraliser son secret. Une suppression de configuration seule ne révoque pas les autorisations en base. Vérifier que le catalogue historique, les connexions existantes et le compte commerçant restent disponibles. Conserver la règle de conservation des anciennes autorisations si le service a accueilli des utilisateurs. Toute opération réelle en production reste soumise à accord.
