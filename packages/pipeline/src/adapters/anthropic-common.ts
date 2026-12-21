import type { Effort } from '../models.js';
import type { CostReport, ImageMediaType, OnCost } from '../types.js';

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export const PROVIDER = 'anthropic';

/** Sous-ensemble minimal du client `@anthropic-ai/sdk` utilisé ici (facilite le mock en test). */
export interface MessagesClient {
  messages: {
    create(params: MessageParams, options?: { signal?: AbortSignal }): Promise<MessageResponse>;
  };
}

export type ContentBlockParam =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: ImageMediaType; data: string } };

/** Bloc système avec point de cache (cache_control éphémère). */
export interface SystemBlock {
  type: 'text';
  text: string;
  cache_control?: { type: 'ephemeral' };
}

export interface MessageParams {
  model: string;
  max_tokens: number;
  system: string | SystemBlock[];
  /** Effort de raisonnement (modèles 5.5 : uniquement thinking adaptatif + effort, jamais budget_tokens ni temperature). */
  output_config?: { effort: Effort };
  messages: Array<{ role: 'user' | 'assistant'; content: string | ContentBlockParam[] }>;
}

export interface MessageResponse {
  content: Array<{ type: string; text?: string }>;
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

/** Écriture dans le cache de 5 minutes : 1,25 fois le prix d'entrée, pour tous les modèles. */
const CACHE_WRITE_RATIO = 1.25;
const DEFAULT_CACHE_READ_RATIO = 0.1;

export class PipelineOutputError extends Error {
  constructor(
    message: string,
    readonly raw?: string,
    /** Code d'erreur d'API (`API_ERROR_CODES`) à renvoyer au client quand la sortie du modèle reste inexploitable. */
    readonly code?: 'PIPELINE_BAD_OUTPUT',
  ) {
    super(message);
    this.name = 'PipelineOutputError';
  }
}

export function costOf(usage: MessageResponse['usage'], model: string, pricing: Pricing): CostReport {
  const written = usage.cache_creation_input_tokens ?? 0;
  const read = usage.cache_read_input_tokens ?? 0;
  const micro =
    (usage.input_tokens * pricing.inputMicroEurPerMTok +
      written * pricing.inputMicroEurPerMTok * CACHE_WRITE_RATIO +
      read * (pricing.cacheReadMicroEurPerMTok ?? pricing.inputMicroEurPerMTok * DEFAULT_CACHE_READ_RATIO) +
      usage.output_tokens * pricing.outputMicroEurPerMTok) /
    1_000_000;
  return {
    provider: PROVIDER,
    model,
    // Tous les tokens d'entrée, cache compris : le journal reflète la taille réelle de la demande.
    inputUnits: usage.input_tokens + written + read,
    outputUnits: usage.output_tokens,
    costMicroEur: Math.ceil(micro),
  };
}

/** Premier objet JSON `{ ... }` équilibré du texte à partir de `from` (guillemets et échappements respectés), ou `undefined`. */
export function extractFirstJsonObject(text: string, from = 0): string | undefined {
  const start = text.indexOf('{', from);
  if (start < 0) return undefined;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return undefined;
}

/** Retire les virgules finales (`,}` / `,]`) hors des chaînes. */
export function removeTrailingCommas(json: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i] as string;
    if (inString) {
      out += c;
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    if (c === ',') {
      let j = i + 1;
      while (j < json.length && /\s/.test(json[j] as string)) j++;
      if (json[j] === '}' || json[j] === ']') continue;
    }
    out += c;
  }
  return out;
}

const responseText = (response: MessageResponse): string =>
  response.content
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('')
    .trim();

/**
 * Réponse coupée en route : éléments ENTIERS déjà écrits dans la liste `key` (l'élément coupé est laissé de côté).
 * `undefined` si la liste n'a pas commencé ou ne contient aucun élément entier.
 */
export function salvageList(text: string, key: string): unknown[] | undefined {
  const at = text.indexOf(`"${key}"`);
  const open = at < 0 ? -1 : text.indexOf('[', at);
  if (open < 0) return undefined;
  const items: unknown[] = [];
  let from = open + 1;
  for (;;) {
    const item = extractFirstJsonObject(text, from);
    if (item === undefined) break;
    from = text.indexOf(item, from) + item.length;
    try {
      items.push(JSON.parse(removeTrailingCommas(item)));
    } catch {
      /* élément illisible : on passe au suivant */
    }
  }
  return items.length > 0 ? items : undefined;
}

/**
 * Analyse tolérante, une seule fois : texte de la réponse, clôtures ```json retirées, premier objet JSON extrait
 * (le modèle peut ajouter du texte avant ou après), virgules finales réparées. Lève `PipelineOutputError` sinon.
 */
export function parseJsonResponse(response: MessageResponse): unknown {
  const text = responseText(response);
  const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const candidates = [unfenced];
  const first = extractFirstJsonObject(text);
  if (first !== undefined) candidates.push(first);
  for (const c of candidates) {
    for (const attempt of [c, removeTrailingCommas(c)]) {
      try {
        return JSON.parse(attempt);
      } catch {
        /* essai suivant */
      }
    }
  }
  throw new PipelineOutputError("La réponse du modèle n'est pas du JSON valide", text.slice(0, 500));
}

/** Rappel ajouté à l'unique nouvel essai après une réponse complète mais illisible. */
export const STRICT_JSON_REMINDER =
  "RAPPEL : ta réponse précédente n'était pas du JSON valide. Réponds UNIQUEMENT par l'objet JSON demandé : aucune phrase, aucune clôture ```, aucune virgule finale.";

/**
 * Plafond de sortie. Le raisonnement du modèle y est DÉCOMPTÉ : trop bas, une page chargée est coupée au milieu du JSON.
 * Un plafond haut ne coûte rien (seuls les tokens écrits sont facturés et comptent dans les limites de débit).
 */
export const MAX_OUTPUT_TOKENS = 12_000;
/** Nouvel essai après une coupure. Le SDK refuse au-delà d'environ 21 300 tokens sans streaming. */
export const MAX_OUTPUT_TOKENS_RETRY = 21_000;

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
export async function requestJson(
  call: (attempt: Attempt) => Promise<MessageResponse>,
  report: (response: MessageResponse) => Promise<void>,
  listKey: string,
): Promise<unknown> {
  let last: PipelineOutputError | undefined;
  let partial: unknown[] | undefined;
  let attempt: Attempt = { strict: false, maxTokens: MAX_OUTPUT_TOKENS };
  for (let n = 0; n < 2; n++) {
    const response = await call(attempt);
    await report(response);
    if (response.stop_reason === 'refusal') {
      throw new PipelineOutputError('Le modèle a refusé de traiter cette page', undefined, 'PIPELINE_BAD_OUTPUT');
    }
    try {
      return parseJsonResponse(response);
    } catch (e) {
      if (!(e instanceof PipelineOutputError)) throw e;
      last = e;
    }
    const truncated = response.stop_reason === 'max_tokens';
    if (truncated) {
      const items = salvageList(responseText(response), listKey);
      if (items && items.length > (partial?.length ?? 0)) partial = items;
    }
    attempt = { strict: !truncated, maxTokens: truncated ? MAX_OUTPUT_TOKENS_RETRY : MAX_OUTPUT_TOKENS };
  }
  if (partial) return { [listKey]: partial };
  throw new PipelineOutputError('La réponse du modèle reste illisible après un nouvel essai', last?.raw, 'PIPELINE_BAD_OUTPUT');
}

export async function reportCost(
  onCost: OnCost | undefined,
  response: MessageResponse,
  model: string,
  pricing: Pricing,
): Promise<void> {
  if (onCost) await onCost(costOf(response.usage, model, pricing));
}

/** Options de requête à passer à `messages.create` (annulation propagée au fournisseur). */
export function requestOptions(signal: AbortSignal | undefined): { signal?: AbortSignal } {
  return signal ? { signal } : {};
}

/** Minimum cacheable (tokens) des modèles 5.5 ; en dessous, le fournisseur ignore silencieusement `cache_control`. */
export const MIN_CACHEABLE_TOKENS = 512;

/** Estimation grossière (≈ 3 caractères par token, prudente pour le français et le CJK). */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 3);

/**
 * Prompt système, mis en cache 5 minutes chez le fournisseur dès qu'il atteint la taille minimale : il est identique pour
 * toutes les pages d'un chapitre, qui le relisent à 5 ou 10 % du prix et sans le décompter des limites de débit.
 */
export function systemFor(text: string): string | SystemBlock[] {
  if (estimateTokens(text) < MIN_CACHEABLE_TOKENS) return text;
  return [{ type: 'text', text, cache_control: { type: 'ephemeral' } }];
}

export interface AnthropicAdapterOptions {
  client: MessagesClient;
  model?: string;
  /** Effort de raisonnement ; absent : réglage par défaut du modèle. */
  effort?: Effort;
  pricing?: Pricing;
  onCost?: OnCost;
}
