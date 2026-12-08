import { z } from 'zod';
import { canWriteMemory } from '@manga/shared';
import type { SeriesRole } from '@manga/shared';
import { AppError } from '../errors.js';
import type { Store } from '../repositories/types.js';

const seriesIdSchema = z.string().uuid();

/** Niveau d'accès exigé par une route. */
export type AccessLevel = 'read' | 'memory' | 'owner';

const notFound = (): AppError => new AppError(404, 'NOT_FOUND', 'Ressource introuvable');

/** Contrôle d'accès aux séries : propriétaire, traducteur ou correcteur. Tout se décide côté serveur. */
export class SeriesAccess {
  constructor(private readonly store: Store) {}

  /** Rôle de l'utilisateur sur la série, `undefined` pour un non-membre (ou une série inexistante). */
  async roleOf(userId: string, seriesId: string): Promise<SeriesRole | undefined> {
    if (await this.store.seriesOwners.owns(userId, seriesId)) return 'owner';
    return (await this.store.seriesMembers.get(seriesId, userId))?.role;
  }

  /**
   * Exige l'accès au niveau `level`. 404 (et non 403) pour un non-membre afin de ne rien révéler ;
   * 403 pour un membre dont le rôle ne suffit pas.
   */
  async require(userId: string, rawSeriesId: unknown, level: AccessLevel): Promise<{ seriesId: string; role: SeriesRole }> {
    const parsed = seriesIdSchema.safeParse(rawSeriesId);
    if (!parsed.success) throw notFound();
    const role = await this.roleOf(userId, parsed.data);
    if (!role) throw notFound();
    if (level === 'owner' && role !== 'owner') {
      throw new AppError(403, 'FORBIDDEN', 'Réservé au propriétaire de la série');
    }
    if (level === 'memory' && !canWriteMemory(role)) {
      throw new AppError(403, 'FORBIDDEN', 'Votre rôle ne permet pas de modifier la mémoire de la série');
    }
    return { seriesId: parsed.data, role };
  }

  /** Séries accessibles : possédées d'abord, puis celles où l'utilisateur est membre. */
  async listAccessible(userId: string): Promise<Array<{ seriesId: string; role: SeriesRole }>> {
    const owned = await this.store.seriesOwners.listIds(userId);
    const memberships = await this.store.seriesMembers.listForUser(userId);
    return [
      ...owned.map((seriesId) => ({ seriesId, role: 'owner' as const })),
      ...memberships.map((m) => ({ seriesId: m.seriesId, role: m.role })),
    ];
  }
}
