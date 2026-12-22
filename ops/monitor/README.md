# Supervision des accès MCP Kash

Ces contrôles s’exécutent en dehors des serveurs MCP et de l’API métier. Node.js 24 suffit. Aucun paquet npm, jeton, compte marchand ou fichier de configuration du serveur n’est nécessaire. Les unités systemd livrées restent inactives tant qu’elles ne sont pas installées et activées.

| Contrôle | Fréquence proposée | Ce qu’il établit |
| --- | --- | --- |
| `kash-mcp-watch@availability` | 5 minutes | Réponse HTTPS à `initialize` sur les cinq URL publiques, version MCP 2025-11-25 et identité de chaque service |
| `kash-mcp-watch@catalogues` | Toutes les heures, à la minute 12 | `tools/list` en version 2026-07-28, volumes, accès, lectures, ressource et émetteur OAuth, et composant graphique si activé |
| `kash-mcp-ip` | Tous les jours vers 06 h 20 UTC | Comparaison des [plages OAuth OpenAI](https://openai.com/chatgpt-connectors-oauth.json) avec la copie PHP empaquetée |
| `kash-mcp-oauth` | 15 minutes par frontal | Renouvellements et refus consignés par PHP depuis le dernier relevé |

Le premier passage utilise cinq requêtes publiques courtes. Le contrôle horaire en fait neuf, ou dix avec la vue graphique. Les requêtes sont séquentielles, sans suivi de redirection ni nouvelle tentative immédiate. Chaque réponse est limitée à huit secondes et à 128 Kio, ou 1,5 Mio pour un catalogue. Le contrôle vérifie la disponibilité depuis la machine qui le lance. Il ne prouve ni la disponibilité de chaque frontal derrière le répartiteur, ni la validité d’un compte connecté.

## Lecture des résultats

Les contrôles HTTP renvoient un JSON horodaté. `elapsed_ms` mesure la durée de la requête et du contrôle. Une panne n’interrompt pas la vérification des autres profils. Les résultats restent dans la sortie standard et le journal systemd. Aucun courriel ou webhook n’est envoyé. Un outil de supervision peut suivre les services en échec et le dernier passage des minuteurs afin de signaler également les contrôles qui cessent de tourner.

| Code | Signification | Intervention |
| --- | --- | --- |
| 0 | Attentes satisfaites ou collecte OAuth sans alerte | Pour OAuth, vérifier séparément si un renouvellement a réellement été observé |
| 1 | Problème de configuration, de lecture, de format, de collecte ou de téléchargement IP | Vérifier les droits, la rotation du journal, la fenêtre et la disponibilité de la source |
| 2 | Écart à examiner, alerte OAuth ou recette expirée | Examiner le profil et l’opération concernés avant toute modification |

La première référence est `12`. Le profil commerçant expose 193 outils, le partenaire 10, l’acheteur et Nearby 5 chacun. L’URL publique de Nearby se termine par `/mcp`. Le chemin `/mcp/nearby` est interne au proxy.

Choisir explicitement le catalogue Essentiel attendu. Pour le lot 2 seul utiliser `17`. Pour les lots 2 et 3 utiliser `17-ui`. Cette dernière valeur vérifie les cinq déclarations de vue et la lecture du modèle HTML. Le contrôle ne bascule jamais automatiquement de 17 à 12. Il complète la comparaison exhaustive des contrats de livraison.

La référence `17-ui9+198` vérifie neuf vues pour chacune des deux ressources, les 17 lectures d’Essentiel et les 198 outils du complet. Les ressources indiquent leur domaine HTTPS dans `openai/widgetDomain` et ne fixent pas `ui.domain`. Cette référence ne convient qu’une fois les deux profils actualisés. Si les deux profils reviennent à leur version précédente, rétablir `17-ui+198`.

La référence précédente `17-ui+198` vérifie également les 198 outils du serveur commerçant, dont 121 lectures et neuf vues, ainsi que son modèle HTML distinct. Elle conserve les cinq vues d’Essentiel. Pour le serveur à 193 outils et Essentiel à 17 outils avec interface, garder `17-ui`. Ne changer la référence du suivi qu’au moment de la bascule correspondante. En cas de retour à la version à 193 outils, rétablir aussi `17-ui`.

## Essais ponctuels

Depuis le dossier de supervision préparé, les deux premières commandes accèdent aux URL publiques. La troisième télécharge seulement le document public d’OpenAI. La dernière lit un fichier d’état local et ne contacte jamais l’ancienne adresse.

```sh
node check.mjs availability
node check.mjs catalogues --baseline=12
node scripts/mcp_oauth_openai_addresses.mjs
node check.mjs recipe --state /chemin/de/recette/etat.json
```

Le statut `window_open_unverified` signifie que la durée déclarée n’est pas épuisée. Vérifier séparément le domaine, la disponibilité du service et l’autorisation. Un tunnel périmé n’est jamais réutilisé automatiquement. Pour une nouvelle recette distante, préparer une instance isolée et un nouveau consentement.

### Compteurs OAuth

Le lancement initial de `oauth.mjs --file ... --cursor ...` se place à la fin du journal. Les passages suivants lisent seulement les nouvelles lignes complètes, avec un plafond commun de 8 Mio pour le fichier et son archive `.1`. Une seule instance doit utiliser un curseur donné. Le fichier privé contient la position, sans ligne de journal. Le lecteur reconnaît la rotation quotidienne de Kash par renommage et compression différée. Il ne garantit pas la détection d’une troncature suivie d’une repousse au-delà de la position précédente entre deux passages.

- `committed.Essentiel` distingue les émissions et renouvellements réussis par méthode. `essentiel_refresh_observed` indique si au moins un renouvellement a été enregistré pour cette fiche dans la fenêtre. Un résultat `no_evidence` ne prouve aucune réussite.
- Les compteurs `unattributed` concernent le journal partagé. Les événements génériques de rotation peuvent aussi être comptés dans les succès par fiche. Ne pas additionner ces deux familles ni calculer un taux d’échec Essentiel à partir des rejets génériques.
- `unverified_missing_auth` correspond à une identité déclarée, sans preuve. Ces événements précisent un refus déjà compté.
- Une erreur PHP OAuth, un rejeu ou trois refus client ou trois refus de consentement pendant le passage déclenchent une alerte. `--threshold` ajuste les deux seuils de refus. Le seuil s’applique séparément sur chaque frontal.
- `cursor.gap` indique une rupture de collecte. En cas de `cursor.backlog`, relancer le service jusqu’au rattrapage. Une ligne incomplète du journal actif attend le prochain passage. Le lecteur signale aussi les formats inconnus.
- Pour une analyse ponctuelle, `node oauth.mjs --prefiltered` accepte sur l’entrée standard une période déjà bornée du journal PHP, sans modifier le curseur. Ne diffuser aucun extrait du journal brut.

Une différence d’adresses IP ne change jamais les accès. Comparer la liste, faire valider les changements, exécuter les tests du dépôt PHP et actualiser la copie de supervision lors de la mise en service de la nouvelle liste. Conserver la version précédente pour le retour arrière.

## Préparer puis installer après accord de production

Depuis le projet Node.js, lancer `node ops/monitor/prepare.mjs CHEMIN_DU_PROJET_PHP NOUVEAU_DOSSIER`. Cette commande locale copie uniquement les fichiers de supervision, le comparateur d’adresses et sa référence PHP. Elle crée `SHA256SUMS`. La comparaison porte sur cette référence, pas sur une lecture à distance des trois configurations.

Sur la machine de supervision, de préférence indépendante de l’hôte MCP, installer les fichiers vérifiés dans `/opt/kash-mcp-monitor`, sous contrôle de root et en lecture seule pour les services. Prévoir Node.js 24 dans `/usr/local/bin` ou `/usr/bin`. Les commandes suivantes supposent ce dossier déjà en place, sans écrasement de fichiers de configuration locaux.

```sh
cd /opt/kash-mcp-monitor
sha256sum -c SHA256SUMS
install -m 0644 kash-mcp-watch@.service kash-mcp-watch@*.timer kash-mcp-ip.service kash-mcp-ip.timer /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/kash-mcp-watch@.service /etc/systemd/system/kash-mcp-watch@*.timer /etc/systemd/system/kash-mcp-ip.*
systemctl daemon-reload
systemctl start kash-mcp-watch@availability.service kash-mcp-watch@catalogues.service kash-mcp-ip.service
systemctl enable --now kash-mcp-watch@availability.timer kash-mcp-watch@catalogues.timer kash-mcp-ip.timer
```

Pour changer de référence, renseigner `KASH_ESSENTIAL_BASELINE` avec la valeur du couple de catalogues à surveiller dans `/etc/kash-mcp-monitor/baseline.conf` au moment de la bascule. Ne placer aucun secret dans ce fichier. Vérifier le résultat en relançant le service de catalogue.

Sur chaque frontal Kash, installer uniquement `oauth.mjs` dans le même dossier avec les unités OAuth. Vérifier la disponibilité de Node.js 24, le chemin du journal et les droits de lecture du groupe `www-data`. Le service n’a pas accès au réseau. Il dispose d’un répertoire d’état privé conservé entre les passages. Protéger les droits du répertoire d’installation. Ne jamais rendre le journal public.

```sh
cd /opt/kash-mcp-monitor
install -m 0644 kash-mcp-oauth.service kash-mcp-oauth.timer /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/kash-mcp-oauth.*
systemctl daemon-reload
systemctl start kash-mcp-oauth.service
systemctl enable --now kash-mcp-oauth.timer
```

Vérifier `systemctl list-timers 'kash-mcp-*'` et les résultats de chaque unité, par exemple `journalctl -u kash-mcp-watch@availability.service -n 10`. Pour interrompre la surveillance, lancer `systemctl disable --now` sur les seuls minuteurs concernés et laisser finir la mesure en cours. Aucun redémarrage de Kash, de Nginx ou des serveurs MCP n’est nécessaire.
