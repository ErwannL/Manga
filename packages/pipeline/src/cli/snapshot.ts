import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createPipeline } from '../factory.js';
import { CostMeter, runSnapshot } from '../fixtures/snapshot.js';

const fixturesDir = fileURLToPath(new URL('../../fixtures', import.meta.url));
const resultsDir = fileURLToPath(new URL('../../fixtures/results', import.meta.url));

const { values } = parseArgs({
  options: {
    pages: { type: 'string' },
    model: { type: 'string' },
    'max-cost-microeur': { type: 'string' },
    'base-url': { type: 'string' },
    'api-key-from-proxy': { type: 'boolean', default: false },
  },
});

let maxCostMicroEur: number | undefined;
if (values['max-cost-microeur'] !== undefined) {
  maxCostMicroEur = Number(values['max-cost-microeur']);
  if (!Number.isInteger(maxCostMicroEur) || maxCostMicroEur < 0) {
    console.error('--max-cost-microeur doit être un entier >= 0');
    process.exit(2);
  }
}

// La clé vient uniquement de l'environnement ; elle n'est jamais écrite ni journalisée.
// Avec --api-key-from-proxy, le proxy de l'environnement injecte la vraie clé : on passe une valeur factice.
const envKey = (process.env['ANTHROPIC_API_KEY'] || process.env['CLAUDE_API_KEY'] || '').trim();
const apiKey = envKey !== '' ? envKey : values['api-key-from-proxy'] ? 'proxy-injected' : undefined;
const real = apiKey !== undefined;
const meter = new CostMeter();

const pipeline = createPipeline({
  mode: real ? 'real' : 'fake',
  anthropicApiKey: apiKey,
  maxRetries: 0,
  ...(values['base-url'] ? { baseUrl: values['base-url'] } : {}),
  ...(values.model ? { model: values.model } : {}),
  onCost: meter.onCost,
});

const label = real ? 'anthropic' : 'fake';
const targetLang = process.env['TARGET_LANG'] === 'en' ? 'en' : 'fr';
const pages = values.pages
  ?.split(',')
  .map((n) => n.trim())
  .filter((n) => n !== '');
const report = await runSnapshot({
  fixturesDir,
  resultsDir,
  pipeline,
  targetLang,
  label,
  meter,
  ...(pages && pages.length > 0 ? { pages } : {}),
  ...(maxCostMicroEur !== undefined ? { maxCostMicroEur } : {}),
});
console.log(`Résultats (${label}) : ${report.file}`);
const t = report.totals;
console.log(
  `${t.pages} page(s), ${t.calls} appel(s), ${t.inputTokens} tokens entrée / ${t.outputTokens} sortie, coût ${t.costMicroEur} micro-EUR, similarité OCR moyenne ${t.meanSimilarity}`,
);
if (report.skipped.length > 0) console.log(`Non traitées : ${report.skipped.join(', ')}`);
if (report.error !== undefined) {
  console.error(`Erreur : ${report.error}`);
  process.exitCode = 1;
}
