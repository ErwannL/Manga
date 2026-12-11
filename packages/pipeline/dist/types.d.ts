import type { BubbleShape, BubbleStyle, ReadingMode, TextKind, TextOrientation, Voice } from '@manga/shared';
import type { Lang, TargetLanguageCode } from './langs.js';
export type { BubbleStyle, BubbleShape, TextKind, TextOrientation, Voice };
export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
/** Une page : octets de l'image + dimensions en pixels. */
export interface Page {
    /** Position de la page dans le chapitre (0 = première). */
    index: number;
    image: Uint8Array;
    mediaType: ImageMediaType;
    width: number;
    height: number;
    /** Langue source connue (indice) ; sinon l'OCR la détecte. */
    sourceLang?: Lang;
    /** Présent quand la page est une tranche d'une bande verticale (webtoon) : le modèle sait que les bords haut/bas peuvent couper une bulle. */
    tile?: {
        index: number;
        count: number;
    };
}
/** Boîte englobante en pixels, origine en haut à gauche. */
export interface BBox {
    x: number;
    y: number;
    width: number;
    height: number;
}
export interface Point {
    x: number;
    y: number;
}
export interface Bubble {
    id: string;
    bbox: BBox;
    /** Contour précis de la bulle, si le détecteur le fournit. */
    polygon?: Point[];
    /** Nature de la bulle (dialogue, pensée, cri, onomatopée, narration), renseignée par le modèle vision ; absente = dialogue. */
    style?: BubbleStyle;
    /** Boîte serrée du texte d'origine (pixels) : zone à effacer. Absente : le nettoyage la déduit des pixels de `bbox`. */
    textBox?: BBox;
    kind?: TextKind;
    shape?: BubbleShape;
    /** Voix du texte (cri, murmure, robot, démon, pensée, panneau) : pilote le style du lettrage. */
    voice?: Voice;
    /** Couleur de fond de la bulle et de l'encre d'origine (`#rrggbb`), vues par le modèle. */
    fill?: string;
    ink?: string;
    orientation?: TextOrientation;
    /** Confiance de détection 0..1. */
    confidence?: number;
    /** Rang de lecture (0 = premier), renseigné par le pipeline. */
    readingOrder: number;
}
/** Correction appliquée au texte lu : un passage rapproché d'un terme du glossaire de la série (confusion d'OCR). */
export interface OcrCorrection {
    /** Passage lu par l'OCR. */
    from: string;
    /** Terme source du glossaire qui le remplace dans `text`. */
    to: string;
    reason: 'glossary';
}
export interface OcrResult {
    bubbleId: string;
    /** Texte lu, après d'éventuelles corrections (`corrections`). */
    text: string;
    sourceLang: Lang;
    /**
     * Langue réellement détectée pour cette région (étiquette BCP-47 principale, ex. `es`), pour comparer à la langue cible région par
     * région et pour les langues hors liste (acceptées : la page n'échoue pas). `und` = indéterminée.
     */
    detectedLang?: string;
    /** 0..1 */
    confidence: number;
    /** Corrections post-OCR appliquées à `text` (absent = texte tel que lu). */
    corrections?: OcrCorrection[];
}
/** `translated` : traduction du modèle ; `untranslated` : bulle absente ou invalide dans la sortie du modèle, `text` = texte d'origine. */
export type TranslationStatus = 'translated' | 'untranslated';
export interface Translation {
    bubbleId: string;
    text: string;
    targetLang: TargetLang;
    /** Absent = `translated`. */
    status?: TranslationStatus;
}
export type TargetLang = TargetLanguageCode;
/** Page déjà traduite, transmise comme contexte aux pages suivantes. */
export interface TranslatedPage {
    pageIndex: number;
    /** Dans l'ordre de lecture. */
    entries: Array<{
        source: string;
        translation: string;
        sourceLang: Lang;
    }>;
}
export interface SeriesMemoryEntry {
    /** Terme ou nom source (ex. nom de personnage). */
    source: string;
    /** Rendu à utiliser dans la langue cible. */
    target: string;
    note?: string;
}
/** Avertissement de cohérence remonté par la mémoire de série après traduction. */
export interface SeriesWarning {
    /** Bulle concernée. */
    itemId: string;
    /** Terme source du glossaire. */
    term: string;
    /** Traduction imposée. */
    expected: string;
    locked: boolean;
    /** `warned` : laissé tel quel ; `retranslated` / `replaced` : corrigé ; `unresolved` : verrouillé mais non corrigé. */
    resolution: 'warned' | 'retranslated' | 'replaced' | 'unresolved';
}
export interface SeriesEnforceInput {
    targetLang: TargetLang;
    /** `id` = identifiant de bulle. */
    items: Array<{
        id: string;
        source: string;
        target: string;
    }>;
    /** Re-traduit les bulles désignées en imposant les termes donnés. */
    retranslate?: (ids: string[], hints: SeriesMemoryEntry[]) => Promise<Array<{
        id: string;
        text: string;
    }>>;
}
/** Hook de mémoire de série (glossaire, noms, ton), implémenté par `@manga/series-memory`. */
export interface SeriesMemory {
    recall(query: {
        sourceLang: Lang;
        targetLang: TargetLang;
        texts: string[];
    }): Promise<SeriesMemoryEntry[]>;
    /** Tous les termes sources connus (glossaire, noms) : sert à corriger les confusions d'OCR proches d'un terme (`recall` ne rend que les termes présents à l'identique). */
    sourceTerms?(): Promise<string[]>;
    remember?(entries: SeriesMemoryEntry[]): Promise<void>;
    /** Vérifie les traductions d'une page contre le glossaire et corrige les termes verrouillés. */
    enforce?(input: SeriesEnforceInput): Promise<{
        items: Array<{
            id: string;
            target: string;
        }>;
        warnings: SeriesWarning[];
    }>;
}
export interface ChapterContext {
    chapterId?: string;
    targetLang: TargetLang;
    /** Pages précédentes déjà traduites, de la plus ancienne à la plus récente. */
    previousPages: TranslatedPage[];
    series?: SeriesMemory;
    /** Sens de lecture demandé (`auto` ou absent : déduit de la langue et des proportions de la page). */
    readingMode?: ReadingMode;
    /** Saute l'étape de traduction (mode éco : le client traduit sur l'appareil) : les bulles sont rendues `untranslated`. */
    skipTranslation?: boolean;
    /** Annule le traitement en cours : propagé à chaque étape puis jusqu'à l'appel fournisseur. */
    signal?: AbortSignal;
}
/** Options transmises à chaque étape du pipeline. */
export interface StageOptions {
    signal?: AbortSignal;
}
export interface TranslateRequest {
    page: Page;
    /** Dans l'ordre de lecture. */
    items: Array<{
        bubbleId: string;
        text: string;
        sourceLang: Lang;
        style?: BubbleStyle;
        voice?: Voice;
    }>;
    context: ChapterContext;
}
export interface PipelineResult {
    pageIndex: number;
    /** Triées dans l'ordre de lecture. */
    bubbles: Bubble[];
    ocr: OcrResult[];
    translations: Translation[];
    /** Page nettoyée puis lettrée (identique à l'entrée avec les étapes no-op de la v1). */
    output: Page;
    /** Écarts de cohérence détectés par la mémoire de série (absent sans mémoire de série). */
    warnings?: SeriesWarning[];
}
/** Rapport de coût d'un appel fournisseur, compatible avec `AiCostService.record` (hors `userId`). */
export interface CostReport {
    provider: string;
    model: string;
    inputUnits: number;
    outputUnits: number;
    /** Micro-euros (1 EUR = 1 000 000), entier. */
    costMicroEur: number;
}
export type OnCost = (report: CostReport) => void | Promise<void>;
export interface BubbleDetector {
    detect(page: Page, options?: StageOptions): Promise<Bubble[]>;
}
export interface OcrEngine {
    recognize(page: Page, bubbles: Bubble[], options?: StageOptions): Promise<OcrResult[]>;
}
export interface Translator {
    translate(request: TranslateRequest): Promise<Translation[]>;
}
export interface Cleaner {
    /** Efface le texte d'origine dans les bulles. */
    clean(page: Page, bubbles: Bubble[], options?: StageOptions): Promise<Page>;
}
export interface Letterer {
    /** Insère les traductions dans les bulles. */
    letter(page: Page, placements: Array<{
        bubble: Bubble;
        translation: Translation;
    }>, options?: StageOptions): Promise<Page>;
}
export interface TranslationPipeline {
    processPage(page: Page, context: ChapterContext): Promise<PipelineResult>;
    /** Traite les pages dans l'ordre en propageant le contexte du chapitre. */
    processChapter(pages: Page[], options: Pick<ChapterContext, 'targetLang' | 'chapterId' | 'series' | 'signal' | 'readingMode'>): Promise<PipelineResult[]>;
}
