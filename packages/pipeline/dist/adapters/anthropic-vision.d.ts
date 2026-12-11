import { z } from 'zod';
import type { BubbleStyle, TextKind, Voice } from '@manga/shared';
import type { Bubble, BubbleDetector, OcrEngine, OcrResult, Page, StageOptions } from '../types.js';
import { type AnthropicAdapterOptions } from './anthropic-common.js';
/**
 * Coordonnées normalisées (0..1) : indépendantes de la résolution réellement vue par le modèle.
 * Forme canonique après `normalizeVisionRaw` : `bbox` = boîte de la bulle, `textBox` = boîte serrée du texte.
 */
export declare const visionOutputSchema: z.ZodObject<{
    bubbles: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        bbox: z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strip>;
        textBox: z.ZodCatch<z.ZodOptional<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strip>>>;
        polygon: z.ZodOptional<z.ZodArray<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
        }, z.core.$strip>>>;
        style: z.ZodCatch<z.ZodOptional<z.ZodEnum<{
            speech: "speech";
            thought: "thought";
            shout: "shout";
            sfx: "sfx";
            narration: "narration";
        }>>>;
        kind: z.ZodCatch<z.ZodOptional<z.ZodEnum<{
            sfx: "sfx";
            narration: "narration";
            bubble: "bubble";
            free_text: "free_text";
        }>>>;
        shape: z.ZodCatch<z.ZodOptional<z.ZodEnum<{
            oval: "oval";
            rect: "rect";
            jagged: "jagged";
            cloud: "cloud";
            none: "none";
        }>>>;
        voice: z.ZodCatch<z.ZodOptional<z.ZodEnum<{
            thought: "thought";
            shout: "shout";
            normal: "normal";
            whisper: "whisper";
            robotic: "robotic";
            demonic: "demonic";
            sign: "sign";
        }>>>;
        fill: z.ZodCatch<z.ZodOptional<z.ZodString>>;
        ink: z.ZodCatch<z.ZodOptional<z.ZodString>>;
        orientation: z.ZodCatch<z.ZodOptional<z.ZodEnum<{
            horizontal: "horizontal";
            vertical: "vertical";
        }>>>;
        text: z.ZodString;
        lang: z.ZodPipe<z.ZodUnknown, z.ZodTransform<string, unknown>>;
        confidence: z.ZodNumber;
    }, z.core.$strip>>;
}, z.core.$strip>;
export type VisionOutput = z.infer<typeof visionOutputSchema>;
/** Style historique déduit de la nature et de la voix (les clients qui ne lisent que `style` restent corrects). */
export declare function legacyStyle(kind: TextKind | undefined, voice: Voice | undefined): BubbleStyle;
/**
 * Accepte la forme compacte du prompt (`regions`, `box`, `text_box`, `dir`, `conf`, boîtes en tableaux) comme l'ancienne
 * forme (`bubbles`, `bbox` objets, `style`) et la ramène à la forme canonique de `visionOutputSchema`.
 */
export declare function normalizeVisionRaw(raw: unknown): unknown;
/**
 * Détection + OCR en un seul appel vision. Implémente les deux interfaces ; le résultat est mis en
 * cache par page (WeakMap) pour que `detect` puis `recognize` ne coûtent qu'un appel.
 */
export declare class AnthropicVisionAdapter implements BubbleDetector, OcrEngine {
    private readonly options;
    private readonly model;
    private readonly pricing;
    private readonly cache;
    constructor(options: AnthropicAdapterOptions);
    private analyze;
    private callModel;
    /** `strict` : unique nouvel essai après une réponse illisible (rappel « JSON seul », périmètre réduit : max_tokens plus bas, sans polygones). */
    private params;
    detect(page: Page, options?: StageOptions): Promise<Bubble[]>;
    recognize(page: Page, bubbles: Bubble[], options?: StageOptions): Promise<OcrResult[]>;
}
