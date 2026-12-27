import { z } from 'zod';
import type { BubbleStyle, TextKind, Voice } from '@manga/shared';
import type { Bubble, BubbleDetector, OcrEngine, OcrResult, Page, StageOptions } from '../types.js';
import { type AnthropicAdapterOptions } from './anthropic-common.js';
import { type Size } from './vision-size.js';
/**
 * Une région sous sa forme canonique (après `normalizeVisionRaw`) : coordonnées ramenées entre 0 et 1, `bbox` = boîte de
 * la bulle, `textBox` = boîte serrée du texte.
 */
declare const regionSchema: z.ZodObject<{
    id: z.ZodCatch<z.ZodOptional<z.ZodCoercedString<unknown>>>;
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
    polygon: z.ZodCatch<z.ZodOptional<z.ZodArray<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
    }, z.core.$strip>>>>;
    style: z.ZodCatch<z.ZodPreprocess<z.ZodOptional<z.ZodEnum<{
        speech: "speech";
        thought: "thought";
        shout: "shout";
        sfx: "sfx";
        narration: "narration";
    }>>, unknown>>;
    kind: z.ZodCatch<z.ZodPreprocess<z.ZodOptional<z.ZodEnum<{
        sfx: "sfx";
        narration: "narration";
        bubble: "bubble";
        free_text: "free_text";
    }>>, unknown>>;
    shape: z.ZodCatch<z.ZodPreprocess<z.ZodOptional<z.ZodEnum<{
        oval: "oval";
        rect: "rect";
        jagged: "jagged";
        cloud: "cloud";
        none: "none";
    }>>, unknown>>;
    voice: z.ZodCatch<z.ZodPreprocess<z.ZodOptional<z.ZodEnum<{
        thought: "thought";
        shout: "shout";
        normal: "normal";
        whisper: "whisper";
        robotic: "robotic";
        demonic: "demonic";
        sign: "sign";
    }>>, unknown>>;
    fill: z.ZodCatch<z.ZodOptional<z.ZodString>>;
    ink: z.ZodCatch<z.ZodOptional<z.ZodString>>;
    orientation: z.ZodCatch<z.ZodPreprocess<z.ZodOptional<z.ZodEnum<{
        horizontal: "horizontal";
        vertical: "vertical";
    }>>, unknown>>;
    text: z.ZodUnion<readonly [z.ZodString, z.ZodPipe<z.ZodNumber, z.ZodTransform<string, number>>]>;
    lang: z.ZodPipe<z.ZodOptional<z.ZodUnknown>, z.ZodTransform<string, unknown>>;
    confidence: z.ZodCatch<z.ZodNumber>;
}, z.core.$strip>;
export interface VisionOutput {
    bubbles: Array<z.infer<typeof regionSchema> & {
        id: string;
    }>;
}
/**
 * Lit la sortie du modèle région par région : une région inexploitable (sans texte ou sans boîte) est laissée de côté sans perdre les
 * autres, un identifiant absent ou répété est remplacé. Aucune région exploitable alors qu'il y en avait : `PipelineOutputError`.
 */
export declare function readVisionOutput(raw: unknown, frame?: Size): VisionOutput;
/** Style historique déduit de la nature et de la voix (les clients qui ne lisent que `style` restent corrects). */
export declare function legacyStyle(kind: TextKind | undefined, voice: Voice | undefined): BubbleStyle;
/**
 * Accepte la forme compacte du prompt (`regions`, `box`, `text_box`, `dir`, `conf`, boîtes en tableaux) comme l'ancienne
 * forme (`bubbles`, `bbox` objets, `style`) et la ramène à la forme canonique de `regionSchema`.
 * `frame` : taille de l'image vue par le modèle, à laquelle se rapportent les coordonnées en pixels.
 */
export declare function normalizeVisionRaw(raw: unknown, frame?: Size): unknown;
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
    private params;
    detect(page: Page, options?: StageOptions): Promise<Bubble[]>;
    recognize(page: Page, bubbles: Bubble[], options?: StageOptions): Promise<OcrResult[]>;
}
export {};
