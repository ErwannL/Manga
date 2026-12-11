import type { AiCostLog } from '@manga/shared';
import type { Store } from '../repositories/types.js';
export interface CostEntryInput {
    userId: string;
    provider: string;
    model: string;
    inputUnits: number;
    outputUnits: number;
    costMicroEur: number;
}
/** Journal des coûts IA : appelé côté serveur par le pipeline après chaque appel fournisseur. */
export declare class AiCostService {
    private readonly store;
    private readonly clock;
    constructor(store: Store, clock?: () => Date);
    record(entry: CostEntryInput): Promise<AiCostLog>;
}
