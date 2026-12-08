import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createPostgresStore } from './repositories/postgres.js';
import { MemoryStore } from './repositories/memory.js';
import type { Store } from './repositories/types.js';

async function main(): Promise<void> {
  const config = loadConfig();
  let store: Store;
  if (config.databaseUrl) {
    store = createPostgresStore(config.databaseUrl);
  } else {
    console.warn('DATABASE_URL absent : stockage EN MÉMOIRE (développement uniquement, données perdues au redémarrage)');
    store = new MemoryStore();
  }
  const app = await buildApp({ config, store });

  const shutdown = async (): Promise<void> => {
    await app.close();
    await store.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());

  await app.listen({ host: config.host, port: config.port });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
