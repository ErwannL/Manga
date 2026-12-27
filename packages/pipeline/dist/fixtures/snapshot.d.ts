import type { Lang } from '../langs.js';
import type { CostReport, Page, PipelineResult, TargetLang, TranslationPipeline } from '../types.js';
export interface TruthBubble {
    text: string;
    cx: number;
    cy: number;
    rx: number;
    ry: number;
}
export interface TruthPage {
    name: string;
    sourceLang: Lang;
    width: number;
    height: number;
    bubbles: TruthBubble[];
}
/** Vérité terrain (texte attendu par bulle et par langue source), dérivée des définitions de pages. */
export declare function fixtureTruth(): TruthPage[];
export interface OverlayTruth {
    name: string;
    sourceLang: Lang;
    width: number;
    height: number;
    style: 'thought';
    text: string;
    expectedFr: string;
    literalFr: string;
    bbox: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
    /** Contour de la bulle en pixels. */
    polygon: Array<{
        x: number;
        y: number;
    }>;
}
/** Vérité terrain des pages de qualité d'affichage (contour de la bulle, texte source, traduction attendue). */
export declare function overlayFixtureTruth(): OverlayTruth[];
export declare function writeFixtureTruth(fixturesDir: string): Promise<void>;
export interface LoadedFixture {
    truth: TruthPage;
    page: Page;
}
/** Charge les fixtures (dans l'ordre de `pages.json`, ou de `names` si fourni). */
export declare function loadFixtures(fixturesDir: string, names?: string[]): Promise<LoadedFixture[]>;
export declare function loadFixturePages(fixturesDir: string, names?: string[]): Promise<Page[]>;
/** Similarité 0..1 (1 − distance d'édition normalisée) après NFKC, minuscules, sans espaces. */
export declare function textSimilarity(expected: string, actual: string): number;
export interface BubbleEvaluation {
    expectedIndex: number;
    expected: string;
    /** Bulle détectée la plus proche du centre attendu (absente si rien n'a été détecté pour cette bulle). */
    bubbleId: string | null;
    ocr: string;
    similarity: number;
}
/** Apparie chaque bulle attendue à la bulle détectée la plus proche (appariement glouton, un-pour-un). */
export declare function evaluatePage(truth: TruthPage, result: PipelineResult): BubbleEvaluation[];
/** Cumule les coûts rapportés par les adaptateurs ; `take()` renvoie ceux de la page en cours. */
export declare class CostMeter {
    private pending;
    private total;
    readonly onCost: (report: CostReport) => void;
    get totalMicroEur(): number;
    take(): CostReport[];
}
export interface PageUsage {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    costMicroEur: number;
}
/** Résultat sérialisable : sans octets d'image. */
export declare function toSnapshot(result: PipelineResult, name: string): Record<string, unknown>;
export interface SnapshotOptions {
    fixturesDir: string;
    resultsDir: string;
    pipeline: TranslationPipeline;
    targetLang: TargetLang;
    /** Suffixe du fichier de résultats (ex. `fake`, `anthropic`). */
    label: string;
    /** Sous-ensemble de pages (noms de `pages.json`) ; défaut : toutes. */
    pages?: string[];
    /** Plafond de coût cumulé : on s'arrête avant la page suivante dès qu'il est dépassé. */
    maxCostMicroEur?: number;
    /** Compteur branché sur `onCost` du pipeline (sans lui, les coûts valent 0). */
    meter?: CostMeter;
}
export interface SnapshotReport {
    file: string;
    totals: PageUsage & {
        pages: number;
        meanSimilarity: number;
    };
    skipped: string[];
    error?: string;
}
/**
 * Passe les fixtures dans le pipeline page par page (contexte de chapitre propagé), puis sauvegarde
 * `results/<label>-<lang>.json` : bulles détectées, OCR vs attendu, traduction, tokens et coût par page, total.
 * Une erreur de page n'efface pas les pages déjà traitées : elle est consignée et le run s'arrête.
 */
export declare function runSnapshot(options: SnapshotOptions): Promise<SnapshotReport>;
