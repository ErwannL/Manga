import type { Effort } from '../models.js';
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
    /** Effort de raisonnement (modèles 5.5 : uniquement thinking adaptatif + effort, jamais budget_tokens ni temperature). */
    output_config?: {
        effort: Effort;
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
    /** `end_turn` : réponse complète ; `max_tokens` : coupée en route ; `refusal` : le modèle a décliné. */
    stop_reason?: string | null;
    /** `input_tokens` ne compte ni ce qui est écrit dans le cache, ni ce qui en est relu. */
    usage: {
        input_tokens: number;
        output_tokens: number;
        cache_creation_input_tokens?: number | null;
        cache_read_input_tokens?: number | null;
    };
}
/** Tarifs en micro-euros par million de tokens (voir `pricing.ts` : table par modèle en USD + taux de conversion). */
export interface Pricing {
    inputMicroEurPerMTok: number;
    outputMicroEurPerMTok: number;
    /** Lecture du cache de prompt ; absent : 10 % du prix d'entrée (règle générale du fournisseur). */
    cacheReadMicroEurPerMTok?: number;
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
/** Premier objet JSON `{ ... }` équilibré du texte à partir de `from` (guillemets et échappements respectés), ou `undefined`. */
export declare function extractFirstJsonObject(text: string, from?: number): string | undefined;
/** Retire les virgules finales (`,}` / `,]`) hors des chaînes. */
export declare function removeTrailingCommas(json: string): string;
/**
 * Réponse coupée en route : éléments ENTIERS déjà écrits dans la liste `key` (l'élément coupé est laissé de côté).
 * `undefined` si la liste n'a pas commencé ou ne contient aucun élément entier.
 */
export declare function salvageList(text: string, key: string): unknown[] | undefined;
/**
 * Analyse tolérante, une seule fois : texte de la réponse, clôtures ```json retirées, premier objet JSON extrait
 * (le modèle peut ajouter du texte avant ou après), virgules finales réparées. Lève `PipelineOutputError` sinon.
 */
export declare function parseJsonResponse(response: MessageResponse): unknown;
/** Rappel ajouté à l'unique nouvel essai après une réponse complète mais illisible. */
export declare const STRICT_JSON_REMINDER = "RAPPEL : ta r\u00E9ponse pr\u00E9c\u00E9dente n'\u00E9tait pas du JSON valide. R\u00E9ponds UNIQUEMENT par l'objet JSON demand\u00E9 : aucune phrase, aucune cl\u00F4ture ```, aucune virgule finale.";
/**
 * Plafond de sortie. Le raisonnement du modèle y est DÉCOMPTÉ : trop bas, une page chargée est coupée au milieu du JSON.
 * Un plafond haut ne coûte rien (seuls les tokens écrits sont facturés et comptent dans les limites de débit).
 */
export declare const MAX_OUTPUT_TOKENS = 12000;
/** Nouvel essai après une coupure. Le SDK refuse au-delà d'environ 21 300 tokens sans streaming. */
export declare const MAX_OUTPUT_TOKENS_RETRY = 21000;
export interface Attempt {
    /** Réponse précédente complète mais illisible : rappeler « JSON seul ». */
    strict: boolean;
    maxTokens: number;
}
/**
 * Appelle le modèle puis lit sa réponse en JSON, avec AU PLUS UN nouvel appel, à demande égale (jamais un périmètre réduit,
 * qui oublierait des répliques) :
 * - réponse coupée (`max_tokens`) : nouvel essai avec plus de place ; si elle est encore coupée, les éléments entiers de la
 *   liste `listKey` sont gardés ;
 * - réponse illisible : nouvel essai avec un rappel « JSON seul » ; toujours illisible : `PIPELINE_BAD_OUTPUT` ;
 * - refus du modèle : `PIPELINE_BAD_OUTPUT` tout de suite (la même demande donnerait la même réponse).
 * Le coût de CHAQUE appel est journalisé (`report`), succès ou non.
 */
export declare function requestJson(call: (attempt: Attempt) => Promise<MessageResponse>, report: (response: MessageResponse) => Promise<void>, listKey: string): Promise<unknown>;
export declare function reportCost(onCost: OnCost | undefined, response: MessageResponse, model: string, pricing: Pricing): Promise<void>;
/** Options de requête à passer à `messages.create` (annulation propagée au fournisseur). */
export declare function requestOptions(signal: AbortSignal | undefined): {
    signal?: AbortSignal;
};
/** Minimum cacheable (tokens) des modèles 5.5 ; en dessous, le fournisseur ignore silencieusement `cache_control`. */
export declare const MIN_CACHEABLE_TOKENS = 512;
/** Estimation grossière (≈ 3 caractères par token, prudente pour le français et le CJK). */
export declare const estimateTokens: (text: string) => number;
/**
 * Prompt système, mis en cache 5 minutes chez le fournisseur dès qu'il atteint la taille minimale : il est identique pour
 * toutes les pages d'un chapitre, qui le relisent à 5 ou 10 % du prix et sans le décompter des limites de débit.
 */
export declare function systemFor(text: string): string | SystemBlock[];
export interface AnthropicAdapterOptions {
    client: MessagesClient;
    model?: string;
    /** Effort de raisonnement ; absent : réglage par défaut du modèle. */
    effort?: Effort;
    pricing?: Pricing;
    onCost?: OnCost;
}
