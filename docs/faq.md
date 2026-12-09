# FAQ

English version: [faq.en.md](faq.en.md)

## Quotas et coûts

**Combien de pages puis-je traduire ?**
Le plan gratuit donne 10 pages par mois, les plans mensuel et annuel 300 pages par mois. Des packs de crédits (50, 200 ou
1 000 pages) s'ajoutent au quota, sans expiration par période. Votre quota restant s'affiche dans la popup de l'extension, sur la
page Compte et dans l'application mobile.

**Combien ça coûte ?**
Les prix ne sont pas fixés : le site affiche « Prix à venir » et le paiement n'est pas encore ouvert. Nous préférons le dire
plutôt qu'annoncer un chiffre qui changera.

**Pourquoi n'y a-t-il pas d'achat à vie avec traductions illimitées ?**
Chaque page traduite fait appel à une IA et a un coût réel. Nous ne proposons donc aucune formule « à vie » incluant des
traductions illimitées.

**À quoi correspond le coût d'une page ?**
Ordre de grandeur mesuré sur nos essais (pages synthétiques, voir [costs.md](costs.md)) : environ 0,006 € par page avec le modèle
recommandé, environ 10 fois moins avec un modèle plus léger, dont la cohérence de voix est un peu moins bonne. Ce sont des
mesures de coût interne, pas des tarifs.

**Une bande de webtoon consomme-t-elle plus ?**
Oui : elle est découpée en tranches et chaque tranche compte pour une page (décompte provisoire). Une bande de 6 tranches coûte
6 pages, 12 tranches au maximum. Une tranche en échec est remboursée, une tranche en cache ne coûte rien. L'interface annonce le
décompte avant l'envoi dans l'application mobile.

**Que se passe-t-il quand le quota est épuisé ?**
Les traductions sont refusées (le blocage est testé côté serveur). Les bulles déjà traduites restent affichées et rien de plus
n'est décompté.

## Vie privée et RGPD

**Quelles données sont collectées ?**
Adresse e-mail, mot de passe (conservé uniquement haché), version des CGU acceptées, plan, quota consommé et journal des coûts
de traitement. Détail dans la politique de confidentialité du site (en français). Elle est marquée « À valider juridiquement » et
certains points, comme la durée de conservation des pages envoyées, restent à confirmer.

**Mes pages servent-elles à entraîner un modèle ?**
Non : jamais sans votre accord explicite.

**Que garde mon navigateur ?**
Un cache local des résultats (textes des bulles et positions, empreinte de l'image, jamais l'image) et vos corrections de
l'éditeur. Rien n'en est envoyé à nos serveurs par ce cache. « Vider le cache » (Paramètres) et la déconnexion les effacent.

**Puis-je récupérer ou supprimer mes données ?**
Oui, sur la page Compte : « Exporter mes données » (fichier JSON) et « Supprimer mon compte » (confirmation par mot de passe).
Dans les séries partagées avec d'autres, vos événements d'historique restent mais votre nom est anonymisé. Votre fiche client de
paiement, quand le paiement existera, est conservée au titre des obligations légales (voir la politique de confidentialité).

**L'extension contient-elle mes identifiants ou des clés IA ?**
Les clés IA, les quotas et la facturation restent côté serveur ; l'extension ne contient aucun secret. Le jeton de connexion est
gardé dans la session du navigateur et disparaît à sa fermeture.

## Formats et langues

**Quels formats sont pris en charge ?**
Manga japonais (noir et blanc, texte horizontal ou vertical), manhwa et webtoon coréens (bandes verticales, découpées en
tranches), manhua chinois, comics occidentaux. Détails dans [formats.md](formats.md).

**Quelles langues ?**
Lecture (OCR) : japonais, coréen, chinois, anglais. Traduction : 76 langues cibles. Le français et l'anglais sont de qualité
optimale ; les autres sont en **bêta** (un avertissement s'affiche). Le lettrage reste horizontal, y compris pour les cibles
japonais et chinois : le lettrage vertical n'est pas fait.

**Dans quel sens se lisent les bulles ?**
Réglage « Sens de lecture » : Auto, Manga ←, Webtoon ↓, Comics →. Voir le [guide](guide-demarrage.md).

**L'interface est-elle disponible en anglais ?**
L'extension (popup, éditeur, messages) et l'application mobile, oui : réglage « Langue de l'interface » (Automatique, Français,
English). Le site et les textes juridiques sont en français pour l'instant.

**La qualité est-elle garantie ?**
Non. Nos essais portent sur des pages de test libres de droits, nettes ; ils ne représentent pas de vraies planches (trames
denses, onomatopées, écriture manuscrite). La qualité des traductions n'a pas été évaluée de façon systématique.

## Pourquoi nous n'hébergeons jamais de pages

**Lumiraw héberge-t-il ou diffuse-t-il des mangas ?**
Jamais. Le service traite l'image que vous lui envoyez, pour vous, et affiche le résultat dans votre navigateur. Il ne publie, ne
stocke pour le public ni ne diffuse aucune page, image ou scan.

**Pourquoi ?**
Parce que Lumiraw est un outil, pas une bibliothèque. Il vise les contenus légaux : plateformes officielles, éditeurs, auteurs
indépendants, vos propres pages ou celles que vous avez le droit de traiter. Vous êtes responsable de disposer des droits
nécessaires (voir les CGU). Le code, les permissions de l'extension et le marketing ne ciblent aucun site de scans.

## Dépannage

**« Bientôt disponible » sur les boutons de téléchargement.**
L'extension n'est pas encore publiée sur les boutiques ; installez-la par le zip (voir le [guide](guide-demarrage.md)).

**Le paiement est désactivé.**
Normal : il n'est pas encore ouvert.
