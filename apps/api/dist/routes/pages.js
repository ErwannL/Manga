import { randomUUID } from 'node:crypto';
import { SeriesMemoryService } from '@manga/series-memory';
import { PipelineOutputError, classifyProviderError } from '@manga/pipeline';
import { ANTHROPIC_KEY_HEADER, ECO_PAGE_COST_FACTOR, ECO_QUOTA_PAGES, LANGS, MAX_IMAGE_BASE64_LENGTH, NO_SERIES_MEMORY_VERSION, isAnthropicKeyFormat, translatePageRequestSchema, } from '@manga/shared';
import { AppError } from '../errors.js';
import { readImageSize } from '../services/image-size.js';
import { imageHash, memoryVersion } from '../services/shared-cache.js';
/** Nombre maximal de pages précédentes réinjectées comme contexte (borne le coût en tokens). */
const MAX_CONTEXT_PAGES = 20;
/** Dimensions utilisées par le pipeline factice quand l'en-tête de l'image est illisible. */
const FALLBACK_SIZE = { width: 1000, height: 1500 };
const SIGNATURES = {
    'image/png': (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
    'image/jpeg': (b) => b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
    'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
};
const isLang = (l) => LANGS.includes(l);
const clamp01 = (n) => Math.min(1, Math.max(0, n));
/** Sans fuite d'information : rien du message ou de la pile de l'erreur n'est renvoyé. */
const pipelineFailure = () => new AppError(502, 'PIPELINE_FAILED', 'Le service de traduction est momentanément indisponible, réessayez plus tard');
/**
 * Clé Anthropic apportée par l'utilisateur (en-tête `X-Anthropic-Key`) : `undefined` si l'en-tête est absent ou vide.
 * Utilisée pour cette seule requête : jamais stockée, jamais journalisée (voir `LOG_REDACTION`), jamais renvoyée.
 */
function userAnthropicKey(request) {
    const raw = request.headers[ANTHROPIC_KEY_HEADER.toLowerCase()];
    const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
    if (!value)
        return undefined;
    if (!isAnthropicKeyFormat(value)) {
        throw new AppError(400, 'INVALID_ANTHROPIC_KEY', 'Clé Anthropic mal formée : elle commence par « sk-ant- ». Copiez-la de nouveau depuis la console Anthropic.');
    }
    return value;
}
/** Erreur d'Anthropic sur la clé de l'utilisateur : message qui lui dit quoi faire (rien du message du fournisseur). */
function userKeyFailure(err) {
    switch (classifyProviderError(err)) {
        case 'key_rejected':
            return new AppError(400, 'ANTHROPIC_KEY_REJECTED', 'Anthropic refuse votre clé : vérifiez-la ou créez-en une nouvelle dans la console Anthropic.');
        case 'billing':
            return new AppError(400, 'ANTHROPIC_BILLING', 'Anthropic refuse la requête : le crédit de votre compte Anthropic est peut-être épuisé ou sa limite de dépenses atteinte. Vérifiez-le dans la console Anthropic.');
        case 'rate_limited':
            return new AppError(429, 'ANTHROPIC_RATE_LIMITED', 'Votre compte Anthropic reçoit trop de requêtes : patientez une minute puis réessayez.');
        default:
            return undefined;
    }
}
/** Résultat du pipeline (pixels) vers le format API (bbox relatives 0..1) + entrées de contexte du chapitre. */
export function toResponseBubbles(result, size) {
    const ocrById = new Map(result.ocr.map((o) => [o.bubbleId, o]));
    const translationById = new Map(result.translations.map((t) => [t.bubbleId, t]));
    const bubbles = [];
    const bubbleIds = [];
    const entries = [];
    for (const b of [...result.bubbles].sort((a, c) => a.readingOrder - c.readingOrder)) {
        const ocr = ocrById.get(b.id);
        const translation = translationById.get(b.id);
        if (!ocr || !translation)
            continue;
        const x = clamp01(b.bbox.x / size.width);
        const y = clamp01(b.bbox.y / size.height);
        bubbles.push({
            bbox: {
                x,
                y,
                w: Math.min(clamp01(b.bbox.width / size.width), 1 - x),
                h: Math.min(clamp01(b.bbox.height / size.height), 1 - y),
            },
            ...(b.polygon && b.polygon.length >= 3
                ? { polygon: b.polygon.slice(0, 256).map((p) => ({ x: clamp01(p.x / size.width), y: clamp01(p.y / size.height) })) }
                : {}),
            ...(b.textBox
                ? {
                    textBox: {
                        x: clamp01(b.textBox.x / size.width),
                        y: clamp01(b.textBox.y / size.height),
                        w: clamp01(b.textBox.width / size.width),
                        h: clamp01(b.textBox.height / size.height),
                    },
                }
                : {}),
            ...(b.style ? { style: b.style } : {}),
            ...(b.kind ? { kind: b.kind } : {}),
            ...(b.shape ? { shape: b.shape } : {}),
            ...(b.voice ? { voice: b.voice } : {}),
            ...(b.fill ? { fill: b.fill } : {}),
            ...(b.ink ? { ink: b.ink } : {}),
            ...(b.orientation ? { orientation: b.orientation } : {}),
            sourceText: ocr.text,
            translatedText: translation.text,
            ...(translation.status === 'untranslated' ? { status: 'untranslated' } : {}),
        });
        bubbleIds.push(b.id);
        // Le texte d'origine n'est pas une traduction : il ne sert pas de contexte aux pages suivantes.
        if (translation.status !== 'untranslated') {
            entries.push({ source: ocr.text, translation: translation.text, sourceLang: ocr.sourceLang });
        }
    }
    return { bubbles, bubbleIds, entries };
}
export function registerPageRoutes(app, opts) {
    app.post('/pages/translate', {
        preHandler: opts.auth,
        // base64 (≈ 8 Mo décodés) + enveloppe JSON
        bodyLimit: MAX_IMAGE_BASE64_LENGTH + 4096,
        ...(opts.rateLimit ? { config: { rateLimit: opts.rateLimit } } : {}),
    }, async (request, reply) => {
        const user = request.user;
        if (!user)
            throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
        const input = translatePageRequestSchema.parse(request.body);
        // Clé Anthropic : celle de l'utilisateur d'abord ; celle du serveur seulement si elle est configurée.
        const ownKey = userAnthropicKey(request);
        const apiKey = ownKey ?? app.appConfig.anthropicApiKey;
        // En production, sans aucune clé, on refuse au lieu de renvoyer des traductions factices.
        if (!apiKey && app.appConfig.nodeEnv === 'production') {
            throw new AppError(400, 'ANTHROPIC_KEY_REQUIRED', 'Ajoutez votre clé Anthropic dans les réglages de l’extension pour traduire.');
        }
        // Langue de la requête (validée contre la liste fermée) sinon préférence du compte ; quota et tarif identiques.
        const targetLang = input.targetLang ?? user.targetLanguage;
        const bytes = Buffer.from(input.image.data, 'base64');
        if (!SIGNATURES[input.image.mimeType](bytes)) {
            throw new AppError(400, 'INVALID_IMAGE', "Le contenu ne correspond pas au type d'image annoncé");
        }
        // Garde-fou de coût : les tokens image croissent avec la surface ; l'extension réduit l'image avant l'envoi.
        const declared = readImageSize(bytes, input.image.mimeType);
        const maxSide = app.appConfig.maxImageLongSidePx;
        if (declared && Math.max(declared.width, declared.height) > maxSide) {
            throw new AppError(413, 'IMAGE_TOO_LARGE', `Image trop grande (${declared.width}×${declared.height} px) : le côté long ne doit pas dépasser ${maxSide} px. Réduisez l'image avant l'envoi.`);
        }
        // Quota : une requête = une page, tranche ou non (voir docs/formats.md) ; chaque tranche garde la limite par image.
        if (input.tileCount !== undefined)
            request.log.info({ tileIndex: input.tileIndex, tileCount: input.tileCount }, 'strip tile');
        if (input.originalSize)
            request.log.info({ originalSize: input.originalSize, sentSize: declared }, 'image downscaled by client');
        // Contrôle d'accès : la série doit appartenir à l'utilisateur (404 sinon, pour ne rien révéler).
        const { seriesId, chapterId } = input;
        // Traduire (et consommer du quota) est réservé au propriétaire et au traducteur de la série.
        if (seriesId !== undefined) {
            try {
                await app.services.access.require(user.id, seriesId, 'memory');
            }
            catch (err) {
                if (err instanceof AppError && err.statusCode === 404)
                    throw new AppError(404, 'NOT_FOUND', 'Série introuvable');
                throw err;
            }
        }
        // Empreinte de la mémoire telle qu'elle est AVANT la traduction (celle que le pipeline va utiliser).
        const memVersion = seriesId !== undefined ? await memoryVersion(app.store.seriesMemory, seriesId) : NO_SERIES_MEMORY_VERSION;
        const size = declared ?? (apiKey ? undefined : FALLBACK_SIZE);
        if (!size)
            throw new AppError(400, 'INVALID_IMAGE', "Dimensions de l'image illisibles");
        const page = {
            index: 0,
            image: bytes,
            mediaType: input.image.mimeType,
            width: size.width,
            height: size.height,
            sourceLang: input.sourceLang,
            // Tranche d'une bande verticale : le modèle vision sait qu'une bulle peut être coupée par le bord haut/bas.
            ...(input.tileIndex !== undefined && input.tileCount !== undefined
                ? { tile: { index: input.tileIndex, count: input.tileCount } }
                : {}),
        };
        // Sens de lecture : réglage explicite ; à défaut une tranche de bande verticale se lit de haut en bas ; sinon `auto`
        // (le pipeline déduit le sens de la langue lue et des proportions de la page).
        const readingMode = input.readingMode ?? (page.tile ? 'webtoon' : undefined);
        // Contexte du chapitre : pages déjà traduites (scopées à l'utilisateur et à la série).
        const scope = seriesId ?? null;
        let previousPages = [];
        if (chapterId !== undefined) {
            const stored = await app.store.chapterPages.list(user.id, scope, chapterId, MAX_CONTEXT_PAGES);
            previousPages = stored.map((p) => ({
                pageIndex: p.pageIndex,
                entries: p.entries.map((e) => ({ source: e.source, translation: e.translation, sourceLang: e.sourceLang })),
            }));
        }
        // Mode éco : la détection et l'OCR restent côté serveur, la traduction est faite sur l'appareil.
        const eco = !input.translate;
        if (eco)
            request.log.info({ ecoQuotaPages: ECO_QUOTA_PAGES, translationCostFactor: ECO_PAGE_COST_FACTOR }, 'eco page (client-side translation)');
        // Avec sa propre clé, l'utilisateur paie Anthropic directement : rien n'est décompté de son quota.
        const reservation = ownKey === undefined ? await app.services.quota.reserve(user) : undefined;
        if (ownKey === undefined && !reservation) {
            throw new AppError(402, 'QUOTA_EXCEEDED', 'Quota de pages épuisé : passez à un plan supérieur ou achetez des crédits');
        }
        const source = reservation?.source ?? 'own-key';
        // Cache partagé serveur : consulté UNIQUEMENT si la politique l'autorise (drapeau + accord de droits valide
        // pour cette œuvre et cette langue). Par défaut elle refuse toujours : le store n'est alors jamais appelé.
        let sharedKey;
        try {
            // Pas de cache partagé en mode éco : il ne contient que des pages traduites par le serveur.
            if (!eco && seriesId !== undefined && (await app.sharedCache.policy.isSharingAllowed({ workId: seriesId, targetLang }))) {
                sharedKey = {
                    imageHash: imageHash(bytes),
                    targetLang,
                    memoryVersion: memVersion,
                    workId: seriesId,
                };
                const hit = await app.sharedCache.store.get(sharedKey);
                if (hit) {
                    // Le quota réservé reste consommé : la page est bien servie, sans appel au fournisseur IA.
                    const hitBody = {
                        jobId: randomUUID(),
                        source,
                        bubbles: hit.bubbles,
                        memoryVersion: memVersion,
                        quota: await app.services.quota.status(user.id),
                    };
                    return reply.status(200).send(hitBody);
                }
            }
        }
        catch (err) {
            // Le cache est une optimisation : en cas d'échec on traduit normalement, sans écriture.
            request.log.error(err, 'shared cache lookup failed');
            sharedKey = undefined;
        }
        // Annulation : timeout OU fermeture de la connexion par le client avant la réponse. Le signal est
        // propagé jusqu'à l'appel fournisseur (`messages.create(body, { signal })`).
        const controller = new AbortController();
        const onClose = () => {
            if (!reply.raw.writableEnded)
                controller.abort(new Error('client closed request'));
        };
        reply.raw.on('close', onClose);
        // Remboursement idempotent : un seul remboursement quel que soit le chemin d'échec.
        let refunded = false;
        const refundOnce = async () => {
            if (refunded || !reservation)
                return;
            refunded = true;
            try {
                await app.services.quota.refund(reservation);
            }
            catch (refundErr) {
                request.log.error(refundErr, 'quota refund failed');
            }
        };
        let timedOut = false;
        let timer;
        let result;
        try {
            const pipeline = app.createPipeline({
                anthropicApiKey: apiKey,
                targetLang,
                modelRouting: app.appConfig.models,
                // Un échec de journalisation ne doit pas perdre le résultat d'un appel fournisseur déjà facturé.
                // Choix : le coût d'un appel fournisseur qui a abouti est journalisé même si la requête est
                // annulée ensuite (le fournisseur l'a facturé) ; un appel interrompu n'en rapporte aucun.
                onCost: async (report) => {
                    try {
                        // Clé de l'utilisateur : coût journalisé à titre indicatif, marqué comme payé par lui.
                        await app.services.costs.record({
                            userId: user.id,
                            ...report,
                            ...(ownKey !== undefined ? { provider: `${report.provider}:user-key` } : {}),
                        });
                    }
                    catch (err) {
                        request.log.error(err, 'cost log failed');
                    }
                },
            });
            const series = seriesId !== undefined ? new SeriesMemoryService({ store: app.store.seriesMemory, seriesId }) : undefined;
            const timeout = new Promise((_, reject) => {
                timer = setTimeout(() => {
                    timedOut = true;
                    const err = new Error('pipeline timeout');
                    controller.abort(err);
                    reject(err);
                }, app.appConfig.pipelineTimeoutMs);
            });
            const work = pipeline.processPage(page, {
                targetLang,
                previousPages,
                signal: controller.signal,
                ...(readingMode ? { readingMode } : {}),
                ...(eco ? { skipTranslation: true } : {}),
                ...(chapterId !== undefined ? { chapterId } : {}),
                ...(series ? { series } : {}),
            });
            // Évite un rejet non géré si le travail échoue après la victoire du timeout.
            work.catch(() => undefined);
            result = await Promise.race([work, timeout]);
            // Annulé pendant la dernière étape : on n'écrit rien.
            controller.signal.throwIfAborted();
        }
        catch (err) {
            request.log.error(err, 'pipeline failed');
            await refundOnce();
            if (timedOut) {
                throw new AppError(504, 'PIPELINE_TIMEOUT', 'Le service de traduction a mis trop de temps à répondre, réessayez plus tard');
            }
            // Clé de l'utilisateur refusée, compte sans crédit, trop de requêtes : il peut corriger lui-même.
            const ownKeyError = ownKey !== undefined ? userKeyFailure(err) : undefined;
            if (ownKeyError)
                throw ownKeyError;
            if (err instanceof PipelineOutputError && err.code === 'PIPELINE_BAD_OUTPUT') {
                throw new AppError(502, 'PIPELINE_BAD_OUTPUT', 'Le service de traduction a renvoyé une réponse illisible pour cette partie de la page, réessayez plus tard');
            }
            throw pipelineFailure();
        }
        finally {
            clearTimeout(timer);
            reply.raw.off('close', onClose);
        }
        const { bubbles, bubbleIds, entries } = toResponseBubbles(result, size);
        if (eco) {
            // Journal des coûts : l'étape de traduction n'a coûté aucun appel fournisseur (facteur éco = 0), on le trace.
            try {
                await app.services.costs.record({
                    userId: user.id,
                    provider: 'on-device',
                    model: 'translator-api',
                    inputUnits: 0,
                    outputUnits: 0,
                    costMicroEur: 0, // = coût de traduction normal x ECO_PAGE_COST_FACTOR (0)
                });
            }
            catch (err) {
                request.log.error(err, 'eco cost log failed');
            }
        }
        const langCounts = new Map();
        for (const o of result.ocr)
            langCounts.set(o.sourceLang, (langCounts.get(o.sourceLang) ?? 0) + 1);
        const readLang = [...langCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        if (chapterId !== undefined && entries.length > 0) {
            try {
                await app.store.chapterPages.append(user.id, scope, chapterId, entries, new Date());
            }
            catch (err) {
                // La traduction est faite et payée : on la renvoie, seul le contexte futur est perdu.
                request.log.error(err, 'chapter context save failed');
            }
        }
        // Un résultat partiel n'est pas mis en cache partagé : il fixerait pour tous des bulles non traduites.
        if (sharedKey && bubbles.length > 0 && bubbles.every((b) => b.status !== 'untranslated')) {
            try {
                await app.sharedCache.store.put(sharedKey, { bubbles });
            }
            catch (err) {
                request.log.error(err, 'shared cache write failed');
            }
        }
        const warnings = seriesId !== undefined
            ? (result.warnings ?? []).flatMap((w) => {
                const bubbleIndex = bubbleIds.indexOf(w.itemId);
                return bubbleIndex < 0
                    ? []
                    : [{ bubbleIndex, term: w.term, expected: w.expected, locked: w.locked, resolution: w.resolution }];
            })
            : undefined;
        const quota = await app.services.quota.status(user.id);
        const body = {
            jobId: randomUUID(),
            source,
            bubbles,
            quota,
            memoryVersion: memVersion,
            ...(eco ? { translated: false, ...(readLang && isLang(readLang) ? { sourceLang: readLang } : {}) } : {}),
            ...(warnings ? { warnings } : {}),
        };
        return reply.status(200).send(body);
    });
}
//# sourceMappingURL=pages.js.map