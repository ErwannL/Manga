import { z } from 'zod';
import type { PlanId } from './plans.js';
export declare const emailSchema: z.ZodString;
export declare const passwordSchema: z.ZodString;
export declare const registerInputSchema: z.ZodObject<{
    email: z.ZodString;
    password: z.ZodString;
    acceptTerms: z.ZodLiteral<true>;
}, z.core.$strip>;
export type RegisterInput = z.infer<typeof registerInputSchema>;
export declare const loginInputSchema: z.ZodObject<{
    email: z.ZodString;
    password: z.ZodString;
}, z.core.$strip>;
export type LoginInput = z.infer<typeof loginInputSchema>;
export declare const deleteAccountInputSchema: z.ZodObject<{
    password: z.ZodString;
}, z.core.$strip>;
/** Paiement : le client ne choisit que le TYPE d'achat (et l'identifiant du pack) ; jamais un prix ni une quantité. */
export declare const checkoutInputSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    kind: z.ZodLiteral<"monthly">;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"annual">;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"credits">;
    pack: z.ZodString;
}, z.core.$strict>], "kind">;
export type CheckoutInput = z.infer<typeof checkoutInputSchema>;
/** Réponse de `GET /billing/status`. */
export interface BillingStatus {
    plan: PlanId;
    credits: number;
    subscription: {
        status: string;
        currentPeriodEnd: string | null;
        cancelAtPeriodEnd: boolean;
    } | null;
    /** Vrai si un client Stripe existe (portail disponible). */
    canManage: boolean;
    /** Ce qui est réellement achetable avec la configuration courante. */
    available: {
        monthly: boolean;
        annual: boolean;
        credits: string[];
    };
}
export declare const userPublicSchema: z.ZodObject<{
    id: z.ZodString;
    email: z.ZodString;
    plan: z.ZodEnum<{
        free: "free";
        monthly: "monthly";
        annual: "annual";
    }>;
    credits: z.ZodNumber;
    createdAt: z.ZodString;
}, z.core.$strip>;
export type UserPublic = z.infer<typeof userPublicSchema>;
export declare const quotaStatusSchema: z.ZodObject<{
    plan: z.ZodEnum<{
        free: "free";
        monthly: "monthly";
        annual: "annual";
    }>;
    pagesPerPeriod: z.ZodNumber;
    pagesUsed: z.ZodNumber;
    pagesRemaining: z.ZodNumber;
    credits: z.ZodNumber;
    periodStart: z.ZodString;
    periodEnd: z.ZodString;
}, z.core.$strip>;
export type QuotaStatus = z.infer<typeof quotaStatusSchema>;
export declare const LANGS: readonly ["ja", "ko", "zh", "en", "fr"];
export declare const translateInputSchema: z.ZodObject<{
    sourceLang: z.ZodEnum<{
        fr: "fr";
        en: "en";
        ja: "ja";
        ko: "ko";
        zh: "zh";
    }>;
    targetLang: z.ZodEnum<{
        fr: "fr";
        en: "en";
        es: "es";
        "pt-BR": "pt-BR";
        "pt-PT": "pt-PT";
        de: "de";
        it: "it";
        nl: "nl";
        pl: "pl";
        ru: "ru";
        uk: "uk";
        tr: "tr";
        ar: "ar";
        he: "he";
        fa: "fa";
        ur: "ur";
        hi: "hi";
        bn: "bn";
        mr: "mr";
        ta: "ta";
        te: "te";
        gu: "gu";
        kn: "kn";
        ml: "ml";
        pa: "pa";
        ne: "ne";
        si: "si";
        id: "id";
        ms: "ms";
        vi: "vi";
        th: "th";
        tl: "tl";
        km: "km";
        lo: "lo";
        my: "my";
        mn: "mn";
        ja: "ja";
        ko: "ko";
        "zh-Hans": "zh-Hans";
        "zh-Hant": "zh-Hant";
        sv: "sv";
        no: "no";
        da: "da";
        fi: "fi";
        is: "is";
        cs: "cs";
        sk: "sk";
        hu: "hu";
        ro: "ro";
        bg: "bg";
        el: "el";
        sr: "sr";
        hr: "hr";
        bs: "bs";
        sl: "sl";
        mk: "mk";
        sq: "sq";
        lt: "lt";
        lv: "lv";
        et: "et";
        mt: "mt";
        ga: "ga";
        cy: "cy";
        ca: "ca";
        eu: "eu";
        gl: "gl";
        ka: "ka";
        hy: "hy";
        az: "az";
        kk: "kk";
        uz: "uz";
        sw: "sw";
        af: "af";
        zu: "zu";
        am: "am";
        ha: "ha";
    }>;
}, z.core.$strip>;
export type TranslateInput = z.infer<typeof translateInputSchema>;
export declare const aiCostLogSchema: z.ZodObject<{
    id: z.ZodString;
    userId: z.ZodString;
    provider: z.ZodString;
    model: z.ZodString;
    inputUnits: z.ZodNumber;
    outputUnits: z.ZodNumber;
    costMicroEur: z.ZodNumber;
    createdAt: z.ZodString;
}, z.core.$strip>;
export type AiCostLog = z.infer<typeof aiCostLogSchema>;
/** Jeton Bearer (extension) : même mécanisme que les sessions, renvoyé dans le corps. */
export declare const tokenResponseSchema: z.ZodObject<{
    token: z.ZodString;
    expiresAt: z.ZodString;
    user: z.ZodObject<{
        id: z.ZodString;
        email: z.ZodString;
        plan: z.ZodEnum<{
            free: "free";
            monthly: "monthly";
            annual: "annual";
        }>;
        credits: z.ZodNumber;
        createdAt: z.ZodString;
    }, z.core.$strip>;
}, z.core.$strip>;
export type TokenResponse = z.infer<typeof tokenResponseSchema>;
export declare const IMAGE_MIME_TYPES: readonly ["image/png", "image/jpeg", "image/webp"];
export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];
/** Taille maximale de l'image décodée : 8 Mo. */
export declare const MAX_IMAGE_BYTES: number;
/** Longueur maximale de la chaîne base64 correspondante. */
export declare const MAX_IMAGE_BASE64_LENGTH: number;
/**
 * Sens de lecture choisi par l'utilisateur (réglage « Sens de lecture ») : `auto` déduit du format (langue source,
 * proportions), `manga` droite→gauche puis haut→bas, `webtoon` haut→bas, `comics` gauche→droite puis haut→bas.
 */
export declare const READING_MODES: readonly ["auto", "manga", "webtoon", "comics"];
export declare const readingModeSchema: z.ZodEnum<{
    auto: "auto";
    manga: "manga";
    webtoon: "webtoon";
    comics: "comics";
}>;
export type ReadingMode = z.infer<typeof readingModeSchema>;
/**
 * Nombre maximal de tranches d'une bande verticale (webtoon) : une bande = au plus ce nombre d'appels, donc de pages
 * décomptées du quota (1 page par tranche, voir docs/formats.md). PROVISOIRE.
 */
export declare const MAX_STRIP_TILES = 12;
/**
 * DÉCISION PROVISOIRE (à confirmer par Fable) : « Mode éco (sur l'appareil) ».
 * Quand le client demande `translate: false`, le serveur détecte les bulles et lit le texte (OCR) mais n'appelle PAS
 * l'étape de traduction : celle-ci est faite sur l'appareil. Facteur appliqué au coût IA de l'étape de traduction :
 * 0 (aucun appel fournisseur, donc aucun coût de traduction ; le journal des coûts enregistre une ligne à 0).
 * Quota : la détection et l'OCR restent à la charge du serveur, une page éco décompte donc `ECO_QUOTA_PAGES` page
 * (le quota est un entier de pages, sans fraction). Les crédits suivent la même règle.
 */
export declare const ECO_PAGE_COST_FACTOR = 0;
export declare const ECO_QUOTA_PAGES = 1;
export declare const translatePageRequestSchema: z.ZodObject<{
    image: z.ZodObject<{
        mimeType: z.ZodEnum<{
            "image/png": "image/png";
            "image/jpeg": "image/jpeg";
            "image/webp": "image/webp";
        }>;
        data: z.ZodString;
    }, z.core.$strip>;
    sourceLang: z.ZodDefault<z.ZodEnum<{
        fr: "fr";
        en: "en";
        ja: "ja";
        ko: "ko";
        zh: "zh";
    }>>;
    originalSize: z.ZodOptional<z.ZodObject<{
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strip>>;
    targetLang: z.ZodOptional<z.ZodEnum<{
        fr: "fr";
        en: "en";
        es: "es";
        "pt-BR": "pt-BR";
        "pt-PT": "pt-PT";
        de: "de";
        it: "it";
        nl: "nl";
        pl: "pl";
        ru: "ru";
        uk: "uk";
        tr: "tr";
        ar: "ar";
        he: "he";
        fa: "fa";
        ur: "ur";
        hi: "hi";
        bn: "bn";
        mr: "mr";
        ta: "ta";
        te: "te";
        gu: "gu";
        kn: "kn";
        ml: "ml";
        pa: "pa";
        ne: "ne";
        si: "si";
        id: "id";
        ms: "ms";
        vi: "vi";
        th: "th";
        tl: "tl";
        km: "km";
        lo: "lo";
        my: "my";
        mn: "mn";
        ja: "ja";
        ko: "ko";
        "zh-Hans": "zh-Hans";
        "zh-Hant": "zh-Hant";
        sv: "sv";
        no: "no";
        da: "da";
        fi: "fi";
        is: "is";
        cs: "cs";
        sk: "sk";
        hu: "hu";
        ro: "ro";
        bg: "bg";
        el: "el";
        sr: "sr";
        hr: "hr";
        bs: "bs";
        sl: "sl";
        mk: "mk";
        sq: "sq";
        lt: "lt";
        lv: "lv";
        et: "et";
        mt: "mt";
        ga: "ga";
        cy: "cy";
        ca: "ca";
        eu: "eu";
        gl: "gl";
        ka: "ka";
        hy: "hy";
        az: "az";
        kk: "kk";
        uz: "uz";
        sw: "sw";
        af: "af";
        zu: "zu";
        am: "am";
        ha: "ha";
    }>>;
    seriesId: z.ZodOptional<z.ZodString>;
    chapterId: z.ZodOptional<z.ZodString>;
    readingMode: z.ZodOptional<z.ZodEnum<{
        auto: "auto";
        manga: "manga";
        webtoon: "webtoon";
        comics: "comics";
    }>>;
    translate: z.ZodDefault<z.ZodBoolean>;
    tileIndex: z.ZodOptional<z.ZodNumber>;
    tileCount: z.ZodOptional<z.ZodNumber>;
}, z.core.$strip>;
export type TranslatePageRequest = z.input<typeof translatePageRequestSchema>;
/** Boîte relative à l'image (0..1, origine en haut à gauche). */
export declare const bboxSchema: z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
    w: z.ZodNumber;
    h: z.ZodNumber;
}, z.core.$strip>;
export type BBox = z.infer<typeof bboxSchema>;
/** Nature d'une bulle : pilote la police, la casse et l'italique du lettrage. */
export declare const BUBBLE_STYLES: readonly ["speech", "thought", "shout", "sfx", "narration"];
export declare const bubbleStyleSchema: z.ZodEnum<{
    speech: "speech";
    thought: "thought";
    shout: "shout";
    sfx: "sfx";
    narration: "narration";
}>;
export type BubbleStyle = z.infer<typeof bubbleStyleSchema>;
/** Point relatif à l'image (0..1). */
export declare const pointSchema: z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
}, z.core.$strip>;
export type Point = z.infer<typeof pointSchema>;
/** Nature de la zone de texte : bulle, bandeau de narration, onomatopée dessinée ou texte libre sur le dessin. */
export declare const TEXT_KINDS: readonly ["bubble", "narration", "sfx", "free_text"];
export declare const textKindSchema: z.ZodEnum<{
    sfx: "sfx";
    narration: "narration";
    bubble: "bubble";
    free_text: "free_text";
}>;
export type TextKind = z.infer<typeof textKindSchema>;
/** Forme du contour de la bulle. */
export declare const BUBBLE_SHAPES: readonly ["oval", "rect", "jagged", "cloud", "none"];
export declare const bubbleShapeSchema: z.ZodEnum<{
    oval: "oval";
    rect: "rect";
    jagged: "jagged";
    cloud: "cloud";
    none: "none";
}>;
export type BubbleShape = z.infer<typeof bubbleShapeSchema>;
/** Voix du texte : pilote police, taille, couleurs et contour du lettrage. */
export declare const VOICES: readonly ["normal", "shout", "whisper", "robotic", "demonic", "thought", "sign"];
export declare const voiceSchema: z.ZodEnum<{
    thought: "thought";
    shout: "shout";
    normal: "normal";
    whisper: "whisper";
    robotic: "robotic";
    demonic: "demonic";
    sign: "sign";
}>;
export type Voice = z.infer<typeof voiceSchema>;
export declare const TEXT_ORIENTATIONS: readonly ["horizontal", "vertical"];
export declare const textOrientationSchema: z.ZodEnum<{
    horizontal: "horizontal";
    vertical: "vertical";
}>;
export type TextOrientation = z.infer<typeof textOrientationSchema>;
/** Couleur CSS hexadécimale `#rrggbb`. */
export declare const hexColorSchema: z.ZodString;
export declare const bubbleSchema: z.ZodObject<{
    bbox: z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        w: z.ZodNumber;
        h: z.ZodNumber;
    }, z.core.$strip>;
    textBox: z.ZodOptional<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        w: z.ZodNumber;
        h: z.ZodNumber;
    }, z.core.$strip>>;
    kind: z.ZodOptional<z.ZodEnum<{
        sfx: "sfx";
        narration: "narration";
        bubble: "bubble";
        free_text: "free_text";
    }>>;
    shape: z.ZodOptional<z.ZodEnum<{
        oval: "oval";
        rect: "rect";
        jagged: "jagged";
        cloud: "cloud";
        none: "none";
    }>>;
    voice: z.ZodOptional<z.ZodEnum<{
        thought: "thought";
        shout: "shout";
        normal: "normal";
        whisper: "whisper";
        robotic: "robotic";
        demonic: "demonic";
        sign: "sign";
    }>>;
    fill: z.ZodOptional<z.ZodString>;
    ink: z.ZodOptional<z.ZodString>;
    orientation: z.ZodOptional<z.ZodEnum<{
        horizontal: "horizontal";
        vertical: "vertical";
    }>>;
    polygon: z.ZodOptional<z.ZodArray<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
    }, z.core.$strip>>>;
    style: z.ZodOptional<z.ZodEnum<{
        speech: "speech";
        thought: "thought";
        shout: "shout";
        sfx: "sfx";
        narration: "narration";
    }>>;
    sourceText: z.ZodString;
    translatedText: z.ZodString;
    status: z.ZodOptional<z.ZodEnum<{
        translated: "translated";
        untranslated: "untranslated";
    }>>;
}, z.core.$strip>;
export type Bubble = z.infer<typeof bubbleSchema>;
/** Écart de cohérence avec la mémoire de série (terme du glossaire non respecté ou corrigé). */
export declare const seriesWarningSchema: z.ZodObject<{
    bubbleIndex: z.ZodNumber;
    term: z.ZodString;
    expected: z.ZodString;
    locked: z.ZodBoolean;
    resolution: z.ZodEnum<{
        warned: "warned";
        retranslated: "retranslated";
        replaced: "replaced";
        unresolved: "unresolved";
    }>;
}, z.core.$strip>;
export type SeriesWarningDto = z.infer<typeof seriesWarningSchema>;
/**
 * Valeur de `memoryVersion` quand la traduction n'utilise aucune série (pas de `seriesId`) : constante fixe.
 * Elle est aussi mêlée à l'empreinte calculée avec une série : incrémenter le suffixe invalide donc tous les
 * caches clients, avec ou sans série (changement de pipeline, de prompt, de modèle ou de format).
 */
export declare const NO_SERIES_MEMORY_VERSION = "no-series-memory:v2";
export declare const memoryVersionResponseSchema: z.ZodObject<{
    memoryVersion: z.ZodString;
}, z.core.$strip>;
export type MemoryVersionResponse = z.infer<typeof memoryVersionResponseSchema>;
/**
 * En-tête HTTP qui porte la clé Anthropic de l'utilisateur (« apportez votre clé ») sur `POST /pages/translate` :
 * l'API s'en sert pour cette seule requête, ne la stocke pas et ne la journalise pas.
 */
export declare const ANTHROPIC_KEY_HEADER = "X-Anthropic-Key";
/** Forme d'une clé d'API Anthropic (`sk-ant-…`) : contrôle de forme seulement, c'est Anthropic qui dit si elle est valable. */
export declare const anthropicKeySchema: z.ZodString;
export declare const isAnthropicKeyFormat: (value: unknown) => value is string;
/** Clé masquée pour l'affichage (`sk-ant-…AbCd`) : jamais la clé entière à l'écran. */
export declare const maskAnthropicKey: (key: string) => string;
export declare const translatePageResponseSchema: z.ZodObject<{
    jobId: z.ZodString;
    source: z.ZodEnum<{
        plan: "plan";
        credit: "credit";
        "own-key": "own-key";
    }>;
    bubbles: z.ZodArray<z.ZodObject<{
        bbox: z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            w: z.ZodNumber;
            h: z.ZodNumber;
        }, z.core.$strip>;
        textBox: z.ZodOptional<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            w: z.ZodNumber;
            h: z.ZodNumber;
        }, z.core.$strip>>;
        kind: z.ZodOptional<z.ZodEnum<{
            sfx: "sfx";
            narration: "narration";
            bubble: "bubble";
            free_text: "free_text";
        }>>;
        shape: z.ZodOptional<z.ZodEnum<{
            oval: "oval";
            rect: "rect";
            jagged: "jagged";
            cloud: "cloud";
            none: "none";
        }>>;
        voice: z.ZodOptional<z.ZodEnum<{
            thought: "thought";
            shout: "shout";
            normal: "normal";
            whisper: "whisper";
            robotic: "robotic";
            demonic: "demonic";
            sign: "sign";
        }>>;
        fill: z.ZodOptional<z.ZodString>;
        ink: z.ZodOptional<z.ZodString>;
        orientation: z.ZodOptional<z.ZodEnum<{
            horizontal: "horizontal";
            vertical: "vertical";
        }>>;
        polygon: z.ZodOptional<z.ZodArray<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
        }, z.core.$strip>>>;
        style: z.ZodOptional<z.ZodEnum<{
            speech: "speech";
            thought: "thought";
            shout: "shout";
            sfx: "sfx";
            narration: "narration";
        }>>;
        sourceText: z.ZodString;
        translatedText: z.ZodString;
        status: z.ZodOptional<z.ZodEnum<{
            translated: "translated";
            untranslated: "untranslated";
        }>>;
    }, z.core.$strip>>;
    quota: z.ZodObject<{
        plan: z.ZodEnum<{
            free: "free";
            monthly: "monthly";
            annual: "annual";
        }>;
        pagesPerPeriod: z.ZodNumber;
        pagesUsed: z.ZodNumber;
        pagesRemaining: z.ZodNumber;
        credits: z.ZodNumber;
        periodStart: z.ZodString;
        periodEnd: z.ZodString;
    }, z.core.$strip>;
    memoryVersion: z.ZodString;
    translated: z.ZodOptional<z.ZodBoolean>;
    sourceLang: z.ZodOptional<z.ZodEnum<{
        fr: "fr";
        en: "en";
        ja: "ja";
        ko: "ko";
        zh: "zh";
    }>>;
    warnings: z.ZodOptional<z.ZodArray<z.ZodObject<{
        bubbleIndex: z.ZodNumber;
        term: z.ZodString;
        expected: z.ZodString;
        locked: z.ZodBoolean;
        resolution: z.ZodEnum<{
            warned: "warned";
            retranslated: "retranslated";
            replaced: "replaced";
            unresolved: "unresolved";
        }>;
    }, z.core.$strip>>>;
}, z.core.$strip>;
export type TranslatePageResponse = z.infer<typeof translatePageResponseSchema>;
