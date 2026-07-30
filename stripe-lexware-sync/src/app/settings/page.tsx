import { ContactMode, ProductType } from "@prisma/client";
import { Save } from "lucide-react";
import { saveSettingsAction } from "@/app/actions";
import { AppShell } from "@/components/AppShell";
import { requireUser } from "@/lib/auth";
import { toDateOnly } from "@/lib/dates";
import { prisma } from "@/lib/db";

export default async function SettingsPage() {
  const user = await requireUser();
  const [settings, categories] = await Promise.all([
    prisma.syncSettings.upsert({
      where: { userId: user.id },
      update: {},
      create: {
        userId: user.id,
        productType: ProductType.SERVICE,
        contactMode: ContactMode.COLLECTIVE,
        startDate: new Date()
      }
    }),
    prisma.lexwareCategory.findMany({ where: { userId: user.id }, orderBy: [{ type: "asc" }, { name: "asc" }] })
  ]);

  const incomeCategories = categories.filter((category) => category.type === "income");
  const expenseCategories = categories.filter((category) => category.type === "outgo");

  return (
    <AppShell active="settings">
      <header className="page-header">
        <div>
          <p className="eyebrow">Buchung und Logik</p>
          <h1>Einstellungen</h1>
          <p className="muted">Diese Regeln bestimmen, wie Stripe-Rechnungen und Gebühren in Lexware angelegt werden.</p>
        </div>
      </header>

      <form action={saveSettingsAction} className="surface pad">
        <div className="grid-2">
          <div className="field">
            <label htmlFor="productType">Art des Produkts</label>
            <span>Physische Waren werden in Lexware anders verbucht als Dienstleistungen.</span>
            <select className="select" id="productType" name="productType" defaultValue={settings.productType}>
              <option value={ProductType.SERVICE}>Dienstleistung</option>
              <option value={ProductType.GOODS}>Physische Ware</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="contactMode">Kontakte</label>
            <span>Sammelkontakt ist Standard; bei Reverse Charge wird automatisch ein Einzelkontakt erstellt.</span>
            <select className="select" id="contactMode" name="contactMode" defaultValue={settings.contactMode}>
              <option value={ContactMode.COLLECTIVE}>Sammelkontakt</option>
              <option value={ContactMode.INDIVIDUAL}>Einzelkontakte</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="startDate">Startdatum</label>
            <span>Daten ab diesem Datum werden für den manuellen Sync vorgeschlagen.</span>
            <input
              className="input"
              id="startDate"
              name="startDate"
              type="date"
              defaultValue={settings.startDate ? toDateOnly(settings.startDate) : toDateOnly(new Date())}
            />
          </div>

          <div className="field">
            <label htmlFor="incomeCategoryId">Standard-Einnahmekategorie</label>
            <span>Optional. Wenn leer, wird nach Produktart und Steuerfall automatisch gemappt.</span>
            <select className="select" id="incomeCategoryId" name="incomeCategoryId" defaultValue={settings.incomeCategoryId ?? ""}>
              <option value="">Automatisch</option>
              {incomeCategories.map((category) => (
                <option key={category.categoryId} value={category.categoryId}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="feeCategoryId">Stripe-Gebührenkategorie</label>
            <span>Für den monatlichen Gebühren-Beleg als Eingangsbeleg.</span>
            <select className="select" id="feeCategoryId" name="feeCategoryId" defaultValue={settings.feeCategoryId ?? ""}>
              <option value="">Automatisch erkennen</option>
              {expenseCategories.map((category) => (
                <option key={category.categoryId} value={category.categoryId}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="button-row" style={{ marginTop: 12 }}>
          <button className="button button-primary" type="submit">
            <Save size={17} />
            Speichern
          </button>
        </div>
      </form>
    </AppShell>
  );
}
