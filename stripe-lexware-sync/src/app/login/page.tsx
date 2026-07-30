import Link from "next/link";
import { loginAction } from "@/app/actions";

export default function LoginPage({ searchParams }: { searchParams?: Promise<{ error?: string }> }) {
  return (
    <main className="auth-shell">
      <section className="auth-panel">
        <p className="eyebrow">Stripe zu Lexware</p>
        <h1>Anmelden</h1>
        <p className="muted">Synchronisieren Sie Stripe-Rechnungen als Lexware-Belege mit PDF-Anhang.</p>
        <form action={loginAction} className="surface pad" style={{ marginTop: 24 }}>
          <ErrorMessage searchParams={searchParams} />
          <div className="field">
            <label htmlFor="email">E-Mail</label>
            <input className="input" id="email" name="email" type="email" autoComplete="email" required />
          </div>
          <div className="field">
            <label htmlFor="password">Passwort</label>
            <input className="input" id="password" name="password" type="password" autoComplete="current-password" required />
          </div>
          <div className="button-row">
            <button className="button button-primary" type="submit">
              Anmelden
            </button>
            <Link className="button button-secondary" href="/signup">
              Account erstellen
            </Link>
          </div>
        </form>
      </section>
    </main>
  );
}

async function ErrorMessage({ searchParams }: { searchParams?: Promise<{ error?: string }> }) {
  const params = searchParams ? await searchParams : undefined;
  if (!params?.error) return null;
  return <p className="alert">Anmeldung fehlgeschlagen. Bitte E-Mail und Passwort prüfen.</p>;
}
