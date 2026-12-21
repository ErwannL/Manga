# Guide de démarrage

English version: [guide-demarrage.en.md](guide-demarrage.en.md)

Ce guide décrit ce que Lumiraw sait faire aujourd'hui, et seulement cela. Les limites sont indiquées à chaque étape. Lumiraw
traite des pages que vous avez le droit de traiter (plateformes officielles, éditeurs, auteurs, vos propres pages) ; il ne
publie ni n'héberge jamais aucune page.

Les prix ne sont pas fixés : partout où un tarif apparaît, c'est « Prix à venir ».

## 1. Installer l'extension

L'extension fonctionne sur Chrome, Brave, Edge et Opera (Manifest V3). Elle n'est pas encore publiée sur les boutiques : les
boutons de la page « Télécharger » affichent « Bientôt disponible ».

1. Récupérez le zip de l'extension sur la page « Télécharger » du site (ou construisez-la : `npm run build -w @manga/extension`,
   dossier `apps/extension/dist`). Décompressez le zip.
2. Ouvrez `chrome://extensions` (ou `brave://extensions`, `edge://extensions`, `opera://extensions`).
3. Activez le **mode développeur**, puis « Charger l'extension non empaquetée » et choisissez le dossier décompressé.
4. Épinglez l'icône de l'extension pour ouvrir la popup facilement.

La page « Télécharger » du site détaille ces étapes une par une, avec des captures de `chrome://extensions` et des boutons pour
copier les adresses. Les captures se régénèrent avec `node apps/site/scripts/install-screenshots.mjs` (extension construite).

Seul Chromium est testé automatiquement ; Brave, Edge et Opera n'ont pas été vérifiés à la main.

**Langue de l'interface.** Popup → *Paramètres* → « Langue de l'interface » : Automatique (langue du navigateur), Français ou
English. Le réglage s'applique à la popup, à l'éditeur, aux messages sur la page et au menu du clic droit. L'application mobile a le même
sélecteur ; le site reste en français pour l'instant.

## 2. Créer un compte et se connecter

1. Sur le site, page « Compte » : formulaire **Inscription** (adresse e-mail, mot de passe d'au moins 10 caractères, case à
   cocher pour accepter les CGU et la politique de confidentialité).
2. Dans la popup de l'extension, connectez-vous avec le même e-mail et mot de passe. La popup affiche votre **quota** : pages
   restantes, plan et crédits.
3. Hors développement local, l'URL de l'API se règle dans *Paramètres* (`https` obligatoire, sauf `localhost`) ; le navigateur
   demande l'autorisation d'accéder à cet hôte.
4. Collez votre **clé Anthropic** (`sk-ant-…`, créée sur https://platform.claude.com/settings/keys) dans « Ma clé Anthropic ».
   Elle reste dans le navigateur (`chrome.storage.local`) et part avec chaque traduction dans l'en-tête `X-Anthropic-Key` ; le
   serveur s'en sert le temps de l'appel, sans l'enregistrer ni la journaliser. Les pages traduites avec votre clé ne comptent
   pas dans le quota : Anthropic vous les facture directement. En production, sans clé de l'utilisateur ni clé serveur, la
   traduction est refusée (400 `ANTHROPIC_KEY_REQUIRED`).

Le plan gratuit donne 10 pages par mois ; les plans mensuel et annuel 300 pages par mois ; des packs de crédits (50, 200 ou
1 000 pages) s'ajoutent au quota. Le paiement n'est pas encore ouvert : les boutons sont désactivés et indiquent « Prix à venir ».
Il n'existe pas d'achat à vie qui inclurait des traductions illimitées.

**Langue cible.** Dans la popup (ou sur la page Compte), choisissez « Langue cible ». Le français et l'anglais sont la qualité
optimale ; plus de 50 autres langues sont en **bêta** et un avertissement s'affiche quand vous en choisissez une. Le choix est
enregistré sur votre compte.

## 3. Traduire une page

Trois façons de lancer une traduction sur une page web :

- **Clic droit** sur une image, puis « Traduire cette image » ;
- **Popup** → « Sélectionner une image de la page » : survolez puis cliquez, ou utilisez les flèches / Tab puis Entrée au
  clavier. Échap annule ;
- **Popup** → « Traduire toute la page » : pour lire un chapitre entier, d'une traite.

**Le bandeau de lecture.** « Traduire toute la page » floute la page (rien n'est dévoilé) et affiche « Traduction en cours » avec
l'avancement. L'extension parcourt tout le chapitre, y compris les images qui ne se chargent qu'en défilant, puis revient au
début, retire le bandeau et vous souhaite une bonne lecture. Gardez l'onglet ouvert au premier plan. Vous n'êtes jamais bloqué :

- **Lire sans attendre** (ou Échap) retire le bandeau tout de suite ; la traduction continue pendant votre lecture ;
- si une image échoue, elle reste en version originale et le bandeau le dit à la fin ;
- si plus rien n'avance, le bandeau se retire de lui-même.

Les images que le site ajoute ensuite sont traduites au fur et à mesure, sans retraduire celles qui le sont déjà. Le panneau en
bas à droite montre alors l'avancement ; « Arrêter le suivi » l'interrompt, « Fermer » le range (il revient s'il y a du nouveau).

La traduction apparaît **superposée** à l'image : le texte d'origine est effacé dans la forme de la bulle et la traduction y est
lettrée. La barre de commandes est repliée en un petit bouton « 文 » dans le coin de l'image, qui tourne pendant la
traduction : un clic l'ouvre (avancement, masquer ou réafficher la couche, mode éditeur, fermer). Si le site décharge une
image quand on s'en éloigne, sa traduction est masquée avec elle et revient quand l'image revient. La page elle-même n'est jamais modifiée. Le texte traduit reste lisible par les
lecteurs d'écran.

**Image que le site refuse de partager.** Certains sites rangent leurs images sur un autre domaine que l'extension ne peut pas
relire. Dans ce cas, le navigateur vous demande l'accès à ce seul domaine quand vous cliquez sur « Traduire toute la page » :
accepter est le plus rapide. Si vous refusez, Lumiraw lit les images **à l'écran**, comme une capture : c'est plus lent et la page
défile pendant la lecture, puis revient à sa place. Gardez l'onglet au premier plan pendant ce temps.

Une page déjà traduite est gardée dans le **cache local** de votre navigateur (textes et positions, jamais d'image) : la
retraduire ne consomme rien. *Paramètres* → « Vider le cache » l'efface.

Lumiraw lit le japonais (y compris vertical), le coréen, le chinois et l'anglais. Le résultat dépend de la qualité de l'image ;
les trames denses, les onomatopées et l'écriture manuscrite restent des cas difficiles.

## 4. Mémoire de série

La mémoire de série garde les personnages, leur façon de parler (tutoiement ou vouvoiement), un glossaire et les expressions
récurrentes, et les réutilise à chaque traduction. Un terme verrouillé du glossaire est rendu de la même façon d'un chapitre à
l'autre ; sur notre essai de 3 chapitres, le terme est resté constant (résultats enregistrés, page de démonstration, pas un
engagement sur vos propres œuvres).

- Dans la popup, le sélecteur « Série (mémoire de série) » choisit la série appliquée aux traductions suivantes.
- La **création** des séries et l'édition de leur glossaire et de leurs fiches se font aujourd'hui par l'API (voir le README,
  section « Mémoire de série » et routes `/series`) ; il n'y a pas encore d'écran dédié dans l'extension ni sur le site.

## 5. Éditeur et workflow de relecture

Après une traduction, le bouton **Mode éditeur** de l'overlay ouvre un onglet avec la page localisée et la liste des bulles.

- Chaque bulle affiche le texte d'origine et le texte traduit, modifiable ; un statut (Traduit, validée…) et un bouton
  « Valider ». Le texte est relettré immédiatement ; s'il ne tient pas dans la bulle, un message « Texte trop long » le signale.
- Taille de police par bulle (0 = automatique), position et taille de la bulle par champs numériques.
- Annuler / Rétablir (Ctrl+Z, Ctrl+Y ou Ctrl+Maj+Z), « Rétablir la traduction d'origine ».
- Raccourcis clavier : bulle suivante / précédente, modifier, valider et passer à la suivante, quitter le champ ; le bouton « ? »
  affiche l'aide. Navigation clavier complète.
- **Exporter en PNG** : image aux dimensions de l'original, téléchargée par le navigateur.
- Vos corrections sont gardées localement dans le navigateur (jamais envoyées au serveur par l'éditeur seul).

**Workflow traducteur → correcteur.** Une série est partagée avec d'autres comptes sous le rôle *traducteur* ou *correcteur*
(invitation par e-mail, via l'API). Dans l'éditeur, le panneau « Workflow » permet de lier la page à une série, un chapitre et un
numéro de page, d'enregistrer ou de recharger le texte du serveur, puis :

| Statut | Qui agit |
|---|---|
| Brouillon | le traducteur enregistre et **soumet en relecture** |
| En relecture | le correcteur commente, **demande des changements** (commentaire obligatoire) ou **approuve** |
| Changements demandés | le traducteur corrige et resoumet |
| Approuvée | page verrouillée |

L'historique (qui a changé quoi, quand, avec les commentaires) est consultable et ne peut être ni modifié ni supprimé. Limites :
la liaison à la série est manuelle, et il n'y a pas de notification d'invitation par e-mail.

## 6. Sens de lecture

L'ordre des bulles sert au contexte de traduction et à la numérotation dans l'éditeur. Popup → « Sens de lecture » :

| Réglage | Ordre |
|---|---|
| Auto (défaut) | selon la langue lue et le format : bande verticale de haut en bas, japonais de droite à gauche, autres langues de gauche à droite |
| Manga ← | droite vers gauche |
| Webtoon ↓ | de haut en bas |
| Comics → | gauche vers droite |

Un réglage explicite n'est jamais modifié. Détails dans [formats.md](formats.md).

## 7. Webtoons et bandes verticales

Une image beaucoup plus haute que large (hauteur / largeur > 2,5) est **découpée en tranches** qui se recouvrent, envoyées dans
l'ordre pour que chaque tranche profite du contexte de la précédente, puis recollées en supprimant les doublons. Chaque tranche
compte pour **une page de quota** (décompte provisoire) : une bande de 6 tranches coûte 6 pages, 12 tranches au plus. Une tranche
en échec est remboursée. Une tranche déjà en cache ne coûte rien.

**Épisode découpé en images empilées** (cas des sites officiels de webtoons : une suite d'images de 690×1280 environ, chargées en
faisant défiler) : Lumiraw reconnaît les images posées bord à bord et les **recolle par lots de 4 au plus**, avec un morceau de
l'image voisine pour contexte. Une bulle à cheval sur deux images est donc lue en entier ; « Sélectionner une image » choisit le
lot entier, et la traduction couvre tout le lot (une seule barre, dans son coin). Les morceaux d'un lot sont traduits trois à la
fois, et les lots à l'écran passent avant les autres. Les répliques écrites sans bulle, à côté d'un
personnage, sont aussi traduites.

## 8. Application mobile (PWA)

Un prototype d'application web installable (`apps/mobile`) : connexion avec le même compte, choix d'une image dans la galerie ou
photo, envoi, traduction superposée, mêmes quotas que l'extension. La mention « uniquement des images que vous avez le droit de
traiter » s'affiche avant l'envoi. Limites du prototype : pas d'export PNG, pas de choix de la langue
cible dans l'application (à faire sur le compte), pas de publication sur un store.

**Ouvrir un fichier que vous possédez** : « Ouvrir un fichier (CBZ, PDF, images) », ou glissez-déposez. Ouvrez les fichiers que vous
possédez ou avez le droit de traiter. Formats : CBZ/ZIP, PDF, images (plusieurs à la fois). Le fichier est lu sur votre appareil ;
seule la page que vous traduisez est envoyée (même quota qu'une image). Limites : 300 pages et 500 Mo par fichier. Les CBR/RAR ne
sont pas pris en charge : convertissez-les en CBZ. Le lecteur offre la liste des pages, « Traduire cette page », « Traduire tout »
(arrêt possible, interrompu si le quota est épuisé) et le sens de lecture (manga, occidental, webtoon). Un sélecteur de langue de l'interface
(Automatique, Français, English) est disponible.

**Mémoire de série sur mobile** : sous les boutons de choix d'image, et dans le lecteur, le sélecteur « Série (mémoire de série) » liste
les séries de votre compte ; vous pouvez en créer une par son nom. Le numéro de chapitre est facultatif : les pages d'un même chapitre
se servent de contexte. La série et le chapitre sont mémorisés **par nom de fichier** sur l'appareil (stockage local, rien d'autre) et
partent avec chaque traduction, comme dans l'extension : glossaire et personnages sont appliqués. Le panneau « Mémoire de la série »
affiche le glossaire (dans la langue cible du compte) et les personnages en lecture seule. Si votre rôle le permet (propriétaire ou
traducteur), vous pouvez ajouter ou supprimer un terme du glossaire depuis le mobile ; les fiches personnages se modifient par l'API
(pas encore d'écran dédié). Une session expirée ou un quota épuisé s'affichent comme pour une image.

**Webtoon (défilement continu)** : avec le sens de lecture « Webtoon (vertical) », toutes les pages sont empilées dans une seule colonne
qui défile. Les pages ne sont décodées (ou, pour un PDF, rendues) que lorsqu'elles approchent de l'écran et sont libérées quand elles
s'éloignent, pour borner la mémoire. La traduction se superpose sur chaque page traduite, « Traduire tout » fonctionne dans ce mode, et
l'indicateur « Page n sur N » suit le défilement. Espace, PageBas et PageHaut font défiler d'un écran. Les modes manga et occidental
restent page par page.

## 9. Vos données

Sur la page Compte : **Exporter mes données** (JSON) et **Supprimer mon compte**. Voir la [FAQ](faq.md).
