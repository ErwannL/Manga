# Mode éco (sur l'appareil)

Carte 300. Réglage optionnel de l'extension (popup, Réglages), **désactivé par défaut**.

## Principe

- Le serveur garde la **détection des bulles** et l'**OCR** (pipeline inchangé). La requête `POST /pages/translate` porte
  `translate: false` (booléen validé par zod, défaut `true`) : le serveur renvoie les bulles et le texte source
  (`status: "untranslated"`, `translated: false`, `sourceLang` lu par l'OCR) **sans appeler l'étape de traduction**.
- L'extension traduit alors le texte **sur l'appareil** avec l'API `Translator` intégrée au navigateur, si elle existe.
- Détection de fonctionnalité : `'Translator' in self`, puis `Translator.availability()` pour chaque paire (langues lues par
  l'OCR ja/ko/zh/en vers la langue cible). Si l'API manque ou si une paire est indisponible, l'extension **retombe sur le mode
  normal** (traduction par le serveur) et l'indique dans l'overlay (note i18n FR/EN).
- Le résultat serveur (texte source) est mis en cache local sous une clé distincte du mode normal ; revoir la page ne consomme
  pas de quota, la traduction locale est refaite instantanément.

## DÉCISION PROVISOIRE : coût et quota (à confirmer par Fable)

Constantes dans `packages/shared/src/schemas.ts` :

- `ECO_PAGE_COST_FACTOR = 0` : facteur appliqué au coût IA de **l'étape de traduction**. Aucun appel fournisseur n'est fait ; le
  journal des coûts enregistre une ligne `provider: on-device`, `model: translator-api`, coût `0` (traçabilité).
- `ECO_QUOTA_PAGES = 1` : une page éco décompte **1 page** de quota (ou 1 crédit). La détection et l'OCR (modèle vision) restent à
  la charge du serveur et sont la part principale du coût ; le quota étant un entier de pages, il n'y a pas de fraction.
  Le quota reste bloquant (402 `QUOTA_EXCEEDED`) et la page est remboursée si le pipeline échoue.

Pas de cache partagé serveur en mode éco.

## Compromis de qualité

- Le modèle local est plus petit que celui du serveur ; pas de contexte du chapitre, pas de fiche des personnages, pas de
  consigne de ton ou de registre.
- **Glossaire de la série** : la mémoire de série n'est pas perdue. Après lecture du glossaire (`GET /series/:id/glossary`,
  lecture seule, sans quota), chaque terme présent dans le texte source est remplacé par un jeton avant la traduction locale,
  puis par le rendu imposé après. Si le traducteur local supprime le jeton, les rendus proscrits (`avoid`) sont remplacés.
  C'est un « au mieux » : les expressions récurrentes et les personnages ne sont pas appliqués, et il n'y a pas de
  vérification de cohérence comme côté serveur.
- Le mode normal reste la référence de qualité.

## Confidentialité

La traduction locale se fait dans le navigateur ; aucun texte traduit n'est envoyé au serveur. L'image est toujours envoyée au
serveur pour la détection et l'OCR, comme en mode normal.
