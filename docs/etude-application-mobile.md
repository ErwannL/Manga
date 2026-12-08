# Étude de faisabilité : application mobile (carte 196, P2)

Destinataire : Fable. Statut : étude, aucun code modifié. Les points marqués **à vérifier** reposent sur des règles de stores ou des chiffres qui évoluent ; ils sont à confirmer avant engagement.

## 1. Besoin

Usages mobiles envisagés, du plus plausible au plus incertain :

1. **Image de la galerie** : l'utilisateur possède ou a le droit de traiter l'image (planche de son propre travail, page libre de droits, contenu qu'il a le droit de traiter), il l'envoie, reçoit les bulles traduites et la page localisée.
2. **Capture d'écran** d'une page lue sur une plateforme légale (éditeur, service officiel) : même flux que l'image de galerie, via la feuille de partage ou le sélecteur de photos.
3. **Lecture « en direct »** avec traduction superposée dans l'app de lecture d'une plateforme officielle (overlay système). Usage le plus séduisant, le plus fragile techniquement et le plus risqué côté règles de stores et de plateformes.
4. **Mode éditeur / correcteur** (nettoyage, lettrage, correction, workflow traducteur → correcteur) : peu adapté à un téléphone (édition précise de bbox, export PNG pleine résolution). Plausible en lecture seule et validation (le correcteur relit et approuve), à confirmer par des retours utilisateurs.

**Interdits inchangés** (CLAUDE.md) : aucun scan hébergé ni diffusé, aucun ciblage des sites de scans dans le code, les fiches de store ou le marketing, aucun entraînement sur les pages des utilisateurs sans accord. Contenus légaux uniquement. Toute app mobile doit rester en « traitement éphémère » : l'image transite et n'est pas conservée au-delà de ce que l'API fait déjà. Les captures de plateformes légales restent sous la responsabilité de l'utilisateur (CGU à adapter). Les fiches de store ne citent aucune plateforme ni site de scans.

## 2. Contraintes techniques réelles

**Navigateurs mobiles**
- Chrome Android et Safari iOS « standard » n'acceptent pas les extensions Chrome/MV3 : l'extension actuelle ne s'y installe pas.
- Android : Firefox pour Android supporte des extensions (**à vérifier** : ouverture aux extensions hors catalogue approuvé). Kiwi Browser a été un contournement (extensions Chrome), mais son maintien est incertain (**à vérifier**) : à ne pas prendre comme base produit.
- iOS : les Safari Web Extensions existent, mais doivent être empaquetées dans une app conteneur native distribuée via l'App Store (compte développeur payant, revue Apple). L'API WebExtensions de Safari diffère partiellement de Chrome (**à vérifier** : `activeTab`, `scripting`, `contextMenus` sans équivalent tactile, permissions d'hôte demandées site par site).

**Partage et captures**
- iOS : Share extension (« Partager vers… » depuis Photos, Fichiers, Safari). Mémoire limitée pour une extension (**à vérifier**) : suffisant pour envoyer une image à l'API (8 Mo max aujourd'hui), pas pour du lettrage lourd en local.
- Android : intent `ACTION_SEND` / `ACTION_SEND_MULTIPLE` pour les images, sans permission sensible.
- Captures d'écran : l'utilisateur les prend lui-même puis les partage. La capture automatique (MediaProjection sur Android) demande une autorisation par session et une notification persistante ; iOS n'offre pas de capture de l'écran d'une autre app hors diffusion d'écran (ReplayKit), peu adaptée. Certaines apps bloquent la capture (`FLAG_SECURE`) : l'outil ne doit jamais tenter de la contourner.

**Overlay système Android** (`SYSTEM_ALERT_WINDOW`) : affiche un panneau flottant au-dessus d'une autre app. Limites : permission spéciale accordée à la main dans les réglages, service au premier plan avec notification, restrictions croissantes selon les versions d'Android, comportement variable selon les constructeurs. Google Play encadre ces usages (déclarations de permissions, politique sur la capture et l'accessibilité) : **à vérifier** avant tout développement. Un overlay qui lit le contenu d'une autre app peut aussi contrevenir aux conditions des plateformes de lecture. À traiter comme un essai tardif et optionnel, pas comme le socle.

**Règles App Store / Google Play**
- Contenu : les stores exigent une politique claire sur le contenu utilisateur et les droits d'auteur. Une app dont l'usage évident serait le piratage serait refusée ou retirée ; d'où l'importance du positionnement légal et de fiches sobres.
- Achats : les abonnements et crédits numériques consommés dans l'app relèvent en principe de l'achat intégré (In-App Purchase, Google Play Billing), avec commission des stores (ordre de 15 à 30 % selon programme et ancienneté, **à vérifier**, de même que les taux réduits pour petits développeurs). Cela touche le modèle Stripe : le revenu net par page baisse alors que le coût IA par page est fixe.
- Anti-steering : Apple et Google limitent ou encadrent les liens et incitations à payer hors de l'app (ex. site avec Stripe). Les règles ont beaucoup bougé (décisions de justice aux États-Unis, DMA dans l'UE autorisant sous conditions paiements alternatifs et liens sortants, avec frais ou commissions résiduels). Le régime exact pour un éditeur français aujourd'hui est **à vérifier par Fable/Erwann (voire conseil juridique)** ; ne pas bâtir le modèle mobile sur une hypothèse de commission nulle.
- Exception « lecteur » (l'app ne vend rien, le compte est acheté sur le site) : réservée à certaines catégories, **à vérifier** que « traduction de pages » en relève ; probable que non.
- Sans achat dans l'app, l'app affiche seulement le quota d'un compte existant : défendable, mais l'écran « crédits épuisés » devient un point de friction et de revue.

## 3. Options comparées

Efforts en jours-agent (ordre de grandeur, tests inclus ; hors démarches de comptes développeur et revue des stores).

| | (A) PWA | (B) React Native / Expo + share extension | (C) Safari Web Extension iOS + extension Firefox Android | (D) Rien pour l'instant |
|---|---|---|---|---|
| Principe | Le site (`apps/site`) devient installable ; page « Traduire une image » (upload, Web Share Target, sélecteur photo) | App native : galerie, share extension iOS, intent Android, vue de lecture, export | Empaqueter l'extension existante : app conteneur iOS + build Firefox Android | Statu quo |
| Effort | 6 à 10 j | 25 à 40 j (hors overlay) ; +10 à 15 j pour un essai d'overlay Android | iOS 12 à 20 j ; Firefox Android 4 à 8 j (**à vérifier**, parité API) | 0 |
| Réutilisation | API (Bearer ou cookie), `@manga/shared`, `@manga/lettering` via canvas navigateur, client existant | API, `@manga/shared`, `@manga/lettering` (pur TS, sans DOM, avec surface de rendu native ou Skia) ; UI à réécrire | Quasi totale du code extension (overlay, popup, éditeur) ; adaptations manifest et tactile | n/a |
| Risque store / juridique | Aucun store, pas de commission, Stripe web inchangé | Élevé : revue Apple/Google, achats intégrés et commission, droits d'auteur | Moyen à élevé côté iOS (App Store, achats) ; faible côté Firefox (AMO) | Aucun |
| Coût IA | Inchangé : l'API reste le seul point d'appel IA, mêmes quotas | Identique, mais commission de store sur les revenus | Identique | Identique |
| Limites | Pas de share sheet iOS (Web Share Target absent de Safari, **à vérifier**) ; pas d'overlay ; édition mobile limitée | Maintenance de deux plateformes, dépendance aux règles de stores | Audience restreinte (Safari iOS avec extension activée, Firefox Android minoritaire) | Aucune réponse aux utilisateurs mobiles |

## 4. Recommandation et plan par étapes

**Recommandation : (A) PWA d'abord, mesurer, puis décider d'une app native (B) seulement si la demande est démontrée.** (C) n'est pas prioritaire : audience étroite pour un coût et des risques de store comparables à (B). L'overlay Android reste un essai ultérieur, conditionné à la vérification des règles Play et des conditions des plateformes de lecture.

Plan :
1. **Étape 1, PWA (6 à 10 j)** : page mobile « Traduire une image » sur le site (sélecteur photo/fichier, envoi à `POST /pages/translate`, affichage des bulles, export PNG via `@manga/lettering` dans le navigateur), manifeste PWA, Web Share Target sur Android, comptes et quotas existants, paiement Stripe sur le web.
2. **Étape 2, mesure (4 à 6 semaines)** : pages traduites depuis mobile, conversion, retours. Seuils à fixer par Fable.
3. **Étape 3, si seuils atteints** : preuve de concept Expo (envoi d'image via share extension / intent), sans achat intégré dans un premier temps (compte et abonnement gérés sur le site), en acceptant le risque de revue.
4. **Étape 4, optionnelle** : décision sur les achats intégrés (commission) et sur un essai d'overlay Android.

**Décisions à prendre (questions fermées pour Fable)**
1. Lancer l'étape 1 (PWA) ? (a) oui, en P1 ; (b) oui, après le paiement Stripe ; (c) non, attendre. **Recommandation : (b)** si Stripe n'est pas encore mergé, sinon (a).
2. Critère pour passer à l'app native ? (a) part des pages traduites depuis mobile (seuil à chiffrer) ; (b) demandes explicites d'utilisateurs ; (c) jamais pour l'instant. **Recommandation : (a)**.
3. Si app native : (a) avec achats intégrés et commission ; (b) sans vente dans l'app (compte payé sur le web) ; (c) trancher plus tard. **Recommandation : (c)**, après vérification par Erwann du régime anti-steering / DMA.
4. Overlay Android : (a) exclu ; (b) essai tardif après vérification des règles. **Recommandation : (a)** pour l'instant.

## 5. Ce que l'architecture permet déjà, et ce qui manque

**Déjà en place**
- API unique : `POST /auth/token` donne un jeton Bearer et toutes les routes protégées acceptent cookie ou `Authorization: Bearer` ; un client mobile ou PWA n'a rien à ajouter côté authentification.
- `POST /pages/translate` accepte une image base64 (png/jpeg/webp, 8 Mo) : adapté à un upload depuis la galerie ; quotas, crédits, remboursement en cas d'échec et journal des coûts IA sont déjà gérés côté serveur.
- CORS : `SITE_ORIGINS` et `EXTENSION_ORIGINS` configurables ; une PWA servie par le site entre dans le premier cas. Un client natif n'a pas besoin de CORS.
- `@manga/lettering` : cœur pur, sans DOM, réutilisable en navigateur, en React Native (avec une surface de rendu adaptée) ou en Node. `@manga/shared` et `@manga/series-memory` sont indépendants du navigateur.

**Manquant**
- Interface mobile : aucune page « envoi d'une image » dans le site, ni manifeste PWA ni service worker.
- Cookie de session `sameSite=strict` : une PWA doit partager le domaine enregistrable de l'API, sinon utiliser le jeton Bearer.
- Stockage sûr du jeton sur mobile (Keychain / Keystore en natif) et révocation de jeton depuis le compte (**à vérifier** si déjà exposée).
- Redimensionnement et compression côté client pour tenir sous 8 Mo et ménager la bande passante.
- Adaptation tactile de l'éditeur (bbox au doigt), actuellement champs numériques.
- Pour le natif : CGU/CGV et confidentialité adaptées aux stores, suppression de compte accessible dans l'app (exigence des stores, **à vérifier**) et achats intégrés si retenus (le paiement Stripe ne couvre pas ce cas).
