import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { MAX_IMAGE_BASE64_LENGTH, translatePageRequestSchema } from '@manga/shared';
import type { Bubble, ImageMimeType, TranslatePageResponse } from '@manga/shared';
import { AppError } from '../errors.js';

const SIGNATURES: Record<ImageMimeType, (b: Buffer) => boolean> = {
  'image/png': (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
  'image/jpeg': (b) => b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
};

/** STUB : résultat fictif au format final, en attendant TranslationPipeline. */
const fakeBubbles = (targetLang: 'fr' | 'en'): Bubble[] => {
  const t = targetLang === 'fr' ? ['Traduction de test 1', 'Traduction de test 2'] : ['Test translation 1', 'Test translation 2'];
  return [
    { bbox: { x: 0.08, y: 0.06, w: 0.34, h: 0.18 }, sourceText: 'テスト１', translatedText: t[0] ?? '' },
    { bbox: { x: 0.55, y: 0.5, w: 0.36, h: 0.2 }, sourceText: 'テスト２', translatedText: t[1] ?? '' },
  ];
};

export function registerPageRoutes(app: FastifyInstance): void {
  app.post(
    '/pages/translate',
    {
      preHandler: app.requireAuth,
      // base64 (≈ 8 Mo décodés) + enveloppe JSON
      bodyLimit: MAX_IMAGE_BASE64_LENGTH + 4096,
      config: { rateLimit: { max: 60, timeWindow: 60_000 } },
    },
    async (request, reply) => {
      const user = request.user;
      if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
      const input = translatePageRequestSchema.parse(request.body);
      const bytes = Buffer.from(input.image.data, 'base64');
      if (!SIGNATURES[input.image.mimeType](bytes)) {
        throw new AppError(400, 'INVALID_IMAGE', "Le contenu ne correspond pas au type d'image annoncé");
      }

      const reservation = await app.services.quota.reserve(user);
      if (!reservation) {
        throw new AppError(402, 'QUOTA_EXCEEDED', 'Quota de pages épuisé : passez à un plan supérieur ou achetez des crédits');
      }

      // STUB : le pipeline TranslationPipeline sera branché ici. En cas d'échec du pipeline,
      // appeler app.services.quota.refund(reservation).
      const quota = await app.services.quota.status(user.id);
      const body: TranslatePageResponse = { jobId: randomUUID(), source: reservation.source, bubbles: fakeBubbles(input.targetLang), quota };
      return reply.status(200).send(body);
    },
  );
}
