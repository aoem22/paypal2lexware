import { ConnectionStatus, Provider } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { auditLog } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { exchangeStripeOAuthCode, parseStripeOAuthState } from "@/lib/stripe-client";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const state = parseStripeOAuthState(request.nextUrl.searchParams.get("state"));
  const appUrl = process.env.APP_URL ?? request.nextUrl.origin;

  if (!code || !state) {
    return NextResponse.redirect(new URL("/onboarding?error=stripe_oauth", appUrl));
  }

  try {
    const connected = await exchangeStripeOAuthCode(code);
    await prisma.connection.upsert({
      where: { userId_provider: { userId: state.userId, provider: Provider.STRIPE } },
      update: {
        status: ConnectionStatus.CONNECTED,
        stripeAccountId: connected.stripeAccountId,
        stripeLivemode: connected.livemode,
        lastError: null
      },
      create: {
        userId: state.userId,
        provider: Provider.STRIPE,
        status: ConnectionStatus.CONNECTED,
        stripeAccountId: connected.stripeAccountId,
        stripeLivemode: connected.livemode
      }
    });
    await auditLog(state.userId, "stripe.connected", "Stripe account connected.", connected);
    return NextResponse.redirect(new URL("/onboarding", appUrl));
  } catch (error) {
    await auditLog(state.userId, "stripe.connect_failed", error instanceof Error ? error.message : "Stripe OAuth failed.");
    return NextResponse.redirect(new URL("/onboarding?error=stripe_oauth", appUrl));
  }
}
