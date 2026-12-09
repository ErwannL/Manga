import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { PRODUCT_NAME, PRODUCT_NAME_TOKEN } from '@manga/shared';
import { parse } from 'yaml';
import { AppError } from '../errors.js';
import { registerPageRoutes } from './pages.js';
import { registerSeriesRoutes } from './series.js';
import { usageOf } from './me.js';

/** Même profondeur depuis src/routes et dist/routes. */
export const OPENAPI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../openapi/v1.yaml');

/**
 * API publique versionnée `/v1` (éditeurs, studios) : authentifiée par clé d'API, la requête agit comme le
 * propriétaire de la clé. Les routes réutilisent celles de l'extension (mêmes contrôles d'accès, quota et journal des coûts).
 */
export function registerV1Routes(app: FastifyInstance): void {
  const yamlSource = readFileSync(OPENAPI_PATH, 'utf8').replaceAll(PRODUCT_NAME_TOKEN, PRODUCT_NAME);
  const spec: unknown = parse(yamlSource);

  void app.register(
    (v1, _opts, done) => {
      const auth = app.requireApiKey;
      registerPageRoutes(v1, { auth });
      registerSeriesRoutes(v1, { auth });

      v1.get('/usage', { preHandler: auth }, async (request) => {
        if (!request.user) throw new AppError(401, 'INVALID_API_KEY', "Clé d'API invalide ou révoquée");
        return await usageOf(app, request.user.id);
      });

      // Spécification publique (aucune donnée sensible) : la documentation ne requiert pas de clé.
      v1.get('/openapi.json', () => spec);
      v1.get('/openapi.yaml', (_request, reply) => reply.type('application/yaml; charset=utf-8').send(yamlSource));
      done();
    },
    { prefix: '/v1' },
  );
}
