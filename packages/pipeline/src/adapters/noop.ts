import type { Cleaner, Letterer, Page } from '../types.js';

/** v1 : ne touche pas à l'image (le nettoyage et le lettrage arrivent avec le mode éditeur). */
export class NoopCleaner implements Cleaner {
  clean(page: Page): Promise<Page> {
    return Promise.resolve(page);
  }
}

export class NoopLetterer implements Letterer {
  letter(page: Page): Promise<Page> {
    return Promise.resolve(page);
  }
}
