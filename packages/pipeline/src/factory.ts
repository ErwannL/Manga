import Anthropic from '@anthropic-ai/sdk';
import { AnthropicTranslator } from './adapters/anthropic-translator.js';
import { AnthropicVisionAdapter } from './adapters/anthropic-vision.js';
import { HAIKU_MIN_CACHEABLE_TOKENS, type MessagesClient, type Pricing } from './adapters/anthropic-common.js';
import { DEFAULT_MODEL_ROUTING, selectModel, type ModelRouting } from './models.js';
import { FakeBubbleDetector, FakeOcrEngine, FakeTranslator } from './adapters/fake.js';
import { NoopCleaner, NoopLetterer } from './adapters/noop.js';
import { StagedPipeline, type PipelineOptions } from './pipeline.js';
import type { OnCost, TranslationPipeline } from './types.js';

export interface PipelineConfig extends PipelineOptions {
  /** `auto` (défaut) : réel si une clé est fournie, sinon fake. */
  mode?: 'auto' | 'fake' | 'real';
  /** Clé Anthropic : côté serveur uniquement, jamais exposée au client. */
  anthropicApiKey?: string | undefined;
  /** Langue cible de la page : détermine le modèle (et le mode coût minimal) via `modelRouting`. Absente = palier recommandé. */
  targetLang?: string;
  /** Routage par palier de langue (voir `parseModelRouting`). Défaut : Sonnet (recommandées) / Haiku (bêta). */
  modelRouting?: ModelRouting;
  /** Force un modèle pour tous les paliers (CLI `--model`, tests) ; ne désactive pas le mode coût minimal du palier bêta. */
  model?: string;
  /** URL de base de l'API (surcharge `ANTHROPIC_BASE_URL`, ex. https://api.anthropic.com). */
  baseUrl?: string;
  /** Nombre de relances du SDK (défaut du SDK si absent ; 0 = aucune relance, donc aucun coût caché). */
  maxRetries?: number;
  pricing?: Pricing;
  /** Appelé après chaque appel fournisseur ; à brancher sur `AiCostService.record` (+ userId). */
  onCost?: OnCost;
  /** Client injectable (tests). */
  client?: MessagesClient;
}

export function createPipeline(config: PipelineConfig = {}): TranslationPipeline {
  const mode = config.mode ?? 'auto';
  const key = config.anthropicApiKey?.trim();
  const useReal = mode === 'real' || (mode === 'auto' && (Boolean(key) || config.client !== undefined));

  const options: PipelineOptions = {
    ...(config.defaultSourceLang ? { defaultSourceLang: config.defaultSourceLang } : {}),
    ...(config.readingDirections ? { readingDirections: config.readingDirections } : {}),
    ...(config.series ? { series: config.series } : {}),
  };

  if (!useReal) {
    return new StagedPipeline(
      {
        detector: new FakeBubbleDetector(),
        ocr: new FakeOcrEngine(),
        translator: new FakeTranslator(),
        cleaner: new NoopCleaner(),
        letterer: new NoopLetterer(),
      },
      options,
    );
  }

  // Le SDK est structurellement compatible avec MessagesClient (sous-ensemble de messages.create).
  const client: MessagesClient | undefined =
    config.client ?? (key ? (new Anthropic({
          apiKey: key,
          ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
          ...(config.maxRetries !== undefined ? { maxRetries: config.maxRetries } : {}),
        }) as unknown as MessagesClient) : undefined);
  if (client === undefined) throw new Error('Mode réel demandé sans ANTHROPIC_API_KEY');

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
  return new StagedPipeline(
    {
      detector: vision,
      ocr: vision,
      translator: new AnthropicTranslator(shared),
      cleaner: new NoopCleaner(),
      letterer: new NoopLetterer(),
    },
    options,
  );
}
