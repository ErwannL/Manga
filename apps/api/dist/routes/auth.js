import { loginInputSchema, registerInputSchema } from '@manga/shared';
import { SESSION_COOKIE, toUserPublic } from '../app.js';
import { AppError, EmailTakenError } from '../errors.js';
export function setSessionCookie(app, reply, token) {
    void reply.setCookie(SESSION_COOKIE, token, {
        httpOnly: true,
        secure: app.appConfig.cookieSecure,
        sameSite: 'strict',
        path: '/',
        signed: true,
        maxAge: Math.floor(app.appConfig.sessionTtlMs / 1000),
    });
}
export function registerAuthRoutes(app) {
    const rateLimit = {
        max: app.appConfig.authRateLimitMax,
        timeWindow: app.appConfig.authRateLimitWindowSeconds * 1000,
    };
    app.post('/auth/register', { config: { rateLimit } }, async (request, reply) => {
        const input = registerInputSchema.parse(request.body);
        const passwordHash = await app.services.auth.hashPassword(input.password);
        let user;
        try {
            user = await app.store.users.create({
                email: input.email,
                passwordHash,
                termsAcceptedAt: new Date(),
                termsVersion: app.appConfig.termsVersion,
            });
        }
        catch (err) {
            if (err instanceof EmailTakenError)
                throw new AppError(409, 'EMAIL_TAKEN', 'Inscription impossible avec cet email');
            throw err;
        }
        const token = await app.services.auth.createSession(user.id);
        setSessionCookie(app, reply, token);
        return reply.status(201).send({ user: toUserPublic(user) });
    });
    app.post('/auth/login', { config: { rateLimit } }, async (request, reply) => {
        const input = loginInputSchema.parse(request.body);
        const user = await app.services.auth.authenticate(input.email, input.password);
        if (!user)
            throw new AppError(401, 'INVALID_CREDENTIALS', 'Email ou mot de passe incorrect');
        const token = await app.services.auth.createSession(user.id);
        setSessionCookie(app, reply, token);
        return reply.status(200).send({ user: toUserPublic(user) });
    });
    // Jeton Bearer pour l'extension : même table de sessions, jeton opaque stocké haché.
    app.post('/auth/token', { config: { rateLimit } }, async (request, reply) => {
        const input = loginInputSchema.parse(request.body);
        const user = await app.services.auth.authenticate(input.email, input.password);
        if (!user)
            throw new AppError(401, 'INVALID_CREDENTIALS', 'Email ou mot de passe incorrect');
        const token = await app.services.auth.createSession(user.id);
        const expiresAt = new Date(Date.now() + app.appConfig.sessionTtlMs).toISOString();
        return reply.status(200).send({ token, expiresAt, user: toUserPublic(user) });
    });
    app.post('/auth/logout', { config: { rateLimit }, preHandler: app.requireAuth }, async (request, reply) => {
        if (request.sessionToken)
            await app.services.auth.destroySession(request.sessionToken);
        void reply.clearCookie(SESSION_COOKIE, { path: '/' });
        return reply.status(204).send();
    });
}
//# sourceMappingURL=auth.js.map