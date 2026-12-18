import type { CostReport, ImageMediaType, OnCost } from '../types.js';
export declare const DEFAULT_MODEL = "claude-sonnet-5-5";
export declare const PROVIDER = "anthropic";
/** Sous-ensemble minimal du client `@anthropic-ai/sdk` utilisé ici (facilite le mock en test). */
export interface MessagesClient {
    messages: {
        create(params: MessageParams, options?: {
            signal?: AbortSignal;
        }): Promise<MessageResponse>;
    };
}
export type ContentBlockParam = {
    type: 'text';
    text: string;
} | {
    type: 'image';
    source: {
        type: 'base64';
        media_type: ImageMediaType;
        data: string;
    };
};
/** Bloc système avec point de cache (cache_control éphémère). */
export interface SystemBlock {
    type: 'text';
    text: string;
    cache_control?: {
        type: 'ephemeral';
    };
}
export interface MessageParams {
    model: string;
    max_tokens: number;
    system: string | SystemBlock[];
    /** Effort de raisonnement (Haiku 5.5 : uniquement thinking adaptatif + effort, jamais budget_tokens ni temperature). */
    output_config?: {
        effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
    };
    messages: Array<{
        role: 'user' | 'assistant';
        content: string | ContentBlockParam[];
    }>;
}
export interface MessageResponse {
    content: Array<{
        type: string;
        text?: string;
    }>;
    usage: {
        input_tokens: number;
        output_tokens: number;
    };
}
/** Tarifs en micro-euros par million de tokens (voir `pricing.ts` : table par modèle en USD + taux de conversion). */
export interface Pricing {
    inputMicroEurPerMTok: number;
    outputMicroEurPerMTok: number;
}
export declare class PipelineOutputError extends Error {
    readonly raw?: string | undefined;
    /** Code d'erreur d'API (`API_ERROR_CODES`) à renvoyer au client quand la sortie du modèle reste inexploitable. */
    readonly code?: "PIPELINE_BAD_OUTPUT" | undefined;
    constructor(message: string, raw?: string | undefined, 
    /** Code d'erreur d'API (`API_ERROR_CODES`) à renvoyer au client quand la sortie du modèle reste inexploitable. */
    code?: "PIPELINE_BAD_OUTPUT" | undefined);
}
export declare function costOf(usage: MessageResponse['usage'], model: string, pricing: Pricing): CostReport;
/** Premier objet JSON `{ ... }` équilibré du texte (guillemets et échappements respectés), ou `undefined`. */
export declare function extractFirstJsonObject(text: string): string | undefined;
/** Retire les virgules finales (`,}` / `,]`) hors des chaînes. */
export declare function removeTrailingCommas(json: string): string;
/**
 * Analyse tolérante, une seule fois : texte de la réponse, clôtures ```json retirées, premier objet JSON extrait
 * (le modèle peut ajouter du texte avant ou après), virgules finales réparées. Lève `PipelineOutputError` sinon.
 */
export declare function parseJsonResponse(response: MessageResponse): unknown;
/** Rappel ajouté à l'unique nouvel essai après une réponse non-JSON. */
export declare const STRICT_JSON_REMINDER = "RAPPEL : ta r\u00E9ponse pr\u00E9c\u00E9dente n'\u00E9tait pas du JSON valide. R\u00E9ponds UNIQUEMENT par l'objet JSON demand\u00E9 : aucune phrase, aucune cl\u00F4ture ```, aucune virgule finale. Reste bref (p\u00E9rim\u00E8tre r\u00E9duit).";
/**
 * Appelle le modèle puis lit sa réponse en JSON. Une réponse illisible déclenche AU PLUS UN nouvel appel (`strict = true` :
 * rappel « JSON seul » et périmètre réduit, à la charge de l'appelant) ; si elle reste illisible : `PipelineOutputError`
 * de code `PIPELINE_BAD_OUTPUT`, sans boucle. Le coût de CHAQUE appel est journalisé (`report`), succès ou non.
 */
export declare function requestJson(call: (strict: boolean) => Promise<MessageResponse>, report: (response: MessageResponse) => Promise<void>): Promise<unknown>;
export declare function reportCost(onCost: OnCost | undefined, response: MessageResponse, model: string, pricing: Pricing): Promise<void>;
/** Options de requête à passer à `messages.create` (annulation propagée au fournisseur). */
export declare function requestOptions(signal: AbortSignal | undefined): {
    signal?: AbortSignal;
};
/**
 * Minimum cacheable (tokens) du prompt système pour la famille Haiku 5.x : 4096 (valeur prudente ; en dessous, le
 * fournisseur ignore silencieusement `cache_control`, donc on ne l'envoie pas).
 */
export declare const HAIKU_MIN_CACHEABLE_TOKENS = 4096;
/** Estimation grossière (≈ 3 caractères par token, prudente pour le français et le CJK). */
export declare const estimateTokens: (text: string) => number;
/**
 * Prompt système en mode coût minimal : `cache_control` ephemeral SEULEMENT s'il dépasse le minimum cacheable.
 * Hors mode lean, la chaîne est renvoyée telle quelle (requête inchangée).
 */
export declare function systemFor(text: string, lean: LeanOptions | undefined): string | SystemBlock[];
/** Mode « coût minimal » (langues bêta). Absent = requêtes historiques inchangées. */
export interface LeanOptions {
    effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
    minCacheableTokens: number;
}
export interface AnthropicAdapterOptions {
    client: MessagesClient;
    model?: string;
    lean?: LeanOptions;
    pricing?: Pricing;
    onCost?: OnCost;
}
