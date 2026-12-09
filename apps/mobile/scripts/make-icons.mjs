// Génère public/icon-192.png et icon-512.png sans dépendance : fond sombre, bulle blanche (zone sûre « maskable »).
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), 8 + data.length);
  return out;
};

const inRound = (x, y, x0, y0, w, h, r) => {
  const cx = Math.min(Math.max(x, x0 + r), x0 + w - r);
  const cy = Math.min(Math.max(y, y0 + r), y0 + h - r);
  return x >= x0 && x < x0 + w && y >= y0 && y < y0 + h && (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};

function png(size) {
  const s = size / 512;
  const stride = size * 3 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / s;
      const v = (y + 0.5) / s;
      const tail = v >= 316 && v < 372 && u >= 172 && u <= 248 - (v - 316) * 1.36;
      const bubble = inRound(u, v, 136, 156, 240, 160, 40) || tail;
      const line = inRound(u, v, 176, 204, 160, 16, 8) || inRound(u, v, 176, 244, 110, 16, 8);
      const c = bubble && !line ? 255 : 26;
      const o = y * stride + 1 + x * 3;
      raw[o] = raw[o + 1] = raw[o + 2] = c;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

for (const size of [192, 512]) {
  writeFileSync(fileURLToPath(new URL(`../public/icon-${size}.png`, import.meta.url)), png(size));
}
