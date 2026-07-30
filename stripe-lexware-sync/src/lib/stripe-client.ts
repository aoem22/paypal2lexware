import Stripe from "stripe";
import { createHmac, timingSafeEqual } from "node:crypto";

export function stripeClient(): Stripe {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    throw new Error("STRIPE_SECRET_KEY is not configured.");
  }

  return new Stripe(secretKey, {
    apiVersion: "2025-08-27.basil",
    appInfo: {
      name: "Stripe Lexware Sync",
      version: "0.1.0"
    }
  });
}

export function stripeOAuthUrl(userId: string): string {
  const clientId = process.env.STRIPE_CONNECT_CLIENT_ID;
  const appUrl = process.env.APP_URL;
  if (!clientId || !appUrl) {
    throw new Error("STRIPE_CONNECT_CLIENT_ID and APP_URL must be configured.");
  }

  const redirectUri = new URL("/api/stripe/connect/callback", appUrl).toString();
  const url = new URL("https://connect.stripe.com/oauth/authorize");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("scope", "read_write");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", signStripeState({ userId, issuedAt: Date.now() }));
  if (process.env.STRIPE_MODE === "test") url.searchParams.set("stripe_landing", "login");
  return url.toString();
}

export async function exchangeStripeOAuthCode(code: string) {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) throw new Error("STRIPE_SECRET_KEY is not configured.");

  const response = await fetch("https://connect.stripe.com/oauth/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${secretKey}:`).toString("base64")}`
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code
    })
  });

  const payload = (await response.json()) as {
    stripe_user_id?: string;
    livemode?: boolean;
    error?: string;
    error_description?: string;
  };

  if (!response.ok || !payload.stripe_user_id) {
    throw new Error(payload.error_description ?? payload.error ?? "Stripe OAuth exchange failed.");
  }

  return {
    stripeAccountId: payload.stripe_user_id,
    livemode: Boolean(payload.livemode)
  };
}

export function parseStripeOAuthState(state: string | null): { userId: string } | null {
  if (!state) return null;
  try {
    const [payload, signature] = state.split(".");
    if (!payload || !signature) return null;
    const expected = hmac(payload);
    const provided = Buffer.from(signature, "base64url");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;

    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      userId?: string;
      issuedAt?: number;
    };
    const fresh = typeof parsed.issuedAt === "number" && Date.now() - parsed.issuedAt < 10 * 60 * 1000;
    return parsed.userId && fresh ? { userId: parsed.userId } : null;
  } catch {
    return null;
  }
}

function signStripeState(payload: { userId: string; issuedAt: number }): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${hmac(encoded).toString("base64url")}`;
}

function hmac(value: string): Buffer {
  return createHmac("sha256", process.env.SESSION_SECRET ?? "dev-only-secret").update(value).digest();
}
