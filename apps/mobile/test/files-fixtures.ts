import { zipSync } from 'fflate';

/** PNG 1×1 valide (octets générés ici : aucun contenu protégé). */
export const PNG_1PX: Uint8Array<ArrayBuffer> = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
);

/** CBZ de test : nom -> contenu, compressé (6) ou stocké (0). */
export function makeZip(entries: Record<string, Uint8Array | string>, level: 0 | 6 = 6): Uint8Array<ArrayBuffer> {
  const data: Record<string, Uint8Array> = {};
  for (const [name, v] of Object.entries(entries)) data[name] = typeof v === 'string' ? new TextEncoder().encode(v) : v;
  return new Uint8Array(zipSync(data, { level }));
}

export const fileOf = (bytes: Uint8Array<ArrayBuffer> | string, name: string, type = ''): File => new File([bytes], name, { type });

/** PDF minimal valide de `pages` pages blanches (généré, sans contenu protégé). */
export function tinyPdf(pages: number): Uint8Array<ArrayBuffer> {
  const objs: string[] = [];
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`).join(' ');
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  for (let i = 0; i < pages; i++) objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 150] >>');
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
