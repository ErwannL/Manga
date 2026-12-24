// Les traductions gardées en cache ne sont refaites que si la version du pipeline change : consignes modifiées sans elle, le lecteur
// revoit l'ancienne traduction d'une page déjà lue.
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { NO_SERIES_MEMORY_VERSION } from '@manga/shared';
import { AnthropicTranslator, AnthropicVisionAdapter } from '../src/index.js';
import { makePage, mockClient, systemText } from './helpers.js';

it('consignes modifiées : la version des caches (NO_SERIES_MEMORY_VERSION) est incrémentée avec elles', async () => {
  const vision = mockClient([{ text: JSON.stringify({ bubbles: [] }) }]);
  await new AnthropicVisionAdapter({ client: vision }).detect(makePage(0));
  const translator = mockClient([{ text: JSON.stringify({ translations: [{ bubbleId: 'b1', text: 'Salut' }] }) }]);
  await new AnthropicTranslator({ client: translator }).translate({
    page: makePage(0),
    items: [{ bubbleId: 'b1', text: 'Hi', sourceLang: 'en' }],
    context: { targetLang: 'fr', previousPages: [] },
  });
  const prompts = createHash('sha256').update(`${systemText(vision.calls[0])}\n${systemText(translator.calls[0])}`).digest('hex').slice(0, 16);
  // En cas d'échec : incrémenter le suffixe de NO_SERIES_MEMORY_VERSION, puis recopier ici la nouvelle paire.
  expect({ version: NO_SERIES_MEMORY_VERSION, prompts }).toEqual({ version: 'no-series-memory:v3', prompts: '8eb6cbefa8f04d5a' });
});
