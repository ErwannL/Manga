const HEALTH_TIMEOUT_MS = 3000;
/**
 * `GET /health` : sonde de disponibilité (Render, répartiteurs). 200 si le processus répond et que la
 * base (si configurée) répond à `SELECT 1` ; 503 sinon. Corps minimal : aucune version, aucun détail
 * d'erreur ni information sur l'infrastructure.
 */
export function registerHealthRoutes(app) {
    app.get('/health', async (_request, reply) => {
        void reply.header('Cache-Control', 'no-store');
        let timer;
        try {
            await Promise.race([
                app.store.ping(),
                new Promise((_, reject) => {
                    timer = setTimeout(() => reject(new Error('timeout')), HEALTH_TIMEOUT_MS);
                }),
            ]);
            return { status: 'ok' };
        }
        catch (err) {
            app.log.error({ err }, 'health check: base injoignable');
            return reply.status(503).send({ status: 'unavailable' });
        }
        finally {
            clearTimeout(timer);
        }
    });
}
//# sourceMappingURL=health.js.map