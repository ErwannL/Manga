import Anthropic from '@anthropic-ai/sdk';
import { AnthropicTranslator } from './adapters/anthropic-translator.js';
import { AnthropicVisionAdapter } from './adapters/anthropic-vision.js';
import type { MessagesClient, Pricing } from './adapters/anthropic-common.js';
import { FakeBubbleDetector, FakeOcrEngine, FakeTranslator } from './adapters/fake.js';
import { NoopCleaner, NoopLetterer } from './adapters/noop.js';
import { StagedPipeline, type PipelineOptions } from './pipeline.js';
import type { OnCost, TranslationPipeline } from './types.js';

export interface PipelineConfig extends PipelineOptions {
  /** `auto` (défaut) : réel si une clé est fournie, sinon fake. */
  mode?: 'auto' | 'fake' | 'real';
  /** Clé Anthropic : côté serveur uniquement, jamais exposée au client. */
  anthropicApiKey?: string | undefined;
  /** Modèle (défaut `claude-sonnet-5-5`). */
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

  const shared = {
    client,
    ...(config.model ? { model: config.model } : {}),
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
