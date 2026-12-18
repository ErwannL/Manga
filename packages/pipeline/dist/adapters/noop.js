/** v1 : ne touche pas à l'image (le nettoyage et le lettrage arrivent avec le mode éditeur). */
export class NoopCleaner {
    clean(page) {
        return Promise.resolve(page);
    }
}
export class NoopLetterer {
    letter(page) {
        return Promise.resolve(page);
    }
}
//# sourceMappingURL=noop.js.map