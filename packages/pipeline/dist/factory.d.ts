import { type MessagesClient, type Pricing } from './adapters/anthropic-common.js';
import { type ModelRouting } from './models.js';
import { type PipelineOptions } from './pipeline.js';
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
export declare function createPipeline(config?: PipelineConfig): TranslationPipeline;
