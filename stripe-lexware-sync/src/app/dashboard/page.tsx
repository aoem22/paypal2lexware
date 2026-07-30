import { ConnectionStatus, Provider } from "@prisma/client";
import { Play, RefreshCcw } from "lucide-react";
import Link from "next/link";
import { runSyncAction } from "@/app/actions";
import { AppShell } from "@/components/AppShell";
import { ConnectionBadge } from "@/components/ConnectionBadge";
import { FlowRail } from "@/components/FlowRail";
import { requireUser } from "@/lib/auth";
import { toDateOnly } from "@/lib/dates";
import { prisma } from "@/lib/db";

export default async function DashboardPage({ searchParams }: { searchParams?: Promise<{ error?: string }> }) {
  const user = await requireUser();
  const params = searchParams ? await searchParams : undefined;
  const [stripe, lexware, settings, jobs, imports, reviews, counts] = await Promise.all([
    prisma.connection.findUnique({ where: { userId_provider: { userId: user.id, provider: Provider.STRIPE } } }),
    prisma.connection.findUnique({ where: { userId_provider: { userId: user.id, provider: Provider.LEXWARE } } }),
    prisma.syncSettings.findUnique({ where: { userId: user.id } }),
    prisma.syncJob.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 5 }),
    prisma.importedVoucher.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 8 }),
    prisma.reviewItem.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 8 }),
    Promise.all([
      prisma.importedVoucher.count({ where: { userId: user.id, status: "IMPORTED" } }),
      prisma.reviewItem.count({ where: { userId: user.id } }),
      prisma.syncJob.count({ where: { userId: user.id } })
    ])
  ]);

  const ready = stripe?.status === ConnectionStatus.CONNECTED && lexware?.status === ConnectionStatus.CONNECTED;
  const defaultStart = settings?.startDate ? toDateOnly(settings.startDate) : toDateOnly(new Date());
  const today = toDateOnly(new Date());

  return (
    <AppShell active="dashboard">
      <header className="page-header">
        <div>
          <p className="eyebrow">Verbindung verwalten</p>
          <h1>Stripe zu Lexware</h1>
          <p className="muted">Manueller Import von Stripe-Rechnungen als Lexware-Belege mit PDF-Anhang.</p>
        </div>
        <div className="button-row">
          <ConnectionBadge connected={stripe?.status === ConnectionStatus.CONNECTED} label="Stripe" />
          <ConnectionBadge connected={lexware?.status === ConnectionStatus.CONNECTED} label="Lexware" />
        </div>
      </header>

      {params?.error === "date_range" ? <p className="alert">Das Enddatum muss nach dem Startdatum liegen.</p> : null}
      {!ready ? (
        <p className="alert">
          Verbinden Sie zuerst Stripe und Lexware. <Link href="/onboarding">Setup öffnen</Link>
        </p>
      ) : null}

      <section className="section">
        <FlowRail />
      </section>

      <section className="grid-3">
        <div className="stat">
          <strong>{counts[0]}</strong>
          <p className="muted">Importierte Belege</p>
        </div>
        <div className="stat">
          <strong>{counts[1]}</strong>
          <p className="muted">Review-Fälle</p>
        </div>
        <div className="stat">
          <strong>{counts[2]}</strong>
          <p className="muted">Sync-Läufe</p>
        </div>
      </section>

      <section className="section grid-2">
        <div>
          <h2>Synchronisation starten</h2>
          <form action={runSyncAction} className="surface pad">
            <div className="field">
              <label htmlFor="periodStart">Startdatum</label>
              <input className="input" id="periodStart" name="periodStart" type="date" defaultValue={defaultStart} disabled={!ready} />
            </div>
            <div className="field">
              <label htmlFor="periodEnd">Enddatum</label>
              <input className="input" id="periodEnd" name="periodEnd" type="date" defaultValue={today} disabled={!ready} />
            </div>
            <button className="button button-primary" type="submit" disabled={!ready}>
              <Play size={17} />
              Synchronisation starten
            </button>
          </form>
        </div>

        <div>
          <h2>Letzte Läufe</h2>
          <div className="surface">
            <table className="table">
              <thead>
                <tr>
                  <th>Datum</th>
                  <th>Status</th>
                  <th>Import</th>
                  <th>Review</th>
                </tr>
              </thead>
              <tbody>
                {jobs.length ? (
                  jobs.map((job) => (
                    <tr key={job.id}>
                      <td>{job.createdAt.toLocaleDateString("de-DE")}</td>
                      <td>{job.status}</td>
                      <td>{job.revenueImported + job.feeImported}</td>
                      <td>{job.reviewCount}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="muted">
                      Noch keine Synchronisation gestartet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="page-header">
          <div>
            <h2>Zu prüfen</h2>
            <p className="muted">Diese Stripe-Daten wurden nicht zu Lexware hochgeladen.</p>
          </div>
          <RefreshCcw size={20} />
        </div>
        <div className="surface">
          <table className="table">
            <thead>
              <tr>
                <th>Zeitpunkt</th>
                <th>Grund</th>
                <th>Nachricht</th>
                <th>Stripe</th>
              </tr>
            </thead>
            <tbody>
              {reviews.length ? (
                reviews.map((item) => (
                  <tr key={item.id}>
                    <td>{item.createdAt.toLocaleString("de-DE")}</td>
                    <td>{item.reasonCode}</td>
                    <td>{item.message}</td>
                    <td>{item.stripeInvoiceId ?? item.stripeObjectId ?? "-"}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={4} className="muted">
                    Keine offenen Review-Fälle.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="section">
        <h2>Importierte Belege</h2>
        <div className="surface">
          <table className="table">
            <thead>
              <tr>
                <th>Beleg</th>
                <th>Typ</th>
                <th>Betrag</th>
                <th>Lexware</th>
              </tr>
            </thead>
            <tbody>
              {imports.length ? (
                imports.map((item) => (
                  <tr key={item.id}>
                    <td>{item.voucherNumber}</td>
                    <td>{item.kind}</td>
                    <td>{item.totalGrossAmount.toString()} EUR</td>
                    <td>{item.lexwareVoucherId ?? item.status}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={4} className="muted">
                    Noch keine Belege importiert.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </AppShell>
  );
}
