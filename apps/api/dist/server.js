import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createPostgresStore } from './repositories/postgres.js';
import { MemoryStore } from './repositories/memory.js';
async function main() {
    const config = loadConfig();
    let store;
    if (config.databaseUrl) {
        store = createPostgresStore(config.databaseUrl);
    }
    else {
        console.warn('DATABASE_URL absent : stockage EN MÉMOIRE (développement uniquement, données perdues au redémarrage)');
        store = new MemoryStore();
    }
    const app = await buildApp({ config, store });
    // Arrêt propre (Render envoie SIGTERM à chaque déploiement) : on cesse d'accepter les requêtes,
    // on laisse les requêtes en cours se terminer, puis on ferme le pool pg. Garde-fou à 25 s.
    let stopping = false;
    const shutdown = async (signal) => {
        if (stopping)
            return;
        stopping = true;
        console.log(`${signal} reçu : arrêt en cours`);
        const force = setTimeout(() => {
            console.error('arrêt forcé : délai dépassé');
            process.exit(1);
        }, 25_000);
        force.unref();
        try {
            await app.close();
            await store.close();
            process.exit(0);
        }
        catch (err) {
            console.error(err);
            process.exit(1);
        }
    };
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    process.on('SIGINT', () => void shutdown('SIGINT'));
    await app.listen({ host: config.host, port: config.port });
}
main().catch((err) => {
    console.error(err);
    process.exit(1);
});
//# sourceMappingURL=server.js.map