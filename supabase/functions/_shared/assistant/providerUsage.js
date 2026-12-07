// OpenAI sends distinct billing, policy and rate signals. Unknown 429s have no asserted cause.
export const providerUsageErrors = Object.freeze({
 credit_balance_exhausted:'provider_credit_exhausted',
 insufficient_quota:'provider_quota_exhausted',
 billing_hard_limit_reached:'provider_budget_exhausted',
 project_spend_limit_exceeded:'provider_budget_exhausted',
 organization_spend_limit_exceeded:'provider_budget_exhausted',
 api_key_spend_limit_exceeded:'provider_budget_exhausted',
 rate_limit_exceeded:'provider_rate_limited',
 rate_limit_error:'provider_rate_limited',
 tokens:'provider_rate_limited',
 requests:'provider_rate_limited',
});
