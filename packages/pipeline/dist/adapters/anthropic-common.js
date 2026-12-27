export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export const PROVIDER = 'anthropic';
/** Écriture dans le cache de 5 minutes : 1,25 fois le prix d'entrée, pour tous les modèles. */
const CACHE_WRITE_RATIO = 1.25;
const DEFAULT_CACHE_READ_RATIO = 0.1;
export class PipelineOutputError extends Error {
    raw;
    code;
    constructor(message, raw, 
    /** Code d'erreur d'API (`API_ERROR_CODES`) à renvoyer au client quand la sortie du modèle reste inexploitable. */
    code) {
        super(message);
        this.raw = raw;
        this.code = code;
        this.name = 'PipelineOutputError';
    }
}
export function costOf(usage, model, pricing) {
    const written = usage.cache_creation_input_tokens ?? 0;
    const read = usage.cache_read_input_tokens ?? 0;
    const micro = (usage.input_tokens * pricing.inputMicroEurPerMTok +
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
export function extractFirstJsonObject(text, from = 0) {
    const start = text.indexOf('{', from);
    if (start < 0)
        return undefined;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
        const c = text[i];
        if (inString) {
            if (escaped)
                escaped = false;
            else if (c === '\\')
                escaped = true;
            else if (c === '"')
                inString = false;
        }
        else if (c === '"')
            inString = true;
        else if (c === '{')
            depth++;
        else if (c === '}' && --depth === 0)
            return text.slice(start, i + 1);
    }
    return undefined;
}
/** Retire les virgules finales (`,}` / `,]`) hors des chaînes. */
export function removeTrailingCommas(json) {
    let out = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < json.length; i++) {
        const c = json[i];
        if (inString) {
            out += c;
            if (escaped)
                escaped = false;
            else if (c === '\\')
                escaped = true;
            else if (c === '"')
                inString = false;
            continue;
        }
        if (c === '"')
            inString = true;
        if (c === ',') {
            let j = i + 1;
            while (j < json.length && /\s/.test(json[j]))
                j++;
            if (json[j] === '}' || json[j] === ']')
                continue;
        }
        out += c;
    }
    return out;
}
const responseText = (response) => response.content
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('')
    .trim();
/**
 * Réponse coupée en route : éléments ENTIERS déjà écrits dans la liste `key` (l'élément coupé est laissé de côté).
 * `undefined` si la liste n'a pas commencé ou ne contient aucun élément entier.
 */
export function salvageList(text, key) {
    const at = text.indexOf(`"${key}"`);
    const open = at < 0 ? -1 : text.indexOf('[', at);
    if (open < 0)
        return undefined;
    const items = [];
    let from = open + 1;
    for (;;) {
        const item = extractFirstJsonObject(text, from);
        if (item === undefined)
            break;
        from = text.indexOf(item, from) + item.length;
        try {
            items.push(JSON.parse(removeTrailingCommas(item)));
        }
        catch {
            /* élément illisible : on passe au suivant */
        }
    }
    return items.length > 0 ? items : undefined;
}
/**
 * Analyse tolérante, une seule fois : texte de la réponse, clôtures ```json retirées, premier objet JSON extrait
 * (le modèle peut ajouter du texte avant ou après), virgules finales réparées. Lève `PipelineOutputError` sinon.
 */
export function parseJsonResponse(response) {
    const text = responseText(response);
    const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const candidates = [unfenced];
    const first = extractFirstJsonObject(text);
    if (first !== undefined)
        candidates.push(first);
    for (const c of candidates) {
        for (const attempt of [c, removeTrailingCommas(c)]) {
            try {
                return JSON.parse(attempt);
            }
            catch {
                /* essai suivant */
            }
        }
    }
    throw new PipelineOutputError("La réponse du modèle n'est pas du JSON valide", text.slice(0, 500));
}
/** Rappel ajouté à l'unique nouvel essai après une réponse complète mais illisible. */
export const STRICT_JSON_REMINDER = "RAPPEL : ta réponse précédente n'était pas du JSON valide. Réponds UNIQUEMENT par l'objet JSON demandé : aucune phrase, aucune clôture ```, aucune virgule finale.";
/**
 * Plafond de sortie. Le raisonnement du modèle y est DÉCOMPTÉ : trop bas, une page chargée est coupée au milieu du JSON.
 * Un plafond haut ne coûte rien (seuls les tokens écrits sont facturés et comptent dans les limites de débit).
 */
export const MAX_OUTPUT_TOKENS = 12_000;
/** Nouvel essai après une coupure. Le SDK refuse au-delà d'environ 21 300 tokens sans streaming. */
export const MAX_OUTPUT_TOKENS_RETRY = 21_000;
/**
 * Appelle le modèle puis lit sa réponse en JSON, avec AU PLUS UN nouvel appel, à demande égale (jamais un périmètre réduit,
 * qui oublierait des répliques) :
 * - réponse coupée (`max_tokens`) : nouvel essai avec plus de place ; si elle est encore coupée, les éléments entiers de la
 *   liste `listKey` sont gardés ;
 * - réponse illisible : nouvel essai avec un rappel « JSON seul » ; toujours illisible : `PIPELINE_BAD_OUTPUT` ;
 * - refus du modèle : `PIPELINE_BAD_OUTPUT` tout de suite (la même demande donnerait la même réponse).
 * Le coût de CHAQUE appel est journalisé (`report`), succès ou non.
 */
export async function requestJson(call, report, listKey) {
    let last;
    let partial;
    let attempt = { strict: false, maxTokens: MAX_OUTPUT_TOKENS };
    for (let n = 0; n < 2; n++) {
        const response = await call(attempt);
        await report(response);
        if (response.stop_reason === 'refusal') {
            throw new PipelineOutputError('Le modèle a refusé de traiter cette page', undefined, 'PIPELINE_BAD_OUTPUT');
        }
        try {
            return parseJsonResponse(response);
        }
        catch (e) {
            if (!(e instanceof PipelineOutputError))
                throw e;
            last = e;
        }
        const truncated = response.stop_reason === 'max_tokens';
        if (truncated) {
            const items = salvageList(responseText(response), listKey);
            if (items && items.length > (partial?.length ?? 0))
                partial = items;
        }
        attempt = { strict: !truncated, maxTokens: truncated ? MAX_OUTPUT_TOKENS_RETRY : MAX_OUTPUT_TOKENS };
    }
    if (partial)
        return { [listKey]: partial };
    throw new PipelineOutputError('La réponse du modèle reste illisible après un nouvel essai', last?.raw, 'PIPELINE_BAD_OUTPUT');
}
export async function reportCost(onCost, response, model, pricing) {
    if (onCost)
        await onCost(costOf(response.usage, model, pricing));
}
/** Options de requête à passer à `messages.create` (annulation propagée au fournisseur). */
export function requestOptions(signal) {
    return signal ? { signal } : {};
}
/** Minimum cacheable (tokens) des modèles 5.5 ; en dessous, le fournisseur ignore silencieusement `cache_control`. */
export const MIN_CACHEABLE_TOKENS = 512;
/** Estimation grossière (≈ 3 caractères par token, prudente pour le français et le CJK). */
export const estimateTokens = (text) => Math.ceil(text.length / 3);
/**
 * Prompt système, mis en cache 5 minutes chez le fournisseur dès qu'il atteint la taille minimale : il est identique pour
 * toutes les pages d'un chapitre, qui le relisent à 5 ou 10 % du prix et sans le décompter des limites de débit.
 */
export function systemFor(text) {
    if (estimateTokens(text) < MIN_CACHEABLE_TOKENS)
        return text;
    return [{ type: 'text', text, cache_control: { type: 'ephemeral' } }];
}
//# sourceMappingURL=anthropic-common.js.map