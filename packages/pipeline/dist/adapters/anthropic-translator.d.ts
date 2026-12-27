import { z } from 'zod';
import type { TranslateRequest, Translation, Translator } from '../types.js';
import { type AnthropicAdapterOptions } from './anthropic-common.js';
export declare const translationItemSchema: z.ZodObject<{
    bubbleId: z.ZodString;
    text: z.ZodString;
}, z.core.$strip>;
/** Les éléments sont validés un par un : un élément invalide ne doit pas faire perdre les autres (coût déjà payé). */
export declare const translationOutputSchema: z.ZodObject<{
    translations: z.ZodArray<z.ZodUnknown>;
}, z.core.$strip>;
export declare const TRANSLATOR_SYSTEM_PROMPT: string;
export declare class AnthropicTranslator implements Translator {
    private readonly options;
    private readonly model;
    private readonly pricing;
    constructor(options: AnthropicAdapterOptions);
    translate(request: TranslateRequest): Promise<Translation[]>;
}
