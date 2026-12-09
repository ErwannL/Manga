export type FileFormat = 'zip' | 'pdf' | 'rar' | 'image' | 'unknown';

const startsWith = (head: Uint8Array, sig: readonly number[]): boolean => sig.every((b, i) => head[i] === b);

/**
 * Reconnaît le format d'après les premiers octets (la signature l'emporte sur l'extension, souvent fausse),
 * puis l'extension en dernier recours. CBR/RAR sont reconnus pour afficher un message clair.
 */
export function detectFormat(head: Uint8Array, name: string, mime = ''): FileFormat {
  if (startsWith(head, [0x25, 0x50, 0x44, 0x46])) return 'pdf'; // %PDF
  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04]) || startsWith(head, [0x50, 0x4b, 0x05, 0x06])) return 'zip';
  if (startsWith(head, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) return 'rar'; // Rar!\x1A\x07
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47])) return 'image';
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image';
  if (startsWith(head, [0x52, 0x49, 0x46, 0x46]) && head[8] === 0x57 && head[9] === 0x45) return 'image'; // RIFF....WE(BP)
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'cbr' || ext === 'rar') return 'rar';
  if (mime.startsWith('image/')) return 'image';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'heic', 'heif'].includes(ext)) return 'image';
  return 'unknown';
}
