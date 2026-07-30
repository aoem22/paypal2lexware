import { ConnectionStatus, Provider } from "@prisma/client";
import { ArrowRight, KeyRound, PlugZap } from "lucide-react";
import Link from "next/link";
import { connectLexwareAction } from "@/app/actions";
import { AppShell } from "@/components/AppShell";
import { ConnectionBadge } from "@/components/ConnectionBadge";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

export default async function OnboardingPage({
  searchParams
}: {
  searchParams?: Promise<{ error?: string }>;
}) {
  const user = await requireUser();
  const params = searchParams ? await searchParams : undefined;
  const [stripe, lexware] = await Promise.all([
    prisma.connection.findUnique({ where: { userId_provider: { userId: user.id, provider: Provider.STRIPE } } }),
    prisma.connection.findUnique({ where: { userId_provider: { userId: user.id, provider: Provider.LEXWARE } } })
  ]);

  const stripeConnected = stripe?.status === ConnectionStatus.CONNECTED;
  const lexwareConnected = lexware?.status === ConnectionStatus.CONNECTED;

  return (
    <AppShell active="onboarding">
      <header className="page-header">
        <div>
          <p className="eyebrow">Setup</p>
          <h1>Willkommen bei der Synchronisation</h1>
          <p className="muted">Drei Schritte: Stripe verbinden, Lexware verbinden, Zeitraum und Buchungslogik wählen.</p>
        </div>
        <Link className="button button-primary" href="/settings">
          Weiter <ArrowRight size={16} />
        </Link>
      </header>

      {params?.error ? <p className="alert">Die Verbindung konnte nicht abgeschlossen werden. Bitte Daten prüfen.</p> : null}

      <section className="grid-2">
        <div className="surface pad">
          <ConnectionBadge connected={stripeConnected} label={stripeConnected ? "Stripe verbunden" : "Stripe fehlt"} />
          <h2 style={{ marginTop: 16 }}>Stripe verbinden</h2>
          <p className="muted">
            Der MVP nutzt Stripe Connect. In Testumgebungen funktioniert das mit Stripe-Testkonten und Testdaten.
          </p>
          <a className="button button-stripe" href="/api/stripe/connect/start">
            <PlugZap size={17} />
            Stripe verbinden
          </a>
          {stripe?.stripeAccountId ? <p className="muted" style={{ marginTop: 12 }}>Account: {stripe.stripeAccountId}</p> : null}
        </div>

        <div className="surface pad">
          <ConnectionBadge connected={lexwareConnected} label={lexwareConnected ? "Lexware verbunden" : "Lexware fehlt"} />
          <h2 style={{ marginTop: 16 }}>Lexware verbinden</h2>
          <p className="muted">
            Lexware Public API nutzt API-Keys. Der Key wird verschlüsselt gespeichert und mit dem Profil-Endpunkt geprüft.
          </p>
          <form action={connectLexwareAction}>
            <div className="field">
              <label htmlFor="apiKey">Lexware API-Key</label>
              <input className="input" id="apiKey" name="apiKey" type="password" placeholder="Bearer token aus Lexware" required />
            </div>
            <button className="button button-lexware" type="submit">
              <KeyRound size={17} />
              Lexware verbinden
            </button>
          </form>
          {lexware?.lastError ? <p className="alert" style={{ marginTop: 12 }}>{lexware.lastError}</p> : null}
        </div>
      </section>

      <section className="section">
        <h2>Nach dem Setup</h2>
        <div className="grid-3">
          <div className="stat">
            <strong>1</strong>
            <p className="muted">Startdatum setzen und Produktart wählen.</p>
          </div>
          <div className="stat">
            <strong>2</strong>
            <p className="muted">Stripe-Rechnungen im Zeitraum prüfen.</p>
          </div>
          <div className="stat">
            <strong>3</strong>
            <p className="muted">Belege in Lexware erstellen und PDF anhängen.</p>
          </div>
        </div>
      </section>
    </AppShell>
  );
}
