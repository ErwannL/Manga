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
export declare function classifyProviderError(err: unknown): ProviderFailure | undefined;
