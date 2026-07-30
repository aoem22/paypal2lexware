import { BarChart3, BookOpenCheck, Cable, Settings, Workflow } from "lucide-react";
import Link from "next/link";
import { logoutAction } from "@/app/actions";

export function AppShell({
  children,
  active
}: {
  children: React.ReactNode;
  active: "dashboard" | "onboarding" | "settings";
}) {
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link className="brand-mark" href="/dashboard">
          <span className="brand-knot">
            <Workflow size={18} />
          </span>
          <span>Stripe Lexware Sync</span>
        </Link>
        <nav className="nav-stack" aria-label="Primary navigation">
          <Link className="nav-link" data-active={active === "dashboard"} href="/dashboard">
            <BarChart3 size={17} />
            Dashboard
          </Link>
          <Link className="nav-link" data-active={active === "onboarding"} href="/onboarding">
            <Cable size={17} />
            Verbindungen
          </Link>
          <Link className="nav-link" data-active={active === "settings"} href="/settings">
            <Settings size={17} />
            Einstellungen
          </Link>
          <a className="nav-link" href="https://app.lexware.de/vouchers" target="_blank" rel="noreferrer">
            <BookOpenCheck size={17} />
            Lexware Belege
          </a>
        </nav>
        <form action={logoutAction} style={{ marginTop: 28 }}>
          <button className="button button-secondary" type="submit">
            Abmelden
          </button>
        </form>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
