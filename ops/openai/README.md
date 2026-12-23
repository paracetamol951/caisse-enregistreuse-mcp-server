# Domaines OpenAI et reverse proxy des trois applications

État du 17 décembre 2026. Configuration préparée pour revue, sans modification de production. La vérification de l’entreprise NetAssembly dans le portail est acquise. Celle des trois domaines reste à faire lors de la connexion de chaque MCP dans son propre brouillon.

| Application | URL MCP de la fiche | Hôte proposé pour la preuve | Emplacement du fichier |
| --- | --- | --- | --- |
| Kash.click commerçant | `https://mcp.kash.click/mcp` | `mcp.kash.click` | Nginx, rôle `merchant` |
| Kash Nearby | `https://nearby.kash.click/mcp` | `nearby.kash.click` | Nginx, rôle `nearby` |
| Kash partenaire | `https://mcp.kash.click/mcp/partner` | `kash.click`, si proposé | Chaque frontal Apache, rôle `partner` |

[OpenAI](https://developers.openai.com/plugins/deploy/submission#domain-verification-details) attend un seul jeton en texte brut à `https://<hôte>/.well-known/openai-apps-challenge`. Les chemins MCP ne différencient pas les preuves. Le portail détermine les domaines parents autorisés. **Si le portail refuse le parent ou si une adresse est déjà utilisée, interrompre cette attribution.** Conserver la preuve existante. Étudier un nom dédié et son impact sur OAuth ou consulter le support OpenAI. Ne jamais alterner ni concaténer deux valeurs. Ne pas modifier les audiences ou rediriger le partenaire vers le domaine parent.

## Recette locale

Depuis le projet Node.js sous Windows avec Node 24, les dépendances installées et Docker Desktop en mode Linux, lancer les deux contrôles.

```powershell
npm.cmd run test:buyer
& .\ops\openai\tests\run.ps1
```

Le second construit l’image Debian avec les dépendances des deux manifestes npm, puis démarre un conteneur sans réseau externe. Les certificats et les preuves de test y sont éphémères. Nginx relaie les appels vers le vrai processus Nearby compilé. Les autres routes existantes sont simulées, de même que la terminaison TLS devant Apache. Le test vérifie les deux versions de MCP et les preuves avec validation TLS. Il ne valide ni le DNS public, ni le répartiteur réel, ni les écrans du portail.

## Préparation de la mise en service

À effectuer uniquement après autorisation de mise en production. Sauvegarder les configurations actives hors des répertoires inclus automatiquement. Vérifier les versions réellement installées, les noms de site, les ports, les adresses A et AAAA et le certificat présenté. Les fichiers ci-dessous sont des ajouts ciblés. Ne pas remplacer un site existant en bloc.

### Commerçant, sur l’hôte Nginx MCP

1. Installer [merchant.conf](nginx/merchant.conf) sous `/etc/nginx/snippets/kash-openai-merchant.conf`. Ajouter `include /etc/nginx/snippets/kash-openai-merchant.conf;` **dans le bloc TLS** de `mcp.kash.click` de `/etc/nginx/sites-enabled/mcpkash.conf`. Aucune autre route n’est à modifier.
2. Préserver `/mcp`, `/mcp/partner` et leurs métadonnées sur le serveur existant (port 8787). L’acheteur général conserve `/mcp/buyer`, sa carte et ses métadonnées OAuth sur le port **18788** en production. Conserver la découverte, les callbacks et les restrictions de santé existants.
3. Après chaque modification Nginx, exécuter `nginx -t` puis, en cas de succès seulement, `systemctl reload nginx`. Tant que la preuve manque, le chemin doit rester indisponible.

### Kash Nearby, sur le même hôte Nginx

1. Préparer `/opt/kash-mcp-nearby` avec le build Node 24, `package.json`, le verrou npm et les dépendances de production. Inclure la sélection compilée, sans fichier .env ni secrets. Utiliser un répertoire indépendant de l’acheteur général. Confirmer que le port **18789** est libre et le binaire Node 24 présent sous `/usr/local/bin/node`.
2. Installer [l’unité systemd](kash-mcp-nearby.service) dans `/etc/systemd/system/`. Contrôler avec `systemd-analyze verify /etc/systemd/system/kash-mcp-nearby.service`, puis `systemctl daemon-reload` et `systemctl enable --now kash-mcp-nearby`. Vérifier en local que `http://127.0.0.1:18789/healthz` indique `kash-nearby`. L’unité n’écoute que sur la boucle locale. Les seuls flux applicatifs sortants nécessaires sont les flux publics HTTPS de l’annuaire et du catalogue sur `caisse.enregistreuse.fr`.
3. Installer [nearby-http.conf](nginx/nearby-http.conf) comme site distinct `zz-kash-nearby-http.conf`, après le site par défaut. Créer le répertoire `/var/www/kash-nearby-acme` et activer ce site. Seul le chemin de validation ACME y est servi. Faire pointer `nearby.kash.click` vers l’hôte Nginx du MCP, par exemple via un CNAME vers `mcp.kash.click` si toutes les adresses aboutissent à ce serveur. Les exemples écoutent en IPv4. En cas d’AAAA, configurer aussi les écoutes IPv6 correspondantes ou utiliser uniquement les adresses réellement desservies.
4. Après propagation et contrôle du chemin ACME, demander le certificat avec `certbot certonly --webroot -w /var/www/kash-nearby-acme -d nearby.kash.click`. Contrôler les chemins du certificat, du fichier d’options et des paramètres DH, puis le renouvellement et le rechargement de Nginx.
5. Installer [nearby-https.conf](nginx/nearby-https.conf) comme site séparé `zz-kash-nearby-https.conf`. Nginx traduit uniquement `/mcp` vers `http://127.0.0.1:18789/mcp/nearby`. Aucune route OAuth, de santé ou d’annuaire général n’est exposée. Ne jamais utiliser un autre service comme solution de repli.
6. Refaire les [contrôles publics de Kash Nearby](../../publication/KASH-NEARBY.md#reproduire-les-contrôles) avant de reconstruire son archive. **Ne pas envoyer le ZIP du lot 3** qui vise encore l’acheteur général. Le registre MCP général et les URL destinées aux autres clients restent inchangés.

### Partenaire, seulement si le portail propose le parent kash.click

Le domaine parent héberge uniquement la preuve. Les appels MCP restent sur `mcp.kash.click`. Sur chacun des trois frontaux, installer [partner.conf](apache/partner.conf) sous `/etc/apache2/kash-openai-partner.conf`. Ajouter la ligne suivante **dans chaque VirtualHost du seul domaine kash.click**, près de l’alias OAuth existant.

```apache
Include /etc/apache2/kash-openai-partner.conf
```

Vérifier les deux chemins de desserte, port 80 dans `sites-available/cash-click.conf` et port privé 8080 dans `conf-available/kash-lb-private-port.conf`. Laisser les autres sites, l’accès santé, les restrictions de fichiers cachés et l’alias OAuth intacts. Le stockage est extérieur aux répertoires de versions du site. N’activer aucune exception globale sur `.well-known`. Contrôler les modules alias, headers et env, puis `apache2ctl configtest` avant tout rechargement. Vérifier la desserte par chaque frontal avec l’en-tête `Host: kash.click` puis via le répartiteur HTTPS, sans mise en cache sur ce chemin.

## Vérification d’un domaine

1. Dans le [portail](https://platform.openai.com/plugins), ouvrir le brouillon de l’application concernée et choisir MCPs puis Connect. Vérifier l’URL, le mode d’authentification et l’hôte proposé. Confirmer l’attribution de cet hôte avant toute installation. La vérification de domaine est distincte du contrôle de l’entreprise et de la soumission.
2. Conserver la valeur exacte fournie par le portail dans un fichier temporaire privé hors dépôt, sans BOM, espace ni saut de ligne. Ne pas l’inscrire dans une ligne de commande, un journal ou un ZIP. Le script [proof.sh](proof.sh) lit uniquement l’entrée standard. Les exemples ci-dessous utilisent le rôle `nearby`. Choisir `merchant` ou `partner` pour les autres cas et utiliser un fichier source propre à chaque application.
3. Depuis la machine de destination, exécuter la première commande en tant que root. Pour le partenaire, installer la même preuve sur chaque frontal. L’installation crée `/var/lib/kash-openai/<rôle>/openai-apps-challenge` de manière atomique. Relancer avec la même valeur est sans effet. Une autre valeur est refusée.
4. Exécuter la seconde commande depuis un réseau externe avec DNS et certificats publics. Elle utilise Bash et curl, exige une réponse directe HTTPS 200 en `text/plain` et compare les octets sans afficher la réponse. Elle ne modifie aucun fichier servi.

```bash
bash proof.sh install nearby < /run/private/nearby.proof
bash proof.sh verify nearby < /run/private/nearby.proof
```

5. Après concordance, sélectionner **Verify Domain** et contrôler le statut de la bonne application. Nettoyer la copie temporaire, conserver le fichier servi pour les contrôles ultérieurs. Vérifier ensuite les outils découverts. La connexion OAuth du partenaire reste un travail distinct.

## Contrôles de non-régression et retour arrière

- Recontrôler les cartes de découverte et les métadonnées OAuth des trois accès historiques. Comparer les résultats de découverte MCP avant et après intervention, en particulier le maintien de l’accès consommateur général.
- Vérifier que les cinq outils publics de Nearby ne proposent ni GPS ni connexion, et que les chemins `/mcp/buyer`, `/mcp/partner` et `/healthz` restent indisponibles sur son domaine.
- En cas d’incident, rétablir les seuls fichiers modifiés à partir de leur sauvegarde. Tester la configuration avant rechargement. Si Nearby doit être retiré, laisser son hôte répondre en erreur tant que le DNS le désigne pour éviter de servir le site par défaut. Retirer ensuite le DNS, attendre l’expiration du cache et désactiver son unité dédiée. Préserver les preuves des autres applications. Pour une rotation, confirmer l’attribution du domaine et archiver l’ancien fichier hors des répertoires servis avant d’installer son remplaçant.
