import type { ImageMimeType } from '@manga/shared';
export interface ImageSize {
    width: number;
    height: number;
}
/** Dimensions lues dans l'en-tête de l'image (sans la décoder). `undefined` si illisible. */
export declare function readImageSize(bytes: Buffer, mimeType: ImageMimeType): ImageSize | undefined;
