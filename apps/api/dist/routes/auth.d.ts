import type { FastifyInstance, FastifyReply } from 'fastify';
export declare function setSessionCookie(app: FastifyInstance, reply: FastifyReply, token: string): void;
export declare function registerAuthRoutes(app: FastifyInstance): void;
