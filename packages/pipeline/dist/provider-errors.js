import Anthropic from '@anthropic-ai/sdk';
export function classifyProviderError(err) {
    if (!(err instanceof Anthropic.APIError))
        return undefined;
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError)
        return 'key_rejected';
    if (err instanceof Anthropic.PaymentRequiredError || err.type === 'billing_error')
        return 'billing';
    if (err instanceof Anthropic.RateLimitError)
        return err.errorCode === 'enforced_spend_limit_reached' ? 'billing' : 'rate_limited';
    if (err instanceof Anthropic.BadRequestError)
        return 'billing';
    return undefined;
}
//# sourceMappingURL=provider-errors.js.map