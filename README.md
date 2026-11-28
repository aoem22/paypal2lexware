# Bank2Lexware

Kostenlose Konverter, die CSV- und Kontoauszugs-Exporte von Banken, Zahlungsanbietern und Marktplätzen in ein Format bringen, das **Lexware Office** (früher lexoffice) beim Import akzeptiert.

**Website: [www.bank2lexware.de](https://www.bank2lexware.de/)**

> *Free browser-based converters that turn bank, payment-provider and marketplace CSV exports into the import format expected by Lexware Office (formerly lexoffice), the German accounting suite. German-language tool.*

---

## Warum es das gibt

Lexware Office begrenzt den Bank-CSV-Import auf wenige Pflichtfelder und erwartet Semikolon als Trennzeichen, `TT.MM.JJJJ` als Datum und eine bestimmte Spaltenreihenfolge. Die Standard-Exporte der meisten Banken und Zahlungsanbieter erfüllen das nicht — Revolut liefert ISO-Daten, PayPal ein Mischformat, Stripe und Shopify liefern Auszahlungsreports statt Einzelbuchungen. Der Import scheitert oder landet komplett in einer Spalte.

Diese Sammlung schließt genau diese Lücke, pro Anbieter.

## Datenschutz: alles läuft lokal

Die Konvertierung passiert vollständig **im Browser** (`FileReader`, kein Upload). Kontoauszüge, IBANs, Buchungstexte und Beträge werden zu keinem Zeitpunkt an einen Server übertragen. Es gibt keine Anmeldung und kein Nutzerkonto.

## Konverter

### Banken
- [Sparkasse](https://www.bank2lexware.de/sparkasse/) — CAMT.052 und klassischer Umsatzexport
- [Deutsche Bank](https://www.bank2lexware.de/deutsche-bank/)
- [N26](https://www.bank2lexware.de/n26-lexware/)
- [Qonto](https://www.bank2lexware.de/qonto-lexware/)
- [Finom](https://www.bank2lexware.de/finom-lexware/)
- [Revolut](https://www.bank2lexware.de/revolut/)
- [Wise](https://www.bank2lexware.de/wise/)
- [Universal-Konverter für jede Bank-CSV](https://www.bank2lexware.de/#csv) — erkennt Trennzeichen, Datum und Betrag, Spalten frei zuordenbar ([Hintergrund](https://www.bank2lexware.de/bank-csv-lexware/))

### Zahlungsanbieter
- [PayPal](https://www.bank2lexware.de/paypal-csv-lexware/) — inkl. [Gebührenbuchungen](https://www.bank2lexware.de/paypal-gebuehren-lexware/)
- [Stripe](https://www.bank2lexware.de/stripe/)
- [Klarna & Mollie](https://www.bank2lexware.de/klarna-mollie-lexware/)
- [Übersicht aller Zahlungsanbieter](https://www.bank2lexware.de/zahlungsanbieter-lexware/)

### Shops und Marktplätze
- [Shopify](https://www.bank2lexware.de/shopify-lexware/) — inkl. [Auszahlungen](https://www.bank2lexware.de/shopify-auszahlung-lexware/) und [App-Anbindung](https://www.bank2lexware.de/lexware-shopify-app/)
- [Amazon](https://www.bank2lexware.de/amazon-lexware/)
- [eBay](https://www.bank2lexware.de/ebay-lexware/)
- [Etsy](https://www.bank2lexware.de/#etsy) — Monatsabrechnung, Gebühren je Tag gebündelt ([Hintergrund](https://www.bank2lexware.de/etsy-lexware/))
- [WooCommerce](https://www.bank2lexware.de/woocommerce-lexware/)
- [Billbee](https://www.bank2lexware.de/billbee-lexware/)

### Ratgeber
- [Lexware CSV-Import: alle Formate](https://www.bank2lexware.de/ratgeber/lexware-csv-import-formate/)
- [Historische Bankdaten nachpflegen](https://www.bank2lexware.de/ratgeber/historische-bankdaten-lexware/)
- [PayPal-Buchhaltung: 5 Tipps](https://www.bank2lexware.de/ratgeber/paypal-buchhaltung-lexware-tipps/)
- [Fehlende Umsätze importieren](https://www.bank2lexware.de/fehlende-umsaetze-lexware-importieren/)
- [Offline-Konto vorbereiten](https://www.bank2lexware.de/offline-konto-lexware/)
- [E-Commerce-Buchhaltung mit Lexware](https://www.bank2lexware.de/ecommerce-buchhaltung-lexware/)
- [DATEV und Lexware Office](https://www.bank2lexware.de/datev-lexware-office/)

## Technik

Statische Seiten, ausgeliefert über GitHub Pages. Kein Build-Schritt, kein Framework — jede Seite ist eine eigenständige `index.html`, gemeinsame Assets liegen in `shared/`. CSV-Parsing über [PapaParse](https://www.papaparse.com/), Wechselkurse über die [Frankfurter API](https://frankfurter.dev/) (EZB-Referenzkurse). Google Analytics ist opt-in und wird erst nach Einwilligung geladen.

## Tests

Die Umwandlungslogik der neueren Konverter liegt als reine Funktionen in `shared/b2l-core.js` und `shared/conv-*.js` und läuft unverändert unter Node:

```bash
node --test tests/converters.test.js
```

Die Testdateien sind synthetisch; echte Kontodaten gehören nicht ins Repository.

## Rechtliches

[Impressum](https://www.bank2lexware.de/impressum/) · [Datenschutzerklärung](https://www.bank2lexware.de/datenschutz/)

Lexware, Lexware Office und lexoffice sind Marken der Haufe-Lexware GmbH & Co. KG. Bank2Lexware ist ein unabhängiges Angebot ohne geschäftliche Verbindung zu Haufe-Lexware oder den genannten Banken, Zahlungsanbietern und Marktplätzen.
