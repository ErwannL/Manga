/** Journal des coûts IA : appelé côté serveur par le pipeline après chaque appel fournisseur. */
export class AiCostService {
    store;
    clock;
    constructor(store, clock = () => new Date()) {
        this.store = store;
        this.clock = clock;
    }
    async record(entry) {
        if (!Number.isInteger(entry.costMicroEur) || entry.costMicroEur < 0) {
            throw new RangeError('costMicroEur must be a non-negative integer');
        }
        return await this.store.costs.add({ ...entry, createdAt: this.clock() });
    }
}
//# sourceMappingURL=costs.js.map