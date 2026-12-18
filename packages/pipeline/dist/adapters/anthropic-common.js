export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export const PROVIDER = 'anthropic';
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
    const micro = (usage.input_tokens * pricing.inputMicroEurPerMTok + usage.output_tokens * pricing.outputMicroEurPerMTok) /
        1_000_000;
    return {
        provider: PROVIDER,
        model,
        inputUnits: usage.input_tokens,
        outputUnits: usage.output_tokens,
        costMicroEur: Math.ceil(micro),
    };
}
/** Premier objet JSON `{ ... }` équilibré du texte (guillemets et échappements respectés), ou `undefined`. */
export function extractFirstJsonObject(text) {
    const start = text.indexOf('{');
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
/**
 * Analyse tolérante, une seule fois : texte de la réponse, clôtures ```json retirées, premier objet JSON extrait
 * (le modèle peut ajouter du texte avant ou après), virgules finales réparées. Lève `PipelineOutputError` sinon.
 */
export function parseJsonResponse(response) {
    const text = response.content
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('')
        .trim();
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
/** Rappel ajouté à l'unique nouvel essai après une réponse non-JSON. */
export const STRICT_JSON_REMINDER = "RAPPEL : ta réponse précédente n'était pas du JSON valide. Réponds UNIQUEMENT par l'objet JSON demandé : aucune phrase, aucune clôture ```, aucune virgule finale. Reste bref (périmètre réduit).";
/**
 * Appelle le modèle puis lit sa réponse en JSON. Une réponse illisible déclenche AU PLUS UN nouvel appel (`strict = true` :
 * rappel « JSON seul » et périmètre réduit, à la charge de l'appelant) ; si elle reste illisible : `PipelineOutputError`
 * de code `PIPELINE_BAD_OUTPUT`, sans boucle. Le coût de CHAQUE appel est journalisé (`report`), succès ou non.
 */
export async function requestJson(call, report) {
    let last;
    for (const strict of [false, true]) {
        const response = await call(strict);
        await report(response);
        try {
            return parseJsonResponse(response);
        }
        catch (e) {
            if (!(e instanceof PipelineOutputError))
                throw e;
            last = e;
        }
    }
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
/**
 * Minimum cacheable (tokens) du prompt système pour la famille Haiku 5.x : 4096 (valeur prudente ; en dessous, le
 * fournisseur ignore silencieusement `cache_control`, donc on ne l'envoie pas).
 */
export const HAIKU_MIN_CACHEABLE_TOKENS = 4096;
/** Estimation grossière (≈ 3 caractères par token, prudente pour le français et le CJK). */
export const estimateTokens = (text) => Math.ceil(text.length / 3);
/**
 * Prompt système en mode coût minimal : `cache_control` ephemeral SEULEMENT s'il dépasse le minimum cacheable.
 * Hors mode lean, la chaîne est renvoyée telle quelle (requête inchangée).
 */
export function systemFor(text, lean) {
    if (!lean || estimateTokens(text) < lean.minCacheableTokens)
        return text;
    return [{ type: 'text', text, cache_control: { type: 'ephemeral' } }];
}
//# sourceMappingURL=anthropic-common.js.map