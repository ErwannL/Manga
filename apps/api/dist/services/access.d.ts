import type { SeriesRole } from '@manga/shared';
import type { Store } from '../repositories/types.js';
/** Niveau d'accès exigé par une route. */
export type AccessLevel = 'read' | 'memory' | 'owner';
/** Contrôle d'accès aux séries : propriétaire, traducteur ou correcteur. Tout se décide côté serveur. */
export declare class SeriesAccess {
    private readonly store;
    constructor(store: Store);
    /** Rôle de l'utilisateur sur la série, `undefined` pour un non-membre (ou une série inexistante). */
    roleOf(userId: string, seriesId: string): Promise<SeriesRole | undefined>;
    /**
     * Exige l'accès au niveau `level`. 404 (et non 403) pour un non-membre afin de ne rien révéler ;
     * 403 pour un membre dont le rôle ne suffit pas.
     */
    require(userId: string, rawSeriesId: unknown, level: AccessLevel): Promise<{
        seriesId: string;
        role: SeriesRole;
    }>;
    /** Séries accessibles : possédées d'abord, puis celles où l'utilisateur est membre. */
    listAccessible(userId: string): Promise<Array<{
        seriesId: string;
        role: SeriesRole;
    }>>;
}
