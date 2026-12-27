import type { Lang } from './langs.js';
import { type ReadingDirection } from './reading-order.js';
import type { BubbleDetector, ChapterContext, Cleaner, Letterer, OcrEngine, Page, PipelineResult, SeriesMemory, Translation, Translator, TranslateRequest, TranslationPipeline } from './types.js';
export interface PipelineStages {
    detector: BubbleDetector;
    ocr: OcrEngine;
    translator: Translator;
    cleaner: Cleaner;
    letterer: Letterer;
}
export interface PipelineOptions {
    /** Langue supposée quand la page n'en déclare pas (détermine le sens de lecture initial). */
    defaultSourceLang?: Lang;
    /** Surcharge du sens de lecture par langue. */
    readingDirections?: Partial<Record<Lang, ReadingDirection>>;
    /** Mémoire de série par défaut, utilisée quand le contexte du chapitre n'en fournit pas. */
    series?: SeriesMemory;
}
/**
 * Traduction complète : toute région sans traduction exploitable (absente, invalide, doublon) est redemandée dans UN seul
 * appel groupé, limité à ces identifiants. Ce qui manque encore ensuite reste marqué `untranslated` (texte d'origine) :
 * jamais d'abandon silencieux. Une erreur du second appel laisse simplement les régions concernées non traduites.
 */
export declare function translateComplete(translator: Translator, request: TranslateRequest): Promise<Translation[]>;
/** Enchaîne détection → OCR → traduction → nettoyage → lettrage. */
export declare class StagedPipeline implements TranslationPipeline {
    private readonly stages;
    private readonly options;
    constructor(stages: PipelineStages, options?: PipelineOptions);
    processPage(page: Page, inputContext: ChapterContext): Promise<PipelineResult>;
    processChapter(pages: Page[], options: Pick<ChapterContext, 'targetLang' | 'chapterId' | 'series' | 'signal' | 'readingMode'>): Promise<PipelineResult[]>;
}
