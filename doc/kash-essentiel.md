# Kash Essentiel — serveur commerçant en lecture seule

Le serveur `https://mcp-essentiel.kash.click/mcp` annonce la version 1.0.0-rc.1. Les deux composants vérifient la même audience. Voir la [recette des cinq catalogues](release-catalogues.md) pour reconstruire le paquet de façon isolée.

## Périmètre

| Droit OAuth | Outils |
| --- | --- |
| Connexion à une boutique, avec au moins une des trois lectures | `shop_get_capabilities` |
| `catalog.read` | `product_list`, `inventory_balances`, `plu_get` |
| `sales.read` | `order_list`, `order_get`, `data_list_pending_orders` |
| `reports.read` | `sales_summary`, `report_vat`, `report_sales_breakdown`, `timeline_sales`, `timeline_get_range` |

Le serveur conserve les règles métier de Kash, les droits de la boutique et les contrôles de pagination. Il ne propose ni mutation, ni envoi, ni traitement de paiement. Les filtres par client et par moyen de paiement, les blocs client et documents, les prix d’achat, les réceptions attendues et la ventilation par vendeur sont exclus. Les capacités retournées décrivent la boutique et les droits accordés. La liste étendue des actions métier et les options d’achat restent absentes. Le point d’entrée partenaire et le guide des opérations du catalogue complet ne sont pas montés.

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
6. Faire une connexion neuve sur la boutique de démonstration isolée. Vérifier l’établissement avant les autres lectures, la liste exacte des douze outils et les trois droits sur chaque frontal. Exercer les deux protocoles MCP, deux pages de stock en parallèle d’un renouvellement, le refus d’une action hors périmètre, la réduction des droits et la déconnexion. Contrôler aussi les 193 outils de l’adresse historique. Maintenir le nouveau domaine fermé si l’une des vérifications échoue.

## Contrat OAuth

Le serveur Essentiel accepte trois identités exactes après introspection. Le client ChatGPT privé et la fiche ChatGPT Essentiel présentent chacun une assertion signée à Kash. Claude conserve son parcours avec PKCE. L’autorisation requiert PKCE S256. Les trois droits admis restent `catalog.read`, `reports.read` et `sales.read`.

La fiche Essentiel utilise `https://chatgpt.com/oauth/Pc1EgopNpJWQ/client.json` et l’adresse de retour `https://chatgpt.com/connector/oauth/Pc1EgopNpJWQ`. Le serveur OAuth PHP doit connaître cette paire et la signature doit être valide. La révision SVN 15844 inclut cette prise en charge. Si la fiche omet `resource` à l’autorisation ou à l’échange de code, Kash fixe la cible à Essentiel. Les autres clients doivent indiquer la ressource à l’autorisation. Le serveur rattache un renouvellement sans ressource à l’autorisation déjà enregistrée. Il contrôle toujours le client, l’audience et la boutique.

Vérifier `tools/list` avec un accès de la fiche, puis `shop_get_capabilities` sur la boutique autorisée. La découverte publique seule ne vérifie pas cette identité. Les identités de la fiche commerçante principale et de Kash Nearby restent exclues.

Le renouvellement signé du client ChatGPT privé conserve l’accès précédent pendant cinq secondes au plus si les droits du consentement, de l’ancien accès et du nouveau correspondent tous aux trois lectures. La durée est aussi bornée par les échéances d’origine. Ce délai peut accepter une nouvelle lecture avec l’ancien accès pendant ces quelques secondes. Il ne réactive aucun accès expiré ou révoqué. La déconnexion et la réduction des droits restent immédiates. L’ancien jeton de renouvellement est consommé immédiatement. Sa réutilisation invalide l’autorisation. La fiche Essentiel, Claude, les partenaires et le serveur complet conservent leur rotation normale.

## Retour arrière

Fermer d’abord le nouvel hôte au proxy et arrêter uniquement le processus Essentiel. Pour une suspension temporaire, conserver la possibilité de gérer les autorisations. Pour un retrait définitif, révoquer les autorisations de cette seule audience avant de retirer son empreinte des frontaux et de neutraliser son secret. Une suppression de configuration seule ne révoque pas les autorisations en base. Vérifier que le catalogue historique, les connexions existantes et le compte commerçant restent disponibles. Conserver la règle de conservation des anciennes autorisations si le service a accueilli des utilisateurs. Toute opération réelle en production reste soumise à accord.
