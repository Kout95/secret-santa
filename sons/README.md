# Sons

Joués à l'ouverture du paquet, sur la page d'un participant (`tirage.html`). Le bouton « Son activé / Son
coupé » sous le paquet les coupe, et ce choix est retenu dans le navigateur.

Les deux fichiers viennent de Pixabay, sous la [licence Pixabay](https://pixabay.com/service/license-summary/) :
utilisation libre, sans obligation de citer l'auteur. Chaque fichier porte le nom du moment où il joue.

| Fichier | Joue | Source | Pixabay |
| --- | --- | --- | --- |
| `ouverture-papier.mp3` | au clic sur le paquet, quand il tremble et que le couvercle saute | « Unwrapping a Christmas Present » par DRAGON-STUDIO | https://pixabay.com/sound-effects/film-special-effects-unwrapping-a-christmas-present-451854/ |
| `pere-noel-cloche.mp3` | 0,6 s après le clic, quand le Père Noël sort (`DELAI_CLOCHE` dans `app.js`) | « Christmas Sleigh Bells Jingling » par DRAGON-STUDIO | https://pixabay.com/sound-effects/musical-christmas-sleigh-bells-jingling-451852/ |

## Retouches et mesures

Les fichiers d'origine ont été retouchés avec `ffmpeg`, puis mesurés (`ebur128=peak=true`), pas jugés à
l'oreille :

- **papier** : seul le déchirement est gardé (de 1,9 s à 3,45 s de l'original, 1,55 s), avec un fondu d'entrée
  de 0,05 s et de sortie de 0,25 s. Le déchirement fort tombe de 0,3 à 1,3 s, pendant que le couvercle saute
  (0,45 s). L'original saturait (+1 dBFS) : baissé de 11,2 dB, il fait −20,2 LUFS, crête à −9,8 dBFS ;
- **cloche** : les 1,6 premières secondes, avec un fondu de sortie de 0,5 s pour qu'elle s'arrête net. Premier
  tintement à 0,2 s, soit 0,8 s après le clic, quand le Père Noël sort. Baissée de 5,1 dB : −18,1 LUFS, crête
  à −6,7 dBFS, un peu au-dessus du papier.

Les deux sont réencodés en MP3 128 kb/s, 44,1 kHz. Aucun ne boucle.

Pour remplacer un son : garder le nom `<moment>-<son>.mp3`, mesurer le nouveau fichier de la même façon
(crête sous −1 dBFS, volume autour de −18 à −20 LUFS) et mettre à jour son tableau ici.
