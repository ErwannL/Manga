import { z } from 'zod';
import { targetLanguageSchema } from './languages.js';
import { planIdSchema } from './plans.js';
import type { PlanId } from './plans.js';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z.string().min(10).max(128);

export const registerInputSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  /** Consentement explicite aux CGU : doit être exactement `true`. */
  acceptTerms: z.literal(true),
});
export type RegisterInput = z.infer<typeof registerInputSchema>;

export const loginInputSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginInputSchema>;

export const deleteAccountInputSchema = z.object({
  password: z.string().min(1).max(128),
});

/** Paiement : le client ne choisit que le TYPE d'achat (et l'identifiant du pack) ; jamais un prix ni une quantité. */
export const checkoutInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('monthly') }).strict(),
  z.object({ kind: z.literal('annual') }).strict(),
  z.object({ kind: z.literal('credits'), pack: z.string().min(1).max(64) }).strict(),
]);
export type CheckoutInput = z.infer<typeof checkoutInputSchema>;

/** Réponse de `GET /billing/status`. */
export interface BillingStatus {
  plan: PlanId;
  credits: number;
  subscription: { status: string; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean } | null;
  /** Vrai si un client Stripe existe (portail disponible). */
  canManage: boolean;
  /** Ce qui est réellement achetable avec la configuration courante. */
  available: { monthly: boolean; annual: boolean; credits: string[] };
}

export const userPublicSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  plan: planIdSchema,
  credits: z.number().int().nonnegative(),
  createdAt: z.string(),
});
export type UserPublic = z.infer<typeof userPublicSchema>;

export const quotaStatusSchema = z.object({
  plan: planIdSchema,
  pagesPerPeriod: z.number().int(),
  pagesUsed: z.number().int(),
  pagesRemaining: z.number().int(),
  credits: z.number().int(),
  periodStart: z.string(),
  periodEnd: z.string(),
});
export type QuotaStatus = z.infer<typeof quotaStatusSchema>;

export const LANGS = ['ja', 'ko', 'zh', 'en', 'fr'] as const;
export const translateInputSchema = z.object({
  sourceLang: z.enum(LANGS),
  targetLang: targetLanguageSchema,
});
export type TranslateInput = z.infer<typeof translateInputSchema>;

export const aiCostLogSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  provider: z.string().min(1).max(64),
  model: z.string().min(1).max(128),
  inputUnits: z.number().int().nonnegative(),
  outputUnits: z.number().int().nonnegative(),
  /** Coût en micro-euros (1 EUR = 1 000 000). Entier pour éviter les flottants. */
  costMicroEur: z.number().int().nonnegative(),
  createdAt: z.string(),
});
export type AiCostLog = z.infer<typeof aiCostLogSchema>;

/** Jeton Bearer (extension) : même mécanisme que les sessions, renvoyé dans le corps. */
export const tokenResponseSchema = z.object({
  token: z.string().min(1),
  expiresAt: z.string(),
  user: userPublicSchema,
});
export type TokenResponse = z.infer<typeof tokenResponseSchema>;

export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];
/** Taille maximale de l'image décodée : 8 Mo. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** Longueur maximale de la chaîne base64 correspondante. */
export const MAX_IMAGE_BASE64_LENGTH = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;

/**
 * Sens de lecture choisi par l'utilisateur (réglage « Sens de lecture ») : `auto` déduit du format (langue source,
 * proportions), `manga` droite→gauche puis haut→bas, `webtoon` haut→bas, `comics` gauche→droite puis haut→bas.
 */
export const READING_MODES = ['auto', 'manga', 'webtoon', 'comics'] as const;
export const readingModeSchema = z.enum(READING_MODES);
export type ReadingMode = z.infer<typeof readingModeSchema>;

/**
 * Nombre maximal de tranches d'une bande verticale (webtoon) : une bande = au plus ce nombre d'appels, donc de pages
 * décomptées du quota (1 page par tranche, voir docs/formats.md). PROVISOIRE.
 */
export const MAX_STRIP_TILES = 12;

/**
 * DÉCISION PROVISOIRE (à confirmer par Fable) : « Mode éco (sur l'appareil) ».
 * Quand le client demande `translate: false`, le serveur détecte les bulles et lit le texte (OCR) mais n'appelle PAS
 * l'étape de traduction : celle-ci est faite sur l'appareil. Facteur appliqué au coût IA de l'étape de traduction :
 * 0 (aucun appel fournisseur, donc aucun coût de traduction ; le journal des coûts enregistre une ligne à 0).
 * Quota : la détection et l'OCR restent à la charge du serveur, une page éco décompte donc `ECO_QUOTA_PAGES` page
 * (le quota est un entier de pages, sans fraction). Les crédits suivent la même règle.
 */
export const ECO_PAGE_COST_FACTOR = 0;
export const ECO_QUOTA_PAGES = 1;

export const translatePageRequestSchema = z
  .object({
  image: z.object({
    mimeType: z.enum(IMAGE_MIME_TYPES),
    /** Contenu base64 brut (sans préfixe `data:`). */
    data: z
      .string()
      .min(1)
      .max(MAX_IMAGE_BASE64_LENGTH)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'base64 invalide'),
  }),
  sourceLang: z.enum(LANGS).default('ja'),
  /** Dimensions de l'image d'origine quand le client l'a réduite avant l'envoi (informatif : les bulles restent relatives). */
  originalSize: z.object({ width: z.number().int().min(1).max(65_535), height: z.number().int().min(1).max(65_535) }).optional(),
  /** Langue cible (liste fermée). Absente : la langue préférée du compte est utilisée. */
  targetLang: targetLanguageSchema.optional(),
  /** Série (mémoire de série : personnages, glossaire, expressions) à appliquer ; doit appartenir à l'utilisateur. */
  seriesId: z.string().uuid().optional(),
  /** Chapitre en cours : les pages déjà traduites du chapitre servent de contexte aux suivantes. */
  chapterId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[\w.:-]+$/, 'identifiant de chapitre invalide')
    .optional(),
  /** Sens de lecture ; absent = `auto` (déduit de la langue source et des proportions de l'image). */
  readingMode: readingModeSchema.optional(),
  /**
   * `false` : mode éco, le serveur renvoie les bulles et le texte source sans les traduire (le client traduit sur
   * l'appareil). Défaut `true`. Voir `ECO_PAGE_COST_FACTOR`.
   */
  translate: z.boolean().default(true),
  /** Rang (0-based) de cette tranche dans une bande verticale découpée par le client ; va avec `tileCount`. */
  tileIndex: z.number().int().min(0).max(MAX_STRIP_TILES - 1).optional(),
  /** Nombre total de tranches de la bande (2..MAX_STRIP_TILES) ; chaque tranche est un appel et une page de quota. */
  tileCount: z.number().int().min(2).max(MAX_STRIP_TILES).optional(),
  })
  .refine((v) => (v.tileIndex === undefined) === (v.tileCount === undefined), {
    message: 'tileIndex et tileCount vont ensemble',
    path: ['tileCount'],
  })
  .refine((v) => v.tileIndex === undefined || v.tileCount === undefined || v.tileIndex < v.tileCount, {
    message: 'tileIndex doit être inférieur à tileCount',
    path: ['tileIndex'],
  });
export type TranslatePageRequest = z.input<typeof translatePageRequestSchema>;

/** Boîte relative à l'image (0..1, origine en haut à gauche). */
export const bboxSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
});
export type BBox = z.infer<typeof bboxSchema>;

/** Nature d'une bulle : pilote la police, la casse et l'italique du lettrage. */
export const BUBBLE_STYLES = ['speech', 'thought', 'shout', 'sfx', 'narration'] as const;
export const bubbleStyleSchema = z.enum(BUBBLE_STYLES);
export type BubbleStyle = z.infer<typeof bubbleStyleSchema>;

/** Point relatif à l'image (0..1). */
export const pointSchema = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });
export type Point = z.infer<typeof pointSchema>;

/** Nature de la zone de texte : bulle, bandeau de narration, onomatopée dessinée ou texte libre sur le dessin. */
export const TEXT_KINDS = ['bubble', 'narration', 'sfx', 'free_text'] as const;
export const textKindSchema = z.enum(TEXT_KINDS);
export type TextKind = z.infer<typeof textKindSchema>;

/** Forme du contour de la bulle. */
export const BUBBLE_SHAPES = ['oval', 'rect', 'jagged', 'cloud', 'none'] as const;
export const bubbleShapeSchema = z.enum(BUBBLE_SHAPES);
export type BubbleShape = z.infer<typeof bubbleShapeSchema>;

/** Voix du texte : pilote police, taille, couleurs et contour du lettrage. */
export const VOICES = ['normal', 'shout', 'whisper', 'robotic', 'demonic', 'thought', 'sign'] as const;
export const voiceSchema = z.enum(VOICES);
export type Voice = z.infer<typeof voiceSchema>;

export const TEXT_ORIENTATIONS = ['horizontal', 'vertical'] as const;
export const textOrientationSchema = z.enum(TEXT_ORIENTATIONS);
export type TextOrientation = z.infer<typeof textOrientationSchema>;

/** Couleur CSS hexadécimale `#rrggbb`. */
export const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const bubbleSchema = z.object({
  /** Boîte de la bulle (ou de la zone de texte quand il n'y a pas de bulle). */
  bbox: bboxSchema,
  /** Boîte SERRÉE du texte d'origine (relative à l'image) : zone à effacer, plus petite que `bbox`. Absent : déduite de `bbox`. */
  textBox: bboxSchema.optional(),
  kind: textKindSchema.optional(),
  shape: bubbleShapeSchema.optional(),
  /** Voix du texte (absent : normale). */
  voice: voiceSchema.optional(),
  /** Couleur de fond de la bulle et couleur de l'encre d'origine, telles que vues par le modèle. */
  fill: hexColorSchema.optional(),
  ink: hexColorSchema.optional(),
  orientation: textOrientationSchema.optional(),
  /** Contour de la bulle (relatif à l'image), si le détecteur le fournit ; sinon le lettrage utilise l'ellipse inscrite dans `bbox`. */
  polygon: z.array(pointSchema).min(3).max(256).optional(),
  /** Absent : bulle de dialogue ordinaire. */
  style: bubbleStyleSchema.optional(),
  sourceText: z.string(),
  /** Pour une bulle `untranslated`, texte d'origine conservé. */
  translatedText: z.string(),
  /** Absent : traduite. `untranslated` : le modèle n'a pas fourni de traduction exploitable pour cette bulle. */
  status: z.enum(['translated', 'untranslated']).optional(),
});
export type Bubble = z.infer<typeof bubbleSchema>;

/** Écart de cohérence avec la mémoire de série (terme du glossaire non respecté ou corrigé). */
export const seriesWarningSchema = z.object({
  /** Indice de la bulle concernée dans `bubbles`. */
  bubbleIndex: z.number().int().nonnegative(),
  term: z.string(),
  expected: z.string(),
  locked: z.boolean(),
  resolution: z.enum(['warned', 'retranslated', 'replaced', 'unresolved']),
});
export type SeriesWarningDto = z.infer<typeof seriesWarningSchema>;

/**
 * Valeur de `memoryVersion` quand la traduction n'utilise aucune série (pas de `seriesId`) : constante fixe.
 * Elle est aussi mêlée à l'empreinte calculée avec une série : incrémenter le suffixe invalide donc tous les
 * caches clients, avec ou sans série (changement de pipeline, de prompt, de modèle ou de format).
 */
export const NO_SERIES_MEMORY_VERSION = 'no-series-memory:v2';

export const memoryVersionResponseSchema = z.object({
  /** Empreinte SHA-256 (hex) de la mémoire de la série : change dès qu'un personnage, un terme ou une expression change. */
  memoryVersion: z.string().min(1),
});
export type MemoryVersionResponse = z.infer<typeof memoryVersionResponseSchema>;

/**
 * En-tête HTTP qui porte la clé Anthropic de l'utilisateur (« apportez votre clé ») sur `POST /pages/translate` :
 * l'API s'en sert pour cette seule requête, ne la stocke pas et ne la journalise pas.
 */
export const ANTHROPIC_KEY_HEADER = 'X-Anthropic-Key';

/** Forme d'une clé d'API Anthropic (`sk-ant-…`) : contrôle de forme seulement, c'est Anthropic qui dit si elle est valable. */
export const anthropicKeySchema = z
  .string()
  .trim()
  .regex(/^sk-ant-[A-Za-z0-9_-]{20,250}$/);

export const isAnthropicKeyFormat = (value: unknown): value is string => anthropicKeySchema.safeParse(value).success;

/** Clé masquée pour l'affichage (`sk-ant-…AbCd`) : jamais la clé entière à l'écran. */
export const maskAnthropicKey = (key: string): string => `sk-ant-…${key.trim().slice(-4)}`;

export const translatePageResponseSchema = z.object({
  jobId: z.string(),
  /** Origine de la page : quota du plan, crédit acheté, ou clé Anthropic de l'utilisateur (`own-key` : rien n'est décompté). */
  source: z.enum(['plan', 'credit', 'own-key']),
  bubbles: z.array(bubbleSchema),
  quota: quotaStatusSchema,
  /**
   * Empreinte de la mémoire de série utilisée pour cette traduction (SHA-256 hex), ou `NO_SERIES_MEMORY_VERSION`
   * sans `seriesId`. Sert de composante de clé aux caches clients.
   */
  memoryVersion: z.string().min(1),
  /** `false` en mode éco : `translatedText` reprend le texte source (bulles `untranslated`), à traduire côté client. */
  translated: z.boolean().optional(),
  /** Langue dominante lue par l'OCR (mode éco : sert au client à choisir la paire de langues locale). */
  sourceLang: z.enum(LANGS).optional(),
  /** Présent uniquement quand `seriesId` est fourni. */
  warnings: z.array(seriesWarningSchema).optional(),
});
export type TranslatePageResponse = z.infer<typeof translatePageResponseSchema>;
