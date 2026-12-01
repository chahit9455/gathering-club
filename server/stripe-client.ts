import Stripe from "stripe";

let client: Stripe | null = null;

// Example values from .env.example must never be sent to Stripe. Treating them
// as "not configured" keeps the API returning a clear 503 instead of a 500.
function isConfiguredSecret(value: string | undefined): value is string {
  if (!value) return false;
  return !/replace|example|changeme|your[_-]?stripe|your[_-]?webhook/i.test(value);
}

export function getStripeClient(): Stripe | null {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!isConfiguredSecret(secretKey)) return null;
  client ??= new Stripe(secretKey);
  return client;
}

export function getStripeWebhookSecret(): string | null {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  return isConfiguredSecret(secret) ? secret : null;
}
