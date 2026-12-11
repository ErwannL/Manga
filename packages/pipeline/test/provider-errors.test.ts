import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { classifyProviderError } from '../src/provider-errors.js';

/** Erreur telle que le SDK la construit à partir d'une réponse HTTP d'Anthropic. */
const apiError = (status: number, type: string, errorCode?: string): Error =>
  Anthropic.APIError.generate(
    status,
    { type: 'error', error: { type, message: 'message libre', ...(errorCode ? { details: { error_code: errorCode } } : {}) } },
    undefined,
    new Headers(),
  );

describe('classifyProviderError (clé Anthropic de l’utilisateur)', () => {
  it('clé refusée : 401 et 403', () => {
    expect(classifyProviderError(apiError(401, 'authentication_error'))).toBe('key_rejected');
    expect(classifyProviderError(apiError(403, 'permission_error'))).toBe('key_rejected');
  });

  it('compte bloqué côté facturation : 402, plafond de dépenses (429 + code) et requête refusée (400)', () => {
    expect(classifyProviderError(apiError(402, 'billing_error'))).toBe('billing');
    expect(classifyProviderError(apiError(429, 'rate_limit_error', 'enforced_spend_limit_reached'))).toBe('billing');
    expect(classifyProviderError(apiError(400, 'invalid_request_error'))).toBe('billing');
  });

  it('trop de requêtes : 429 sans code', () => {
    expect(classifyProviderError(apiError(429, 'rate_limit_error'))).toBe('rate_limited');
  });

  it('pannes du fournisseur et erreurs étrangères : non classées (message générique)', () => {
    expect(classifyProviderError(apiError(529, 'overloaded_error'))).toBeUndefined();
    expect(classifyProviderError(apiError(500, 'api_error'))).toBeUndefined();
    expect(classifyProviderError(new Anthropic.APIConnectionError({ message: 'réseau' }))).toBeUndefined();
    expect(classifyProviderError(new Error('autre'))).toBeUndefined();
    expect(classifyProviderError('texte')).toBeUndefined();
  });
});
