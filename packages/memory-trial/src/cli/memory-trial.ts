import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { parseModelRouting, resolvePricing, selectModel, type MessagesClient } from '@manga/pipeline';
import { estimateRun, loadTrialChapters, runMemoryTrial } from '../trial.js';
import { parseCliArgs, resolveApiKey, type CliOptions } from './args.js';

const fixturesDir = fileURLToPath(new URL('../../fixtures', import.meta.url));
const defaultOut = path.join(fixturesDir, 'results', 'memory-trial.json');

let options: CliOptions;
try {
  options = parseCliArgs(process.argv.slice(2));
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(2);
}

const routing = parseModelRouting(process.env);
const selection = selectModel(options.target, routing);
const model = options.model ?? selection.model;
const pricing = resolvePricing(model);

if (options.dryRun) {
  const chapters = await loadTrialChapters(fixturesDir);
  const e = estimateRun(
    chapters.map((c) => c.pages),
    pricing,
  );
  console.log(
    `Estimation (cible ${options.target}, palier ${selection.tier}, modèle ${model}${selection.effort ? `, effort ${selection.effort}` : ''}) : ${e.calls} appels, ~${e.inputTokens} tokens entrée / ~${e.outputTokens} sortie, ~${e.costMicroEur} micro-EUR (plafond ${options.maxCostMicroEur})`,
  );
  process.exit(0);
}

// La clé vient uniquement de l'environnement ; elle n'est jamais écrite ni journalisée.
const apiKey = resolveApiKey(process.env, options.apiKeyFromProxy);
if (apiKey === undefined) {
  console.error('Clé absente : définissez ANTHROPIC_API_KEY (repli CLAUDE_API_KEY) ou utilisez --api-key-from-proxy.');
  process.exit(2);
}

// maxRetries: 0 -> aucun réessai du SDK, donc aucun coût caché.
const client = new Anthropic({
  apiKey,
  maxRetries: 0,
  ...(options.baseUrl ? { baseURL: options.baseUrl } : {}),
}) as unknown as MessagesClient;

const resultsFile = options.out ? path.resolve(options.out) : defaultOut;
const report = await runMemoryTrial({
  fixturesDir,
  resultsFile,
  client,
  model,
  targetLang: options.target,
  modelRouting: routing,
  maxCostMicroEur: options.maxCostMicroEur,
  secrets: [apiKey],
});

const t = report.totals;
console.log(`Résultats : ${resultsFile}`);
console.log(
  `${t.pages} page(s), ${t.calls} appel(s), ${t.inputTokens} tokens entrée / ${t.outputTokens} sortie, coût ${t.costMicroEur} micro-EUR (plafond ${report.maxCostMicroEur})`,
);
for (const term of report.verdict.terms) {
  console.log(`Terme « ${term.term} » -> « ${term.expected} » : ${term.success ? 'OUI' : 'NON'} (${term.reason})`);
}
console.log(`Verdict : ${report.verdict.verdict}`);
if (report.error !== undefined) {
  console.error(`Erreur : ${report.error}`);
  process.exitCode = 1;
} else if (report.verdict.verdict !== 'oui') process.exitCode = 3;
