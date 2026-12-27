import type { FastifyInstance } from 'fastify';
/** Quota, coût total et derniers appels journalisés d'un utilisateur (partagé avec GET /v1/usage). */
export declare function usageOf(app: FastifyInstance, userId: string): Promise<{
    quota: {
        plan: "free" | "monthly" | "annual";
        pagesPerPeriod: number;
        pagesUsed: number;
        pagesRemaining: number;
        credits: number;
        periodStart: string;
        periodEnd: string;
    };
    totalCostMicroEur: number;
    costLogs: {
        id: string;
        userId: string;
        provider: string;
        model: string;
        inputUnits: number;
        outputUnits: number;
        costMicroEur: number;
        createdAt: string;
    }[];
}>;
export declare function registerMeRoutes(app: FastifyInstance): void;
