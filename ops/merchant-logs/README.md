# Rotation des journaux du MCP commerçant

## Périmètre et état

Configuration installée le 17 décembre 2026 à 23 h 45 (Paris) sur l’hôte partagé. Deux fichiers sont concernés dans `/root/.pm2/logs/`, `caisse-mcp-out.log` et `caisse-mcp-error.log`. Les autres applications, le journal du démon, Nginx et journald conservent leurs propres règles. Aucun module PM2 supplémentaire.

| Source locale | Fichier installé | Propriétaire et mode |
| --- | --- | --- |
| [Règle](kash-mcp-merchant) | `/etc/logrotate.d/kash-mcp-merchant` | root:root 0644 |
| [Contrôle des fichiers ouverts](kash-mcp-logfiles) | `/usr/local/sbin/kash-mcp-logfiles` | root:root 0755 |

La minuterie système exécute logrotate quotidiennement. Chaque flux conserve le fichier actif et au plus **14 archives**, même les jours sans écriture. Si une exécution est manquée, aucune rotation de rattrapage par jour écoulé n’est garantie. Le premier fichier archivé peut contenir tout l’historique antérieur. Aucune promesse de suppression à 14 jours exacts, ni de quota en octets.

Le [manuel de logrotate](https://man7.org/linux/man-pages/man8/logrotate.8.html) décrit les options employées. Le contrôle initial vérifie que PM2 tient bien les deux fichiers actifs ouverts. Logrotate les renomme en `.1`, crée les nouveaux en 0600 et appelle une fois `pm2 reloadLogs` pour l’ensemble du démon partagé. Le contrôle attend ensuite que les deux descripteurs pointent sur les nouveaux fichiers et que PM2 ait lâché les archives. Aucun redémarrage des applications. La première compression est différée à la rotation suivante. La règle évite la fenêtre de perte entre copie et troncature de `copytruncate`.

## Contrôles effectués

- Hôte avec PM2 5.4.0 et logrotate 3.21.0. Simulation de la configuration globale, puis première rotation ciblée à 23 h 45 min 03 s. Les deux archives ont conservé les numéros d’inode et les tailles d’origine, respectivement 34 454 et 427 431 846 octets. Vérification par métadonnées uniquement.
- Les nouveaux fichiers sont ouverts par le démon. Son PID et les neuf PID supervisés sont restés identiques. Le contrôle local de disponibilité a répondu `ready` et le catalogue public a renvoyé 217 outils.
- Les deux entrées sont présentes dans l’état partagé de logrotate. La simulation suivante ne demandait aucune rotation supplémentaire le même jour. Le minuteur était actif.
- Le 18 décembre à 0 h 00 min 01 s, la minuterie a traité les deux fichiers vides et compressé les premières archives. L’appel initial à Node a échoué dans le contexte durci de logrotate. Le démon est resté lié aux deux fichiers renommés en `.1`. À 0 h 00 min 43 s, la réouverture a été rétablie sans nouvelle rotation. Les deux fichiers `.1` étaient toujours vides. Les archives `.2.gz` mesuraient 5 712 et 31 243 495 octets. Aucun contenu de production lu pour ce contrôle.
- Échec reproduit hors production avec la protection mémoire active. Le réglage [MemoryDenyWriteExecute de systemd](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) empêche la génération de code dynamique. L’option [`--jitless` de Node](https://nodejs.org/api/cli.html#--jitless) s’applique désormais uniquement au client de réouverture. Les protections du service et les paramètres des applications restent inchangés.
- Sur l’hôte, une unité temporaire reprenant les 16 réglages de la section Service relatifs aux protections et à l’ordonnancement a exécuté le contrôle corrigé. La règle a ensuite été rejouée sous ces réglages sur deux fichiers d’essai, avec un état indépendant daté de la veille. Rotation normale, réouverture réelle, vérification des descripteurs et deuxième passage sans effet ont réussi. Les fichiers de production ont gardé leurs inodes.
- Après une simulation indiquant zéro fichier à traiter, le service logrotate a été relancé sans forçage à 0 h 02 min 23 s. Résultat `success`, code 0, aucune nouvelle archive. Les neuf PID et celui du démon sont restés identiques. Les fichiers actifs sont ouverts en 0600. La disponibilité locale et les 217 noms distincts du catalogue public ont été revérifiés. Le premier passage planifié avec la correction reste à observer.
- Empreintes SHA-256 contrôlées après correction le 18 décembre 2026. Les fichiers installés utilisent des fins de ligne LF.

```text
92e6bd0fb85b71772502d1d1c6a16066b050612b84b46f23c114b401cc02f242  kash-mcp-merchant
626e16b527f0f81ac7344391253e029258a96dcba9ab4df0d52064fa47d0a1d0  kash-mcp-logfiles
```

## Suivi sur l’hôte en lecture seule

```sh
systemctl show logrotate.timer -p ActiveState -p NextElapseUSecRealtime
systemctl show logrotate.service -p Result -p ExecMainStatus -p ExecMainExitTimestamp
/usr/bin/python3 -I -B /usr/local/sbin/kash-mcp-logfiles check
grep -F '/root/.pm2/logs/caisse-mcp-' /var/lib/logrotate/status
stat -c '%n %a %s %y' /root/.pm2/logs/caisse-mcp-out.log* /root/.pm2/logs/caisse-mcp-error.log*
sha256sum /etc/logrotate.d/kash-mcp-merchant /usr/local/sbin/kash-mcp-logfiles
```

Après le passage prévu le 19 décembre à minuit (Paris), vérifier la progression de l’état des deux fichiers, les archives `.1`, `.2.gz` et `.3.gz`, le résultat du service et le code zéro de `check`. Au quinzième passage ayant effectivement archivé les fichiers, vérifier le plafond de 14 archives par flux et la disparition de l’historique initial. Aucun besoin de lire les lignes des journaux.

En cas d’erreur après renommage, la rotation peut être partielle et le démon peut encore écrire dans une archive. Conserver tous les fichiers, examiner les métadonnées et les descripteurs, puis rétablir la réouverture sous contrôle d’exploitation. Le contrôle initial bloque une nouvelle rotation si les descripteurs sont incohérents. Ne pas forcer de deuxième passage et ne pas purger les journaux. Pour désactiver la règle après autorisation, sortir uniquement le fichier de configuration du dossier inclus, vérifier la simulation globale, puis retirer l’auxiliaire lorsqu’il n’est plus référencé ni utilisé. Conserver l’état de logrotate et les archives pour décision de conservation. La rotation redevient alors manuelle.

## Test isolé sous PowerShell

Depuis la racine du dépôt MCP, avec Docker en mode Linux. La construction installe les dépendances. L’essai utilise deux processus fictifs et une seule source montée en lecture seule, sans réseau ni répertoire PM2 de l’hôte. Le noyau Linux de Docker doit prendre en charge la protection mémoire `PR_SET_MDWE`. Le test s’arrête si celle-ci est indisponible.

```powershell
docker build --quiet -t kash-mcp-pm2-retention:local -f ops/merchant-logs/tests/Dockerfile ops/merchant-logs/tests
$path=(Resolve-Path -LiteralPath 'ops/merchant-logs').ProviderPath
docker run --rm --network none --mount "type=bind,source=$path,target=/test,readonly" kash-mcp-pm2-retention:local
```

Le [test](tests/check.py) active la restriction mémoire pour logrotate et exécute 15 rotations avec des marqueurs synthétiques, vérifie les octets et les droits des fichiers, le maintien des processus, le passage sans effet le même jour, les journées vides, la compression, l’expiration et l’absence de rotation du témoin. Le premier changement de jour est simulé en datant l’état de la veille à 23 h 45, sans forçage. Le test simule aussi un descripteur incohérent et vérifie que la rotation se bloque avant modification des archives.
