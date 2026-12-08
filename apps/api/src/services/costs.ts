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
export class AiCostService {
  constructor(
    private readonly store: Store,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async record(entry: CostEntryInput): Promise<AiCostLog> {
    if (!Number.isInteger(entry.costMicroEur) || entry.costMicroEur < 0) {
      throw new RangeError('costMicroEur must be a non-negative integer');
    }
    return await this.store.costs.add({ ...entry, createdAt: this.clock() });
  }
}
