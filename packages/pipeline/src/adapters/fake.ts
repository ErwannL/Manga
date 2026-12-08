import { createHash } from 'node:crypto';
import type { Bubble, BubbleDetector, OcrEngine, OcrResult, Page, TranslateRequest, Translation, Translator } from '../types.js';

function digest(page: Page): string {
  return createHash('sha256').update(page.image).digest('hex');
}

/**
 * Détecteur factice : 2 à 4 bulles placées sur une grille, déterministes (dérivées du hash de l'image).
 * Les bulles sont renvoyées dans un ordre volontairement non trié pour exercer le tri de lecture.
 */
export class FakeBubbleDetector implements BubbleDetector {
  detect(page: Page): Promise<Bubble[]> {
    const hex = digest(page);
    const count = 2 + (parseInt(hex.slice(0, 2), 16) % 3);
    const cols = 2;
    const cellW = page.width / cols;
    const cellH = page.height / 2;
    const bubbles: Bubble[] = [];
    for (let i = 0; i < count; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      bubbles.push({
        id: `b${i + 1}`,
        bbox: {
          x: Math.round(col * cellW + cellW * 0.15),
          y: Math.round(row * cellH + cellH * 0.1),
          width: Math.round(cellW * 0.7),
          height: Math.round(cellH * 0.3),
        },
        readingOrder: 0,
      });
    }
    return Promise.resolve(bubbles.reverse());
  }
}

/** OCR factice : texte synthétique stable `[fake-ocr <hash> <bulle>]`. */
export class FakeOcrEngine implements OcrEngine {
  recognize(page: Page, bubbles: Bubble[]): Promise<OcrResult[]> {
    const short = digest(page).slice(0, 6);
    return Promise.resolve(
      bubbles.map((b) => ({
        bubbleId: b.id,
        text: `[fake-ocr ${short} ${b.id}]`,
        sourceLang: page.sourceLang ?? 'ja',
        confidence: 0.9,
      })),
    );
  }
}

/** Traducteur factice : préfixe la langue cible et le nombre de pages de contexte reçues. */
export class FakeTranslator implements Translator {
  translate(request: TranslateRequest): Promise<Translation[]> {
    const { targetLang, previousPages } = request.context;
    return Promise.resolve(
      request.items.map((item) => ({
        bubbleId: item.bubbleId,
        text: `[${targetLang}|ctx:${previousPages.length}] ${item.text}`,
        targetLang,
      })),
    );
  }
}
