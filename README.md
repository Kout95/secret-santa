# Sous le sapin

Un petit site statique pour organiser un Père Noël secret à distance. L'organisateur saisit les participants et les règles, lance le tirage, puis envoie à chacun son lien personnel. En ouvrant son lien, chacun découvre qui il doit gâter, et seulement cela.

Rien n'est envoyé à un serveur : le tirage se fait dans le navigateur de l'organisateur, et chaque résultat voyage dans le lien de la personne concernée.

## Utilisation

**L'organisateur** (`index.html`) :

1. donne un nom à l'événement (obligatoire, 60 caractères au plus) et, s'il le souhaite, un mot pour les participants (budget, date, lieu… 400 caractères au plus). Ce mot s'affiche sur chaque lien, avant l'ouverture du paquet ;
2. ajoute les participants (les noms en double sont refusés, sans tenir compte des majuscules) ;
3. choisit le nombre de tirages *k* : combien de personnes chacun doit gâter ;
4. ajoute les exclusions (« Marie ne doit pas tirer Paul »), dans un sens ou dans les deux ;
5. coche au besoin « Pas de réciprocité » : si Marie offre à Paul, Paul n'offre pas à Marie ;
6. choisit l'ambiance des liens : « Nuit de Noël » (par défaut) ou « Jour ». La page de chaque participant s'ouvre dans cette ambiance ;
7. lance le tirage. La page n'affiche jamais les résultats, seulement la liste des participants avec, pour chacun, « Copier le lien » et « Partager ».

La saisie est gardée dans le navigateur (`localStorage`) pour ne pas tout retaper. Le résultat du tirage ne l'est jamais : les liens disparaissent si la page est rechargée ou fermée. La page prévient avant, tant qu'aucune sauvegarde n'a été gardée.

**Sauvegarde de l'organisateur.** Après le tirage, l'organisateur peut garder de quoi renvoyer un lien perdu :

- **le lien organisateur** (`index.html?orga=…`), à mettre en favori. Il rouvre la liste des participants avec les boutons « Copier le lien » et « Partager », qui redonnent exactement les mêmes liens, au caractère près. Les résultats ne sont toujours pas affichés. À l'ouverture, la sauvegarde est retirée de la barre d'adresse ;
- **un fichier texte** qui contient le lien organisateur et, sans mot de passe, le lien de chaque participant.

Un **mot de passe facultatif** chiffre la sauvegarde (AES-256-GCM, clé dérivée par PBKDF2-SHA-256 avec 600 000 itérations). Le fichier ne contient alors plus aucun lien en clair. Sans mot de passe, la sauvegarde est seulement encodée : elle permet de voir tous les tirages, il faut la garder pour soi. Rien ne relie la sauvegarde aux liens des participants : un participant ne peut ni la deviner ni la reconstruire à partir du sien.

La sauvegarde garde le germe du tirage plutôt que le sel de chaque lien, ce qui la raccourcit d'environ moitié : environ 400 caractères pour 10 personnes avec mot de passe. Elle se termine aussi par une empreinte : un lien organisateur coupé en route par une messagerie est signalé comme « incomplet », avant même de demander le mot de passe, au lieu de passer pour un mauvais mot de passe.

**Chaque participant** (`tirage.html?c=…`) voit le nom de l'événement, « Tirage de Marie » et un paquet cadeau. Les noms n'apparaissent qu'en ouvrant le paquet : un aperçu de lien ou une ouverture par erreur ne dévoile rien. À l'ouverture, un Père Noël qui danse sort du paquet (`pere-noel.webp`, un WebP animé à fond transparent), sans recouvrir ni retarder les noms. Deux sons accompagnent l'ouverture, un papier déchiré puis des grelots (voir [`sons/README.md`](sons/README.md)). Pour montrer la page à quelqu'un, « Cacher mon tirage » retire les noms de la page en laissant le paquet ouvert ; ils restent cachés si on referme puis rouvre le paquet pour rejouer l'animation.

**Thème.** Le site s'ouvre en « nuit de Noël » (bleu nuit, or, neige), quel que soit le réglage du système. Le bouton lune / soleil passe en mode jour, et ce choix est retenu dans le navigateur du visiteur. Sur la page d'un participant, l'ambiance choisie par l'organisateur l'emporte : le bouton y fonctionne, mais seulement le temps de la visite.

## Les règles du tirage

- Chacun offre à exactement *k* personnes et reçoit exactement *k* cadeaux.
- Personne ne se tire soi-même, ni deux fois la même personne.
- Les exclusions sont respectées, ainsi que la non-réciprocité si elle est cochée.
- Le tirage est aléatoire (générateur `crypto.getRandomValues`). Il n'y a pas de cercle du type « chacun offre aux *k* suivants », qui laisserait deviner les tirages des autres.

Avant le tirage, et à chaque modification, la page vérifie que la configuration est possible. Tant qu'elle ne l'est pas, le bouton reste désactivé et une phrase explique pourquoi, par exemple « Avec 3 tirages, Marie n'a que 2 destinataires possibles ».

- **Contrôles simples** : *k* ≤ *n* − 1, assez de destinataires et assez d'offreurs possibles pour chaque personne. Sans réciprocité, il faut aussi au moins 2*k* + 1 participants, et que chacun puisse être relié à 2*k* personnes différentes.
- **Contrôle exact sans la non-réciprocité** : un calcul de flot maximal. La source est reliée à chaque offreur (capacité *k*), chaque offreur à ses destinataires autorisés (capacité 1), et chaque destinataire au puits (capacité *k*). Le tirage est possible si et seulement si le flot vaut *n* × *k*.
- **Avec la non-réciprocité** : une recherche avec retour arrière, qui traite d'abord les personnes les plus contraintes, avec redémarrages et une limite d'une seconde. Si la recherche a tout exploré sans solution, la page dit « impossible ». Si elle s'arrête sur la limite de temps, elle dit seulement « probablement impossible ».

Le tirage lui-même est une recherche avec retour arrière dans un ordre mélangé au hasard. Toutes les règles sont revérifiées sur le résultat avant la création des liens.

## Les liens personnels et la limite du secret

Le résultat de chaque personne est placé dans le paramètre `c` de son lien (`tirage.html?c=…`), en base64url d'un format binaire compact (détaillé dans `draw.js`) :

- un octet de version, un octet d'ambiance (`nuit` ou `jour`) et le nombre de destinataires ;
- un sel de 128 bits (voir plus bas) ;
- le nom de l'événement, l'offreur, ses destinataires et le mot de l'organisateur, en UTF-8, séparés par un octet nul ;
- une empreinte de 2 octets : un lien coupé ou modifié en route est refusé (« Ce lien semble abîmé ») au lieu de s'afficher à moitié.

Les données sont dans un paramètre et pas après un `#`, parce que certaines messageries (Messenger) coupent les liens au `#`. En contrepartie, GitHub Pages reçoit le lien complet et peut le garder dans ses journaux, alors que la partie après un `#` ne quitte jamais le navigateur. Les pages ne transmettent leur adresse à aucun autre site (`no-referrer`, et aucune requête vers l'extérieur).

Le mot de l'organisateur est recopié dans chaque lien, d'où sa limite de 400 caractères. Avec un message typique, un lien fait environ 220 caractères. Même dans le pire cas (tous les champs au maximum, avec des caractères qui prennent 3 octets en UTF-8), il reste sous la limite de 4 096 caractères acceptée par la page, ce que vérifient les tests.

**Ce qui est protégé.** On part du principe que l'organisateur ne triche pas : c'est lui qui distribue les liens. Un participant, lui, ne peut pas retrouver le lien ni le tirage d'un autre à partir du sien :

- chaque lien ne contient que le tirage de son destinataire. Il n'y a ni clé commune ni numéro entre les liens ;
- chaque lien porte un sel de 128 bits. Les sels d'un tirage sont dérivés, par HMAC-SHA-256, d'un germe aléatoire que seule la page de l'organisateur connaît (et sa sauvegarde, qui n'a ainsi pas à garder chaque sel). Depuis son propre sel, un participant ne peut retrouver ni le germe ni le sel d'un autre. Même en connaissant le format et en essayant tous les destinataires possibles, il ne peut donc pas reconstruire le lien exact de quelqu'un d'autre ;
- remplacer son propre nom par celui d'un autre dans son lien ne fait que réafficher son propre tirage sous un autre nom.

**Ce qui ne l'est pas.** L'encodage empêche de lire un lien d'un coup d'œil, mais ce n'est pas du chiffrement. Quelqu'un qui met la main sur le lien complet d'un autre participant (message transféré, écran partagé, téléphone prêté, journaux du serveur) peut le décoder et lire son tirage, même sans cliquer sur « Révéler ». Il faut donc envoyer chaque lien à son seul destinataire, en message privé.

## Sécurité

- **Pas d'injection de HTML.** Les noms et le nom de l'événement, qu'ils viennent de la saisie ou d'un lien, sont toujours affichés comme du texte (`x-text` d'Alpine), jamais comme du HTML.
- **Politique de sécurité du contenu (CSP)** sur les deux pages : scripts de l'origine du site uniquement, aucun script ni style en ligne, aucune requête réseau depuis le code (`connect-src 'none'`), styles, polices et images limités au site. Un script ou une image injectés seraient bloqués, ce que vérifient les tests. `'unsafe-eval'` reste nécessaire à Alpine, qui évalue les expressions écrites dans les attributs du HTML ; aucune donnée saisie ne passe par là.
- **Liens forgés.** Un lien n'est accepté que s'il respecte les règles de la page de l'organisateur : longueurs maximales, au plus 10 destinataires, ni doublon ni soi-même, 4 096 caractères au plus. Les caractères invisibles et d'inversion de sens sont retirés de tous les noms, pour qu'un nom ne puisse pas s'afficher à la place d'un autre.
- **Noms piégés.** Un participant nommé `__proto__` ou `constructor` est un participant comme un autre (objets sans prototype).
- **Référent.** `no-referrer` sur les deux pages. De toute façon, la partie après le `#` n'est jamais transmise, ni au serveur ni dans l'en-tête `Referer`.
- **Aucun tiers.** Les polices sont servies par le site, comme tout le reste : un visiteur ne contacte que GitHub Pages, et son adresse IP n'est transmise à personne d'autre.
- **Chaîne de déploiement.** Alpine et les polices sont copiés dans le dépôt et vérifiés par empreinte SHA-256. Les actions GitHub sont épinglées par empreinte de commit, avec Dependabot pour les mises à jour. Le workflow a des droits minimaux (lecture seule pour les tests), seule la branche `main` peut déployer, et seuls les fichiers du site sont publiés.
- **Limites connues.** Un lien n'est pas signé : quelqu'un peut fabriquer un faux lien « Tirage de Paul » et l'envoyer à Paul. Les liens font donc foi parce qu'ils viennent de l'organisateur. GitHub Pages ne permet pas d'envoyer d'en-têtes HTTP ; la protection contre l'affichage du site dans un cadre (`frame-ancestors`) n'est donc pas possible, sans grand enjeu ici.

## Développement

Le site est fait de HTML, CSS et JavaScript écrits à la main, sans étape de build. La seule bibliothèque est [Alpine.js](https://alpinejs.dev/) 3.14.9, copiée dans `vendor/` et vérifiée par empreinte SHA-256. Les polices Playfair Display et Source Sans 3 (licence OFL) sont copiées dans `vendor/fonts/`, avec leurs empreintes dans `vendor/fonts/SHA256SUMS`. Node ne sert qu'aux tests et au serveur de développement.

```sh
make setup         # installe Node 26 avec nvm et vérifie l'environnement
make dev           # sert le site sur http://127.0.0.1:8000/
make test          # tous les tests : logique du tirage + pages dans Chrome headless
make test-unit     # tests de draw.js seulement
make test-browser  # tests des pages seulement
make screenshots   # tests navigateur + captures d'écran dans screenshots/
make partage       # régénère les images d'aperçu pour les réseaux sociaux
make site          # rassemble les fichiers publiés dans _site/
make doctor        # vérifie Node, Chrome et l'intégrité d'Alpine et des polices
make vendor        # retélécharge Alpine et vérifie son empreinte
```

Sans `make`, depuis la racine du dépôt : `node --test`. Les tests de `draw.js` tournent avec Node 20 ou plus. Les tests des pages demandent Node 22 ou plus (pour son `WebSocket` intégré) et Chrome. Ils sont ignorés si Chrome est introuvable ; la variable `CHROME_PATH` permet de l'indiquer.

Les tests des pages pilotent un vrai Chrome headless. Ils vérifient le parcours complet de l'organisateur, que les résultats n'apparaissent ni sur sa page ni dans `localStorage`, la révélation au clic, les liens abîmés, le mode « moins d'animations », l'absence de défilement horizontal sur téléphone et le contraste des textes dans les deux thèmes.

### Fichiers

| Fichier | Rôle |
| --- | --- |
| `index.html` | page de l'organisateur |
| `tirage.html` | page d'un participant |
| `draw.js` | logique du tirage : faisabilité, tirage, vérification, encodage des liens. Utilisé par les deux pages et par les tests |
| `app.js` | composants Alpine des deux pages |
| `decor.js` | guirlande, branches et symboles SVG dessinés en code, thème jour / nuit |
| `theme-init.js` | thème appliqué avant le premier affichage (sans script en ligne, pour la CSP) |
| `styles.css` | styles communs, thème « nuit de Noël », neige en CSS |
| `vendor/` | Alpine.js, et les polices dans `vendor/fonts/` (avec leurs licences) |
| `partage/` | images d'aperçu pour les réseaux sociaux (1200 × 630), générées par `make partage` |
| `scripts/serve.js` | serveur statique de développement, aussi utilisé par les tests |
| `scripts/partage.js`, `scripts/partage/` | capture des images d'aperçu dans Chrome headless, et leurs pages sources (non publiées) |
| `test/` | tests `node --test` |

## Publication sur GitHub Pages

Le workflow [`.github/workflows/pages.yml`](.github/workflows/pages.yml) s'occupe de tout :

- à chaque pull request : `make doctor` puis `make test` (tests du tirage et des pages dans Chrome headless) ;
- à chaque push sur `main` : les mêmes tests, puis `make site`, qui copie seulement les fichiers du site dans `_site/` (sans tests ni outils), et déploiement statique sur GitHub Pages. Si un test échoue, rien n'est déployé.

Côté dépôt, la source de Pages doit être réglée sur *GitHub Actions* : *Settings* → *Pages* → *Build and deployment* → *Source : GitHub Actions*. Les actions utilisées sont épinglées par empreinte de commit.

Tout est servi par le dépôt, polices et décorations comprises : le site ne charge rien depuis un autre domaine.

**Aperçus de partage.** Les deux pages déclarent une image Open Graph, dont l'adresse absolue (`https://kout95.github.io/secret-santa/partage/…`) est à changer si le site déménage. L'aperçu d'un lien de participant est le même pour tous et ne dévoile rien : la partie après le `#` n'est de toute façon jamais envoyée au robot qui le génère.
