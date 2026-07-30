import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { stripeOAuthUrl } from "@/lib/stripe-client";

export async function GET() {
  const user = await requireUser();
  return NextResponse.redirect(stripeOAuthUrl(user.id));
}
