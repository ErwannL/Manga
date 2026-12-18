import Anthropic from '@anthropic-ai/sdk';
import { AnthropicTranslator } from './adapters/anthropic-translator.js';
import { AnthropicVisionAdapter } from './adapters/anthropic-vision.js';
import { HAIKU_MIN_CACHEABLE_TOKENS } from './adapters/anthropic-common.js';
import { DEFAULT_MODEL_ROUTING, selectModel } from './models.js';
import { FakeBubbleDetector, FakeOcrEngine, FakeTranslator } from './adapters/fake.js';
import { NoopCleaner, NoopLetterer } from './adapters/noop.js';
import { StagedPipeline } from './pipeline.js';
export function createPipeline(config = {}) {
    const mode = config.mode ?? 'auto';
    const key = config.anthropicApiKey?.trim();
    const useReal = mode === 'real' || (mode === 'auto' && (Boolean(key) || config.client !== undefined));
    const options = {
        ...(config.defaultSourceLang ? { defaultSourceLang: config.defaultSourceLang } : {}),
        ...(config.readingDirections ? { readingDirections: config.readingDirections } : {}),
        ...(config.series ? { series: config.series } : {}),
    };
    if (!useReal) {
        return new StagedPipeline({
            detector: new FakeBubbleDetector(),
            ocr: new FakeOcrEngine(),
            translator: new FakeTranslator(),
            cleaner: new NoopCleaner(),
            letterer: new NoopLetterer(),
        }, options);
    }
    // Le SDK est structurellement compatible avec MessagesClient (sous-ensemble de messages.create).
    const client = config.client ?? (key ? new Anthropic({
        apiKey: key,
        ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
        ...(config.maxRetries !== undefined ? { maxRetries: config.maxRetries } : {}),
    }) : undefined);
    if (client === undefined)
        throw new Error('Mode réel demandé sans ANTHROPIC_API_KEY');
    const selection = selectModel(config.targetLang, config.modelRouting ?? DEFAULT_MODEL_ROUTING);
    const model = config.model ?? selection.model;
    const shared = {
        client,
        model,
        ...(selection.effort ? { lean: { effort: selection.effort, minCacheableTokens: HAIKU_MIN_CACHEABLE_TOKENS } } : {}),
        ...(config.pricing ? { pricing: config.pricing } : {}),
        ...(config.onCost ? { onCost: config.onCost } : {}),
    };
    const vision = new AnthropicVisionAdapter(shared);
    return new StagedPipeline({
        detector: vision,
        ocr: vision,
        translator: new AnthropicTranslator(shared),
        cleaner: new NoopCleaner(),
        letterer: new NoopLetterer(),
    }, options);
}
//# sourceMappingURL=factory.js.map