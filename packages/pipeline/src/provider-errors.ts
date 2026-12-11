import Anthropic from '@anthropic-ai/sdk';

/**
 * Échec du fournisseur que l'utilisateur peut corriger lui-même quand il apporte sa propre clé Anthropic :
 * - `key_rejected` : clé invalide, révoquée ou sans droit (401, 403) ;
 * - `billing` : facturation (402), plafond de dépenses du palier (429 `enforced_spend_limit_reached`) ou requête refusée
 *   par Anthropic (400 : c'est notamment la réponse quand le crédit du compte est épuisé ou qu'une limite de dépenses
 *   de l'organisation est atteinte, sans code d'erreur dédié) ;
 * - `rate_limited` : trop de requêtes pour ce compte (429), après les nouveaux essais du SDK.
 * Classement par statut, type et code d'erreur, jamais par le texte du message (il peut changer).
 */
export type ProviderFailure = 'key_rejected' | 'billing' | 'rate_limited';

export function classifyProviderError(err: unknown): ProviderFailure | undefined {
  if (!(err instanceof Anthropic.APIError)) return undefined;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return 'key_rejected';
  if (err instanceof Anthropic.PaymentRequiredError || err.type === 'billing_error') return 'billing';
  if (err instanceof Anthropic.RateLimitError) return err.errorCode === 'enforced_spend_limit_reached' ? 'billing' : 'rate_limited';
  if (err instanceof Anthropic.BadRequestError) return 'billing';
  return undefined;
}
