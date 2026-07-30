import Link from "next/link";
import { signupAction } from "@/app/actions";

export default function SignupPage({ searchParams }: { searchParams?: Promise<{ error?: string }> }) {
  return (
    <main className="auth-shell">
      <section className="auth-panel">
        <p className="eyebrow">Neuer Sync-Zugang</p>
        <h1>Account erstellen</h1>
        <p className="muted">Der MVP speichert Stripe- und Lexware-Verbindungen pro Benutzer verschlüsselt.</p>
        <form action={signupAction} className="surface pad" style={{ marginTop: 24 }}>
          <ErrorMessage searchParams={searchParams} />
          <div className="field">
            <label htmlFor="email">E-Mail</label>
            <input className="input" id="email" name="email" type="email" autoComplete="email" required />
          </div>
          <div className="field">
            <label htmlFor="password">Passwort</label>
            <span>Mindestens 10 Zeichen.</span>
            <input className="input" id="password" name="password" type="password" autoComplete="new-password" required />
          </div>
          <div className="button-row">
            <button className="button button-primary" type="submit">
              Account erstellen
            </button>
            <Link className="button button-secondary" href="/login">
              Zur Anmeldung
            </Link>
          </div>
        </form>
      </section>
    </main>
  );
}

async function ErrorMessage({ searchParams }: { searchParams?: Promise<{ error?: string }> }) {
  const params = searchParams ? await searchParams : undefined;
  if (params?.error === "exists") return <p className="alert">Für diese E-Mail existiert bereits ein Account.</p>;
  if (params?.error) return <p className="alert">Bitte eine gültige E-Mail und ein längeres Passwort verwenden.</p>;
  return null;
}
