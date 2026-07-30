# Stripe to Lexware Beleg Sync

Authenticated MVP for importing paid Stripe invoices into Lexware as bookkeeping vouchers with PDF evidence.

## What it does

- User accounts with cookie sessions.
- Stripe Connect OAuth for connected Stripe accounts.
- Lexware Public API key connection, encrypted at rest.
- Manual date-range sync.
- Stripe balance transaction scan, invoice resolution, PDF download, tax classification, and Lexware voucher upload.
- Review queue for unsupported or incomplete invoices.
- Monthly Stripe fee summary voucher with generated PDF.

## Local setup

1. Copy `.env.example` to `.env`.
2. Set `DATABASE_URL`, `SESSION_SECRET`, `ENCRYPTION_KEY`, `STRIPE_SECRET_KEY`, and `STRIPE_CONNECT_CLIENT_ID`.
3. Run:

```bash
npm install
docker compose up -d postgres
npm run prisma:migrate
npm run dev
```

Lexware test accounts can be created as normal Lexware accounts and used free for 30 days. The Public API uses API keys, not OAuth.

## Important limitations

- Lexware vouchers are created as open; the documented Public API does not provide a payment-write endpoint.
- Only EUR Stripe invoices with an invoice PDF are imported.
- Ambiguous tax/contact/category cases are held in the review queue.
- Stripe fees are aggregated monthly using an app-generated summary PDF.
