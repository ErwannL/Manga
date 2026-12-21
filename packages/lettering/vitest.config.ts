import { defineConfig } from 'vitest/config';

// Les tests d'effacement travaillent sur de vraies images : 2,5 à 4,5 s pour le plus long sur les machines de CI, trop
// près des 5 s par défaut. La marge ne change rien à ce qui est vérifié.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 20_000 } });
