import { fileURLToPath } from 'node:url';
import { createPipeline } from '../factory.js';
import { runSnapshot } from '../fixtures/snapshot.js';
import type { CostReport } from '../types.js';

const fixturesDir = fileURLToPath(new URL('../../fixtures', import.meta.url));
const resultsDir = fileURLToPath(new URL('../../fixtures/results', import.meta.url));

const apiKey = process.env['ANTHROPIC_API_KEY']?.trim();
const real = Boolean(apiKey);
const costs: CostReport[] = [];

const pipeline = createPipeline({
  mode: real ? 'real' : 'fake',
  anthropicApiKey: apiKey,
  onCost: (c) => void costs.push(c),
});

const label = real ? 'anthropic' : 'fake';
const targetLang = process.env['TARGET_LANG'] === 'en' ? 'en' : 'fr';
const file = await runSnapshot({ fixturesDir, resultsDir, pipeline, targetLang, label });
console.log(`Résultats (${label}) : ${file}`);
if (real) {
  const total = costs.reduce((n, c) => n + c.costMicroEur, 0);
  console.log(`Coût estimé : ${total} micro-EUR sur ${costs.length} appels`);
}
