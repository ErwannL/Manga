# CLAUDE.md — Chantier 48h · Projet Manga

> Extrait du cahier des charges « Chantier 48h » (8–10 décembre 2026).
> Lis ce fichier en entier avant toute action.

## Organisation des agents

Fable dirige, Opus découpe, Sonnet façonne, Haiku vérifie, et la CI tranche.

| Rôle | Modèle | Où il tourne | Responsabilités | Interdits |
|---|---|---|---|---|
| Orchestrateur | Fable | Tâche planifiée toutes les heures | Lire le tableau Orqea, prioriser, répondre aux questions, arbitrer les sujets inter-projets, créer ou reporter des cartes | Écrire du code |
| Chef de projet | Opus (×4) | 1 session Claude Code web par repo | Découper son projet en lots, lancer les sous-agents, relire, valider, merger, rapporter dans Orqea | Toucher aux repos des autres projets |
| Développeur | Sonnet (sous-agent) | Dans la session Opus | Coder un lot et ses tests sur une branche dédiée | Merger, changer l'architecture sans accord |
| Vérificateur | Haiku (sous-agent) | Dans la session Opus | Lancer tests, lint, build, contrôler la checklist du lot, rendre un rapport court | Corriger le code lui-même |
| Juge final | CI (GitHub Actions) | Sur chaque PR | Tests, lint, build obligatoirement verts avant merge | Aucun contournement |

**Cycle d'un lot :**

1. Opus prend une carte Orqea et la découpe en lots de moins de 2 h chacun.
2. Sonnet code le lot sur `feat/<carte>` avec ses tests.
3. Haiku vérifie et rend « OK » ou la liste des écarts.
4. En cas d'écart, retour à Sonnet, avec 3 allers-retours au maximum, puis escalade à Opus.
5. Opus relit le diff, merge si la CI est verte, puis met la carte à jour.

**Escalade :** si un choix touche un autre projet, l'argent, la sécurité ou le juridique, Opus passe la carte en « Bloqué : Fable ». Si Fable ne peut pas trancher, il la passe en « Bloqué : humain ».

## Protocole Orqea

Le tableau « Chantier 48h » est la seule source de vérité. Tout statut, toute question et toute décision y est écrit.

**Colonnes :** À faire → En cours → En vérification → Fait, plus deux colonnes de blocage : « Bloqué : Fable » et « Bloqué : humain ».

**Étiquettes :** `filon`, `interlude`, `manga`, `kalyos`, `inter-projets`, et une priorité P0 / P1 / P2.

**Règles :**

- Seul Fable crée les cartes de premier niveau. Chaque Opus peut créer des sous-cartes dans son propre projet.
- Un Opus ne déplace que les cartes de son étiquette.
- Après chaque lot mergé, Opus commente la carte avec ce format :

```
**Lot :** <nom>  |  **PR :** <lien>  |  **CI :** verte
**Fait :** <1-3 lignes>
**Reste :** <1-2 lignes>
**Question pour Fable :** <ou « aucune »>
```

- Fable répond en commentaire, en commençant par `DÉCISION :` ou `PRIORITÉ :`. Avant chaque nouveau lot, Opus relit les commentaires de ses cartes.
- Une carte en « Bloqué : humain » porte une question fermée, avec 2 ou 3 options et une recommandation, pour qu'Erwann réponde en une ligne depuis son téléphone.
- Toutes les 6 h, Fable publie sur une carte `Point d'étape` un résumé : avancement par projet en %, risques, réaffectations.

**Plan B (si le connecteur Orqea manque dans Claude Code web) :** chaque repo tient un `STATUS.md` au même format. Fable le lit sur GitHub et répond dans `DECISIONS.md`.

## Règles communes

**Qualité**

- TypeScript strict partout où c'est possible. Pas de `any` sans commentaire justificatif.
- Chaque lot livre ses tests : unitaires pour la logique, e2e (Playwright) pour les parcours clés.
- La CI GitHub Actions est obligatoire : lint, tests, build. On ne merge jamais avec une CI rouge.
- Commits conventionnels (`feat:`, `fix:`, `test:`, `docs:`). Une PR par lot.
- Un README à jour à chaque fin de jalon : installation, variables d'environnement, déploiement.

**Sécurité**

- Aucun secret dans le code. Uniquement des `.env.example` et les secrets du déploiement.
- Toutes les entrées sont validées côté serveur (zod ou équivalent), les requêtes sont paramétrées et les routes sensibles ont un rate limiting.
- Mots de passe hachés (argon2 ou bcrypt), sessions sécurisées, contrôle d'accès vérifié côté serveur.
- Les clés d'API IA restent côté serveur, avec un quota par utilisateur.

**RGPD**

- Données personnelles minimales, consentement explicite, export et suppression du compte disponibles.
- Les CV et documents importés sont chiffrés au repos. On ne s'en sert jamais pour entraîner un modèle sans accord explicite.
- Mentions légales, politique de confidentialité et CGU/CGV sur chaque produit public.

**Compatibilité**

- Cibles : les navigateurs des 5 dernières années (Chrome, Edge, Firefox, Safari), avec un mode dégradé au-delà.
- Toute 3D ou animation lourde détecte les capacités (WebGL, FPS, `prefers-reduced-motion`) et bascule en version légère.
- Responsive mobile obligatoire. Accessibilité : contrastes AA, navigation clavier.

**Exécution**

- Tout tourne dans le cloud (sessions Claude Code web, CI, hébergeurs). Rien ne dépend du PC d'Erwann.
- Le déploiement suit ce qu'utilise déjà chaque repo. À défaut, Fable choisit et l'inscrit dans Orqea.

## Projet : Manga

L'outil est une extension Chrome/Brave d'aide à la traduction et à la localisation de mangas, vendue par abonnement, avec un site vitrine. Il ne publie ni n'héberge jamais aucun scan.

**Positionnement :** cibler les contenus légaux (plateformes officielles, éditeurs, auteurs indépendants, pages que l'utilisateur possède ou a le droit de traiter). Le différenciateur face à Mantra, INKR et Yomi : une **mémoire de série** qui garde les personnages, leur façon de parler et un glossaire constant sur des centaines de chapitres.

**Architecture**

- Pipeline isolé derrière une interface `TranslationPipeline` : détection des bulles → OCR → traduction avec contexte → nettoyage → lettrage. Le code de l'extension de Ti Pierre s'y branchera après l'audit, sans réécrire le reste.
- Le backend détient les clés IA, les quotas et la facturation. L'extension ne contient aucun secret.
- La compatibilité Manifest V3 couvre Chrome, Brave, Edge et Opera.

**Backlog**

| Prio | Lot | Critère de fin |
|---|---|---|
| P0 | Backend : comptes, auth, plans, quotas de pages, journal des coûts IA | Quota bloquant testé |
| P0 | Extension MV3 : sélection d'une page ou d'une image, envoi au pipeline, affichage superposé de la traduction | Fonctionne sur une page de test fournie par le projet |
| P0 | Pipeline v1 : détection des bulles, OCR (japonais, coréen, chinois, anglais), traduction FR/EN avec le contexte du chapitre | Jeu de pages de test libres de droits, résultats sauvegardés |
| P0 | Mémoire de série : fiches personnages, glossaire, expressions récurrentes, réutilisés à chaque traduction | Un terme du glossaire reste constant sur 3 chapitres de test |
| P0 | Site vitrine : présentation, tarifs, téléchargement de l'extension, compte, mentions légales, CGU/CGV | Déployé, aucun contenu sous droits hébergé |
| P0 | Paiement Stripe : abonnements mensuel et annuel, plus achat de packs de crédits | Parcours testé en mode test Stripe |
| P1 | Mode éditeur : nettoyage du texte d'origine et lettrage de la traduction dans les bulles, correction manuelle | Export PNG de la page localisée |
| P1 | Workflow traducteur → correcteur, historique des modifications | Deux rôles distincts testés |
| P2 | API pour éditeurs et studios | Documentée, avec clé par client |
| P2 | Application mobile | Étude de faisabilité rendue à Fable |

**Modèle économique :** abonnement mensuel ou annuel, plus des packs de crédits. **Pas d'achat à vie qui inclut des traductions illimitées**, puisque chaque page traduite coûte de l'IA. Une éventuelle licence à vie ne couvre que l'outil, et les crédits restent à acheter.

**Interdits :** héberger ou diffuser des pages, cibler les sites de scans dans le code ou dans le marketing, entraîner un modèle sur les pages des utilisateurs sans accord explicite.

**À fournir par Erwann :** le cahier des charges en cours de rédaction, et le code de l'extension de Ti Pierre dès qu'il est disponible.
