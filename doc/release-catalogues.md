# Recette des cinq catalogues MCP

Cette branche construit quatre paquets à partir des mêmes sources TypeScript. Le processus général sert deux catalogues. Les versions annoncées aux clients sont volontairement conservées. Identifier la livraison par sa révision Git, son fichier de verrouillage et les empreintes des archives.

| Paquet | Accès public | Route du processus | Outils dont lectures | Langue de référence |
| --- | --- | --- | --- | --- |
| merchant | https://mcp.kash.click/mcp | /mcp | 198 dont 121 | en |
| merchant | https://mcp.kash.click/mcp/partner | /mcp/partner | 10 dont 7 | en |
| essential | https://mcp-essentiel.kash.click/mcp | /mcp | 17 dont 17 | fr |
| buyer | https://mcp.kash.click/mcp/buyer | /mcp/buyer | 5 dont 5 | en |
| nearby | https://nearby.kash.click/mcp | /mcp/nearby | 5 dont 5 | en |

## Construction depuis un dépôt propre

### Recette isolée sous Windows

Avec PowerShell 7, Git, Docker Desktop en mode Linux et Python, exécuter depuis la racine du dépôt la commande suivante avec un répertoire de destination neuf.

```powershell
./scripts/release/verify.ps1 -Destination ../recette-mcp-5
```

Le lanceur vérifie le dernier commit de la branche courante. Il ignore les modifications non validées dans Git. Seuls le manifeste et le verrouillage accompagnent le Dockerfile pour l’installation des dépendances. Les essais suivants s’exécutent dans un conteneur sans réseau extérieur. Le code est extrait de l’archive du commit. Le dossier `results` reçoit la révision, l’identifiant de l’image, les tests, les permissions, les contrats et la liste des outils. Le dossier `archives` reçoit les paquets après la réussite des contrôles. Cette commande ne publie aucune image.

### Construction directe

Utiliser Node 24.19.0, les dépendances du fichier `package-lock.json` et Python 3.10 ou plus récent pour les ZIP. Conserver les fins de ligne LF imposées par `.gitattributes`. Les dossiers de sortie doivent être neufs. Les chemins ci-dessous sont relatifs à la racine du dépôt. Ne placer aucun fichier de configuration privée dans cette copie.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run release:permissions
npm run release:build -- ./recette
python scripts/release/pack.py ./recette ./archives
npm run release:check -- ./recette
```

Le test de développement utilise les dépendances du dépôt parent. Pour vérifier les paquets autonomes, extraire chaque ZIP dans le dossier du même nom sous un nouveau répertoire situé hors du dépôt. Installer dans chacun les dépendances avec `npm ci --omit=dev --ignore-scripts --no-audit --no-fund`. Depuis la racine du dépôt, passer le répertoire parent à `npm run release:check -- CHEMIN`. Les processus sont lancés sur la boucle locale avec une configuration synthétique. Le test ne demande aucun accès à la caisse.

Le fichier `SHA256SUMS` au niveau des paquets décrit les fichiers livrables avant installation. L’outil de création d’archives contrôle ce fichier, vérifie les noms autorisés, impose un ordre, une date et des attributs fixes et relit les ZIP. Répéter depuis une seconde extraction du même commit et comparer les deux fichiers `archives/SHA256SUMS`. Les paquets excluent les dépendances installées, les fichiers de configuration des serveurs, les preuves de domaine et les dossiers de publication.

## Contrat et critères d’arrêt

La [référence](../scripts/release/reference.json) couvre les protocoles `2025-11-25` et `2026-07-28`. Le connecteur commerçant conserve ses 198 outils et Essentiel ses 17 lectures. Les références du partenaire, de l’acheteur et de Nearby restent identiques. Elle contient les noms et empreintes des définitions complètes, l’ordre des outils, les instructions, les capacités et les empreintes de chaque page de guide. Le contrôle échoue dès qu’un résultat diffère, y compris si un schéma, un droit ou une annotation change à nombre constant. Les 24 écritures retirées du catalogue hébergé sont également refusées par nom. Cette liste ne s’applique pas aux intégrations STDIO.

Essentiel expose une seule ressource publique, `ui://kash-essentiel/dashboard-v1.html`. Le contrôle vérifie que seuls `business_overview`, `sales_compare`, `timeline_sales`, `report_sales_breakdown`, `stock_recommendations`, `sales_summary`, `sales_patterns`, `report_vat` et `product_performance` la déclarent dans `_meta.ui.resourceUri` et `_meta["openai/outputTemplate"]`. Ces neuf outils conservent leurs droits OAuth et leur invocation est réservée au modèle. Le HTML est commun à toutes les boutiques. Le composant reçoit les données par le résultat authentifié de l’outil. Le contrôle vérifie le type `text/html;profile=mcp-app`, le domaine et les listes vides de domaines externes autorisés. La clé `widgets` contient l’empreinte du HTML et de ses métadonnées, séparément des empreintes des guides dans `guides`.

Le catalogue commerçant utilise `ui://kash-click/merchant-dashboard-v1.html` pour neuf lectures. La ventilation par vendeur reste propre au complet. Chaque ressource déclare son domaine HTTPS dans `openai/widgetDomain` et omet `ui.domain` pour laisser Claude isoler ses conversations. Les 77 actions conservent leurs schémas et n’ont aucun lien avec ce composant. Le contrôle `17-ui9+198` vérifie les deux interfaces et les décomptes des cinq catalogues. La référence `17-ui+198` correspond à la version précédente, avec cinq vues dans Essentiel. Garder `17-ui` tant que le serveur commerçant expose 193 outils.

Après compilation, `node scripts/preview-merchant.mjs` produit un aperçu local avec neuf jeux de données fictives. Avec Playwright et Chromium installés localement, exécuter `node scripts/check-essential-widget.mjs ../captures --merchant Apercu-Kash-Commercant.html` pour vérifier les interactions dans un hôte simulé. Les variables `KASH_WIDGET_PLAYWRIGHT` et `KASH_WIDGET_CHROME` permettent de désigner des installations externes au projet. Chaque vue conserve une réponse textuelle pour les clients sans prise en charge graphique.

Le contrôle par défaut est local. Pour comparer à nouveau les cinq services publics, utiliser séparément `npm run release:check -- --public`. Le contrôle lit la découverte, les guides publics et le modèle HTML statique, sans appel de type `tools/call`, sans envoi d’identifiant et sans modification de l’état distant. Il signalera un écart tant que la version publique du serveur commerçant diffère de la version à livrer. Un dernier argument facultatif permet d’écrire un nouveau relevé local dans un fichier inexistant. Ne jamais actualiser la référence automatiquement. Examiner l’écart par profil, puis faire valider les changements fonctionnels avant de modifier les attentes et leurs tests.

## Catalogue Claude

Le catalogue commerçant utilise `full` par défaut. Pour tester une instance dédiée à Claude, définir `MCP_KASH_MERCHANT_CATALOG=claude` et `MCP_LANG=en`, sans `MCP_KASH_IMPORT_TRIAL`. Le serveur refuse une langue ou un essai incompatibles. Ce choix est propre au processus. Garder `full` sur l’adresse historique et ne pas définir ce réglage sur Essentiel.

La découverte compacte certaines descriptions, regroupe les consignes communes et omet les schémas de sortie. Elle conserve les 198 noms, les règles de validation des appels, les autorisations OAuth et les neuf vues. Le catalogue partenaire reste inchangé. Exécuter `npm run release:permissions` pour vérifier les deux modes avec les deux versions du protocole.

## Vérification documentaire

Depuis le dépôt Node, lancer `npm run docs:check` pour reconstruire les serveurs et contrôler uniquement la documentation. Le test fait aussi partie de `npm test` et de la recette Docker. Une erreur interrompt `npm run release:build` avant la création des paquets. Le contrôle lance des processus locaux avec une configuration fictive. Il lit la découverte et les ressources sans appeler d’outil métier, se connecter à une caisse ou publier de fichier.

### Relier la copie locale du site

Pour vérifier les pages de Kash.click, indiquer la racine de la copie PHP 8.5. Le chemin peut être fourni ponctuellement ou mémorisé sur le poste.

```powershell
npm.cmd run docs:check -- --site-dir D:/chemin/vers/Kash.click
```

Pour les contrôles suivants, définir `KASH_HELP_DIR` ou créer à la racine de ce dépôt un fichier `.mcp-help.local.json` ignoré par Git.

```json
{"siteDir":"D:/chemin/vers/Kash.click"}
```

L’argument est prioritaire sur la variable, puis sur le fichier local. Un chemin configuré mais invalide fait échouer le contrôle. Sous Windows, PHP est recherché dans `C:/php8.5.12/php.exe`. Ailleurs, le contrôle utilise `php`. La variable `KASH_PHP_BINARY` permet de désigner un autre exécutable PHP 8.5 avec l’extension DOM.

### Couverture

- Sur chaque push et demande de fusion, [GitHub Actions](../.github/workflows/mcp-documentation.yml) vérifie la copie Git seule, comme la recette Docker. Le contrôle compare les cinq catalogues compilés à la référence des deux protocoles, vérifie les tableaux du README et des guides de livraison et d’Essentiel, les noms et arguments des exemples du guide acheteur, ainsi que les fiches du registre. Les tests de guides et de la variante Claude complètent ce contrôle.
- [Les empreintes documentaires](../scripts/release/help-reviewed.json) suivent chaque définition d’outil, y compris les traductions de Marchand, du partenaire et d’Essentiel et les outils du pilote acheteur. Un changement de droit ou de paramètre peut donc faire échouer le contrôle même si le nombre d’outils reste identique et que la référence de livraison a été actualisée.
- Avec le site relié, le contrôle vérifie aussi le catalogue IA, les fiches Marchand et Essentiel, puis le rendu français et anglais des huit pages MCP, Claude et ChatGPT. Il contrôle notamment les liens, les droits, les confirmations, les illustrations, les exemples JSON du partenaire, les services Nearby et la distinction entre accès public et pilote. Il compare les copies françaises HTML et Markdown aux pages sources. Sans copie du site, le journal indique explicitement que ce rendu a été omis.

### Traiter un écart

1. Repérer le profil, l’outil ou le fichier indiqué dans le journal. Par exemple, `/merchant/order_transition` invite à relire les deux langues de la fiche et ses confirmations. Corriger le serveur si la modification était accidentelle.
2. Pour une évolution voulue, adapter les guides, les exemples et les tests concernés. Vérifier le sens des textes et des prompts à la main. Depuis le site, régénérer uniquement les copies MCP si nécessaire avec `C:/php8.5.12/php.exe -d short_open_tag=1 scripts/sync-api-help.php --mcp-only --write`, puis relire les différences.
3. Valider séparément toute évolution du contrat de livraison selon les critères ci-dessus. Après revue des guides, lancer `npm run docs:check -- --record-review` avec le site relié. Cette option exige la réussite des autres contrôles et réécrit uniquement les empreintes documentaires. Examiner le diff et relancer `npm run docs:check` sans option. Aucune commande de contrôle ne valide, ne publie ni ne déploie les modifications.

## Configuration et reprise

Lancer les paquets avec `npm start` depuis leurs dossiers respectifs et fournir `MCP_LANG` selon le tableau. Les lanceurs acheteur et Nearby imposent le profil prévu et refusent un drapeau contradictoire. Le mode acheteur contrôlé ici est anonyme. Préserver la sélection Nearby, les processus séparés, les paramètres OAuth propres à chaque ressource, les ports et les règles de proxy existants. La traduction de l’adresse de Nearby vers sa route interne relève du proxy.

Les vérifications des contrats ne prouvent pas l’équivalence de tous les traitements métier. Les essais de permissions simulent les services amont. Avant toute bascule, vérifier les données fictives, les parcours authentifiés et les droits en recette. Préserver un jeu de fichiers et une configuration par processus actif. Essayer d’abord la reprise sur un hôte isolé, vérifier les cinq catalogues et contrôler aussi le partenaire lorsque le serveur général change. Aucun script de cette recette n’active de service ou n’effectue de déploiement.
