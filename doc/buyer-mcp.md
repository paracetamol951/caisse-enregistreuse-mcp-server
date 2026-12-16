# MCP acheteur de Kash.click — lot 1

Le projet produit deux processus HTTP indépendants. Le transport MCP sans état de l’acheteur est défini dans [mcpHttp.ts](../src/support/mcpHttp.ts). Chaque processus enregistre ses propres routes et outils. Le démarrage de l'un ne lance pas l'autre.

| Service | Commande après compilation | Port par défaut | Routes MCP |
|---|---|---|---|
| Commerçants et partenaires | `npm run start:http` | `PORT=8787` | `/mcp`, `/mcp/partner` |
| Acheteurs | `npm run start:buyer` | `MCP_BUYER_PORT=8788` | `/mcp/buyer` |

Les commandes existantes de la caisse, ses autorisations, ses adresses de découverte OAuth et le mode STDIO sont conservés. Le registre de l'acheteur contient uniquement `buyer_get_capabilities`. Il renvoie `{"service":"kash-buyer","features":[]}`. Aucune opération commerciale, recherche d'établissement, authentification client ni connexion à PHP ou MySQL n'est active dans ce lot.

## Démarrage local

Utiliser Node.js 24 et lancer `npm ci` lors de la mise en place, puis `npm run build`. Ouvrir un terminal distinct pour chaque commande du tableau. Pour tester sans identifiants réels, utiliser directement `npm run test:buyer`. Les deux serveurs temporaires de ce test s'arrêtent automatiquement.

Le processus acheteur utilise seulement les paramètres d'écoute suivants.

| Variable | Valeur par défaut | Valeurs acceptées |
|---|---|---|
| `MCP_BUYER_HOST` | `127.0.0.1` | `127.0.0.1` ou `0.0.0.0` pour une écoute dans un conteneur isolé |
| `MCP_BUYER_PORT` | `8788` | Port de 1 à 65535 |

Le point d'entrée [buyer.ts](../src/buyer.ts) ne charge pas le fichier `.env` du commerçant. Conserver un environnement dédié sans secrets, y compris au niveau du gestionnaire de processus. Une clé de caisse, un jeton de service commerçant ou un jeton partenaire connu du serveur empêche le démarrage. Aucun identifiant acheteur n'est nécessaire dans ce lot.

- `GET /healthz` renvoie le nom du service et son état.
- `POST /mcp/buyer` accepte les clients sans en-tête Origin ou avec l'origine `https://mcp.kash.click`. La limite du corps JSON est de 32 Kio.
- Le serveur refuse les en-têtes d'autorisation, de clé API et de sélection de boutique ainsi que les paramètres d'URL. Il ne publie aucune métadonnée OAuth. Les futurs droits acheteurs nécessiteront une ressource et des autorisations dédiées.

## Image acheteur indépendante

À la racine du dépôt, ces commandes construisent l'image et la rendent accessible uniquement en local.

```sh
docker build --file dockerfile.buyer --tag kash-mcp-buyer:local .
docker run --rm --read-only --publish 127.0.0.1:8788:8788 kash-mcp-buyer:local
```

Le contexte de construction contient les fichiers de dépendances, la configuration TypeScript et les deux sources nécessaires. Le conteneur exécute Node.js sans droits administrateur. Pour ajouter un module acheteur, inclure explicitement ses sources dans `dockerfile.buyer` et dans `dockerfile.buyer.dockerignore`. Le fichier Docker du serveur historique reste indépendant.

## Vérification avant une future mise en service

1. Exécuter `npm test` pour compiler le projet et vérifier les suites existantes et acheteur. `npm run test:buyer` cible le démarrage des deux processus, la découverte et les appels avec les protocoles 2025-11-25 et 2026-07-28, le refus des identifiants de gestion et la disponibilité de la caisse après arrêt de l'acheteur.
2. Prévoir un service distinct avec ses propres limites de mémoire, de CPU et de trafic. Maintenir le port interne et `/healthz` hors de l'accès public.
3. Lors d'une mise en production autorisée, réserver la route exacte `/mcp/buyer` à ce processus en conservant le chemin. Préserver les routes commerçant et partenaire, y compris leurs métadonnées OAuth. En cas d'indisponibilité, ne jamais renvoyer les appels acheteurs vers le serveur commerçant.
4. Pour désactiver le service, retirer uniquement le routage acheteur et arrêter son processus. Vérifier de nouveau la découverte des deux routes de gestion.

Aucun changement de proxy, de serveur PHP ou de base de données n'est requis pour les essais locaux.
