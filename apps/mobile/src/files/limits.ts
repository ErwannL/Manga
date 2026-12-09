/** Limites de lecture des fichiers de l'utilisateur (CBZ, ZIP, PDF, images). Tout est lu en local dans le navigateur. */
export interface FileLimits {
  /** Pages maximum par fichier ouvert. */
  maxPages: number;
  /** Taille maximale du fichier (ou de l'ensemble des images choisies), en octets. */
  maxFileBytes: number;
  /** Total décompressé maximal des images d'une archive : protège d'une « bombe » ZIP. */
  maxUncompressedBytes: number;
  /** Taille décompressée maximale d'une seule image d'archive. */
  maxEntryBytes: number;
}

export const DEFAULT_FILE_LIMITS: FileLimits = {
  maxPages: 300,
  maxFileBytes: 500 * 1024 * 1024,
  maxUncompressedBytes: 1024 * 1024 * 1024,
  maxEntryBytes: 64 * 1024 * 1024,
};
