/**
 * Codes d'erreur renvoyés par l'API (`{ error: <code>, message }`) et affichés par les clients (site, extension, mobile).
 * Les clients traduisent le code dans la langue de l'interface (clé `apiErr.<CODE>`) et ne retombent sur le message
 * du serveur (français) que pour un code inconnu. Un test de l'API vérifie que tout code émis figure ici.
 */
export const API_ERROR_CODES = [
  'VALIDATION_ERROR',
  'BAD_REQUEST',
  'INTERNAL',
  'RATE_LIMITED',
  'UNAUTHENTICATED',
  'INVALID_CREDENTIALS',
  'EMAIL_TAKEN',
  'INVALID_API_KEY',
  'API_KEY_LIMIT',
  'NOT_FOUND',
  'FORBIDDEN',
  'CONFLICT',
  'PAYMENTS_DISABLED',
  'UNKNOWN_PACK',
  'ALREADY_SUBSCRIBED',
  'PAYMENT_PROVIDER_ERROR',
  'NO_CUSTOMER',
  'INVALID_SIGNATURE',
  'STALE_PAGE',
  'STALE_BUBBLE',
  'INVALID_BUBBLE',
  'VERSION_REQUIRED',
  'SOURCE_IMMUTABLE',
  'USER_NOT_FOUND',
  'MEMBER_LIMIT',
  'SERIES_LIMIT',
  'SERIES_ENTRY_LIMIT',
  'TERM_EXISTS',
  'INVALID_IMAGE',
  'IMAGE_TOO_LARGE',
  'QUOTA_EXCEEDED',
  'PIPELINE_FAILED',
  'PIPELINE_TIMEOUT',
  'PIPELINE_BAD_OUTPUT',
  // Clé Anthropic de l'utilisateur (en-tête `X-Anthropic-Key`) : absente, mal formée, refusée, compte bloqué, trop de requêtes.
  'ANTHROPIC_KEY_REQUIRED',
  'INVALID_ANTHROPIC_KEY',
  'ANTHROPIC_KEY_REJECTED',
  'ANTHROPIC_BILLING',
  'ANTHROPIC_RATE_LIMITED',
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const isApiErrorCode = (value: unknown): value is ApiErrorCode => (API_ERROR_CODES as readonly unknown[]).includes(value);
