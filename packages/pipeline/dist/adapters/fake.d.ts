import type { Bubble, BubbleDetector, OcrEngine, OcrResult, Page, TranslateRequest, Translation, Translator } from '../types.js';
/**
 * Détecteur factice : 2 à 4 bulles placées sur une grille, déterministes (dérivées du hash de l'image).
 * Les bulles sont renvoyées dans un ordre volontairement non trié pour exercer le tri de lecture.
 */
export declare class FakeBubbleDetector implements BubbleDetector {
    detect(page: Page): Promise<Bubble[]>;
}
/** OCR factice : texte synthétique stable `[fake-ocr <hash> <bulle>]`. */
export declare class FakeOcrEngine implements OcrEngine {
    recognize(page: Page, bubbles: Bubble[]): Promise<OcrResult[]>;
}
/** Traducteur factice : préfixe la langue cible et le nombre de pages de contexte reçues. */
export declare class FakeTranslator implements Translator {
    translate(request: TranslateRequest): Promise<Translation[]>;
}
