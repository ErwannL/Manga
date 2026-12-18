import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { isTargetLanguage } from '../langs.js';
import { createPipeline } from '../factory.js';
import { parseModelRouting, selectModel } from '../models.js';
import { resolvePricing } from '../adapters/pricing.js';
import { loadFixtures } from '../fixtures/snapshot.js';
import { CostMeter, runSnapshot } from '../fixtures/snapshot.js';
const fixturesDir = fileURLToPath(new URL('../../fixtures', import.meta.url));
const resultsDir = fileURLToPath(new URL('../../fixtures/results', import.meta.url));
const { values } = parseArgs({
    options: {
        pages: { type: 'string' },
        model: { type: 'string' },
        target: { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
        'max-cost-microeur': { type: 'string' },
        'base-url': { type: 'string' },
        'api-key-from-proxy': { type: 'boolean', default: false },
    },
});
let maxCostMicroEur;
if (values['max-cost-microeur'] !== undefined) {
    maxCostMicroEur = Number(values['max-cost-microeur']);
    if (!Number.isInteger(maxCostMicroEur) || maxCostMicroEur < 0) {
        console.error('--max-cost-microeur doit être un entier >= 0');
        process.exit(2);
    }
}
// Langue cible : `--target` > TARGET_LANG > fr. Le palier de la langue choisit le modèle (fr/en : recommandé, autres : bêta).
const targetArg = values.target ?? process.env['TARGET_LANG'] ?? 'fr';
if (!isTargetLanguage(targetArg)) {
    console.error(`--target : langue cible non supportée « ${targetArg} »`);
    process.exit(2);
}
const targetLang = targetArg;
const routing = parseModelRouting(process.env);
const selection = selectModel(targetLang, routing);
const model = values.model ?? selection.model;
if (values['dry-run']) {
    // Estimation heuristique, sans réseau ni clé : par page, 1 appel vision + 1 appel de traduction.
    const names = values.pages?.split(',').map((n) => n.trim()).filter((n) => n !== '');
    const fixtures = await loadFixtures(fixturesDir, names && names.length > 0 ? names : undefined);
    const pricing = resolvePricing(model);
    let input = 0;
    let output = 0;
    for (const { truth, page } of fixtures) {
        const n = truth.bubbles.length;
        input += Math.min(1600, Math.ceil((page.width * page.height) / 750)) + 450 + (600 + n * 40 + 300);
        output += n * 40 + 60 + n * 30 + 40;
    }
    const micro = Math.ceil((input * pricing.inputMicroEurPerMTok + output * pricing.outputMicroEurPerMTok) / 1_000_000);
    console.log(`Estimation : cible ${targetLang} (palier ${selection.tier}), modèle ${model}${selection.effort ? `, effort ${selection.effort}` : ''}, ` +
        `${fixtures.length} page(s), ${fixtures.length * 2} appel(s), ~${input} tokens entrée / ~${output} sortie, ~${micro} micro-EUR` +
        (maxCostMicroEur !== undefined ? ` (plafond ${maxCostMicroEur})` : ''));
    process.exit(0);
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
    targetLang,
    modelRouting: routing,
    ...(values.model ? { model: values.model } : {}),
    onCost: meter.onCost,
});
const label = real ? 'anthropic' : 'fake';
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
console.log(`${t.pages} page(s), ${t.calls} appel(s), ${t.inputTokens} tokens entrée / ${t.outputTokens} sortie, coût ${t.costMicroEur} micro-EUR, similarité OCR moyenne ${t.meanSimilarity}`);
if (report.skipped.length > 0)
    console.log(`Non traitées : ${report.skipped.join(', ')}`);
if (report.error !== undefined) {
    console.error(`Erreur : ${report.error}`);
    process.exitCode = 1;
}
//# sourceMappingURL=snapshot.js.map