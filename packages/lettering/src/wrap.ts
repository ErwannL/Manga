/** Mesure la largeur en pixels d'une ligne de texte (à une taille de police fixée par l'appelant). */
export type MeasureLine = (text: string) => number;

/** Coupe un mot trop large caractère par caractère (textes sans espaces : japonais, mots très longs). */
function breakWord(word: string, maxWidth: number, measure: MeasureLine): string[] {
  const out: string[] = [];
  let line = '';
  for (const ch of word) {
    if (line && measure(line + ch) > maxWidth) {
      out.push(line);
      line = ch;
    } else {
      line += ch;
    }
  }
  if (line) out.push(line);
  return out;
}

/**
 * Retours à la ligne glouts : coupe aux espaces, respecte les retours explicites (`\n`) et coupe les
 * mots plus larges que `maxWidth`. Ne retourne aucune ligne vide.
 */
export function wrapText(text: string, maxWidth: number, measure: MeasureLine): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter((w) => w.length > 0);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      if (measure(word) <= maxWidth) {
        line = word;
      } else {
        const parts = breakWord(word, maxWidth, measure);
        line = parts.pop() ?? '';
        lines.push(...parts);
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}
