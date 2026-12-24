/** Plages d'un masque : plage `i` = pixels `x0[i]` (inclus) à `x1[i]` (exclu) de la ligne `y[i]`, dans la composante `label[i]`. */
export interface Runs {
    count: number;
    y: Int32Array;
    x0: Int32Array;
    x1: Int32Array;
    label: Int32Array;
}
/** Plages de `mask` et leur composante (4 voisins). L'étiquette est l'indice d'une plage de la composante. */
export declare function labelRuns(mask: Uint8Array, w: number, h: number): Runs;
