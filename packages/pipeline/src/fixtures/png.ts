/** Lit largeur/hauteur dans l'en-tête IHDR d'un PNG. */
export function pngSize(png: Uint8Array): { width: number; height: number } {
  const b = Buffer.from(png.buffer, png.byteOffset, png.byteLength);
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47) throw new Error('PNG invalide');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}
