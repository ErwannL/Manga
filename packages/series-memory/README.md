# @manga/series-memory

Mémoire de série autonome : fiches personnages, glossaire (termes verrouillables) et expressions récurrentes, rappel dans les textes d'une page, contrôle de cohérence des traductions. Partagée par le projet Manga et par Kalyos Localize (copie figée, voir plus bas).

- Version : **1.0.0** (semver ; politique ci-dessous).
- Dépendances d'exécution : `zod` et `pg` uniquement. **Aucune dépendance** à Fastify, au pipeline ni à l'application Manga (`@manga/pipeline` n'est qu'une devDependency du test `criterion.test.ts`, à ne pas copier).
- Un seul point d'entrée : `import … from '@manga/series-memory'` (champ `exports` : `"."` uniquement ; pas d'import profond). Tout ce qui n'est pas exporté par `src/index.ts` est interne.
- Node 22+, ESM, TypeScript strict.

## API publique (1.0.0)

| Export | Rôle |
|---|---|
| `SeriesSchema`, `CharacterSchema`, `GlossaryEntrySchema`, `RecurringExpressionSchema`, `GLOSSARY_CATEGORIES` + types `Series`, `Character`, `GlossaryEntry`, `RecurringExpression` (et variantes `*Input`) | modèle zod, à utiliser pour valider les entrées utilisateur |
| `SeriesMemoryStore` (interface), `InMemorySeriesMemoryStore`, `PostgresSeriesMemoryStore` | stockage ; tout est limité à un `seriesId` |
| `migrateSeriesMemory(db)`, `SERIES_MEMORY_MIGRATION_PATH` | migration SQL idempotente (`migrations/001_series_memory.sql`) |
| `SeriesMemoryService` | `recall` (entrées présentes dans les textes), `enforce` (cohérence + correction des termes verrouillés), `learn` (candidats, rien n'est enregistré) |
| `ConsistencyChecker`, `findViolations` | contrôle de cohérence seul |
| `containsTerm`, `replaceTerm`, `termRegex`, `termKey`, `parse*` | utilitaires de texte et de validation |

Le test `test/public-api.test.ts` fige la liste des exports : un ajout est une évolution mineure, un retrait ou un changement de signature est cassant.

## Utilisation

```ts
import { InMemorySeriesMemoryStore, SeriesMemoryService } from '@manga/series-memory';

const store = new InMemorySeriesMemoryStore();
await store.upsertSeries({ id: 'ma-serie', name: 'Ma série', sourceLang: 'ja' });
await store.upsertGlossaryEntry({
  seriesId: 'ma-serie',
  sourceTerm: '霊力',
  translations: { fr: 'puissance spirituelle' },
  locked: true,
  avoid: { fr: ['énergie spirituelle'] },
});

const memory = new SeriesMemoryService({ store, seriesId: 'ma-serie' });

// 1) Avant de traduire : injecter le rappel dans le prompt.
const recall = await memory.recall({ sourceLang: 'ja', targetLang: 'fr', texts: ['霊力が足りない'] });
// -> [{ source: '霊力', target: 'puissance spirituelle', note: ... }]

// 2) Après traduction : vérifier (et corriger les termes verrouillés).
const { items, warnings } = await memory.enforce({
  targetLang: 'fr',
  items: [{ id: 'b1', source: '霊力が足りない', target: "Il manque d'énergie spirituelle" }],
  // retranslate?: (ids, hints) => Promise<Array<{ id, text }>>  (optionnel, ex. rappel du LLM)
});
```

### Stores

- `InMemorySeriesMemoryStore` : tests, développement, prototypes.
- `PostgresSeriesMemoryStore(db)` : `db` est tout objet exposant `query(text, values?)` (`pg.Pool` ou `pg.Client`). Requêtes paramétrées, tables préfixées `sm_*`.

```ts
import pg from 'pg';
import { PostgresSeriesMemoryStore, migrateSeriesMemory } from '@manga/series-memory';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
await migrateSeriesMemory(pool);                 // idempotent, rejouable à chaque démarrage
const store = new PostgresSeriesMemoryStore(pool);
```

### Migration

`migrateSeriesMemory` lit `migrations/001_series_memory.sql` à côté du code : **le dossier `migrations/` doit être copié avec `src/`**. Le SQL utilise `IF NOT EXISTS` : on peut l'appeler depuis l'outil de migration du consommateur (Manga l'appelle avant ses propres `NNN_*.sql`, dont certaines clés étrangères visent `sm_series`). `SERIES_MEMORY_MIGRATION_PATH` donne le chemin du fichier pour un outil externe. Toute évolution du schéma est un nouveau fichier `00N_*.sql` additif (jamais une réécriture de `001`).

## Installation par copie figée (Kalyos Localize)

Le package n'est pas publié sur un registre. Le consommateur en prend une **copie figée** :

1. Copier `packages/series-memory/{src,migrations,package.json,tsconfig.build.json}` du repo Manga, à un commit identifié, dans `vendor/series-memory/` du projet consommateur (sans `test/` : le test `criterion` dépend du pipeline Manga ; les autres tests peuvent être copiés si l'on veut).
2. Déclarer la dépendance (workspace ou `file:`) et ajouter `zod` et `pg` aux dépendances du consommateur.
3. Créer `vendor/series-memory/VENDORED.md` :

   ```md
   # @manga/series-memory (copie figée)
   - Source : <url du repo Manga>
   - Version : 1.0.0
   - Commit : <sha complet>
   - Date de copie : AAAA-MM-JJ
   - Modifications locales : aucune
   ```

4. **Ne jamais modifier la copie.** Un besoin d'évolution se formule côté Manga (voir politique ci-dessous), puis on recopie et on met à jour `VENDORED.md`.

## Politique de versions

- Semver. `1.x` : ajouts rétrocompatibles (nouvel export, champ optionnel, migration additive) = mineure ; correctifs = patch.
- **Changement cassant** (retrait ou renommage d'un export, signature, schéma zod plus strict, migration non additive) : ne pas le faire seul. Escalade à Fable (carte Orqea « Bloqué : Fable », étiquette `inter-projets`), qui arbitre avec les deux projets ; on passe alors en `2.0.0` et chaque consommateur met à jour sa copie à son rythme.
- Toute modification du package doit garder `npm test -w @manga/series-memory` vert dans Manga ; la version est incrémentée dans `package.json` et rappelée dans `VENDORED.md` des consommateurs.
