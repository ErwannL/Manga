import { fileURLToPath } from 'node:url';
import { generateFixtures } from '../fixtures/snapshot.js';

const dir = fileURLToPath(new URL('../../fixtures', import.meta.url));
await generateFixtures(dir);
console.log(`Fixtures générées dans ${dir}`);
