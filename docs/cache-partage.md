# Cache de traductions partagé côté serveur

Carte 237. Ce document décrit une capacité **préparée mais inactive**.

## Décision d'Erwann (9 décembre 2026)

Aujourd'hui, on ne stocke **rien** côté serveur : le cache des traductions vit uniquement dans le navigateur de
l'utilisateur (extension, déjà livré). Mais l'architecture doit permettre, le jour d'un partenariat avec un éditeur
qui détient les droits, de stocker et de réutiliser les traductions côté serveur, dans le respect du droit d'auteur.

## Pourquoi rien n'est stocké aujourd'hui

- Une traduction de page est une oeuvre dérivée d'un contenu protégé. Sans accord de l'ayant droit, la conserver sur
  nos serveurs et la resservir à d'autres utilisateurs reviendrait à diffuser du contenu sous droits, ce que le projet
  s'interdit (voir CLAUDE.md : « héberger ou diffuser des pages »).
- Le cache navigateur reste sous le contrôle de l'utilisateur, sur son propre appareil.
- Minimisation des données (RGPD) : ce que l'on ne stocke pas ne peut ni fuiter ni être demandé.

## Architecture en place

Code dans `apps/api/src/services/shared-cache.ts`, branché dans `apps/api/src/routes/pages.ts`.

- `SharedTranslationStore` : `get` / `put` par clé `{ imageHash (SHA-256), targetLang, memoryVersion, workId }`.
  On ne garde que l'empreinte de l'image, jamais l'image. `memoryVersion` est l'empreinte de la mémoire de série
  (personnages, glossaire, expressions) : une modification de la mémoire invalide les traductions partagées.
- `NoopSharedTranslationStore` : implémentation par défaut, ne stocke ni ne retourne rien.
- `SharedCachePolicy.isSharingAllowed(work)` : le store n'est consulté (lecture **et** écriture) que si
  1. `SHARED_CACHE_ENABLED=true` (défaut `false`), **et**
  2. l'identifiant d'oeuvre (le `seriesId` de la requête) est couvert par un accord de droits enregistré, de périmètre
     `translation_cache`, non révoqué, dont la période inclut la date courante, et dont les langues contiennent la
     langue cible demandée.
  Sans `seriesId`, jamais de partage. Par défaut, aucune oeuvre n'est autorisée (`NoRightsAgreementProvider`).
- Table `rights_agreements` (migration `006_rights_agreements.sql`, avec `partners`) : partenaire, oeuvre, périmètre,
  début/fin, langues, révocation. La migration ne crée **aucune donnée**.
- Un échec du cache n'empêche jamais la traduction (journalisé, la requête continue sans cache).
- Sur un succès du cache, le quota de la page reste consommé (la page est servie) mais aucun appel IA n'est fait.

## Ce qui reste à faire le jour d'un partenariat

Volontairement non implémenté (TODO dans le code) :

1. Un `SharedTranslationStore` Postgres (traductions chiffrées au repos, purge à l'expiration/révocation de l'accord).
2. Un `RightsAgreementProvider` Postgres qui lit `rights_agreements`.

Les deux se branchent via `buildApp({ sharedTranslationStore, rightsAgreements })`, et restent inactifs tant que le
drapeau est à `false`.

## Procédure d'activation

1. **Contrat** : accord écrit avec l'éditeur précisant les oeuvres, les langues, la durée, le stockage côté serveur
   et la réutilisation entre utilisateurs. Validation juridique (carte « Bloqué : humain » pour Erwann).
2. **Enregistrement de l'accord** : insérer le partenaire dans `partners`, puis l'accord dans `rights_agreements`
   (`work_id` = identifiant de la série concernée, `scope = 'translation_cache'`, dates, `languages`). La révocation
   se fait en renseignant `revoked_at` ; elle coupe immédiatement le partage pour l'oeuvre.
3. **Implémentations réelles** : écrire et tester les deux fournisseurs Postgres ci-dessus.
4. **Drapeau** : passer `SHARED_CACHE_ENABLED=true` dans les secrets du déploiement (jamais dans le code).
5. **Fin d'accord** : purger les traductions stockées pour l'oeuvre.

## Mentions à ajouter à ce moment-là

À ajouter à la politique de confidentialité et aux CGU **avant** l'activation :

- Pour certaines oeuvres couvertes par un accord avec leur éditeur, les traductions produites peuvent être conservées
  sur nos serveurs et réutilisées pour d'autres utilisateurs ; nous ne conservons que l'empreinte de l'image et le texte
  traduit, jamais l'image elle-même.
- Finalité, base légale, durée de conservation (limitée à celle de l'accord), et droit d'opposition/suppression.
- Les oeuvres hors accord ne sont jamais stockées côté serveur.
