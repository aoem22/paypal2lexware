/*
 * Bank2Lexware → Telegram conversion notifier (Cloudflare Worker).
 *
 * The static converters call this endpoint on a successful conversion; the
 * Worker holds the bot token as a secret and forwards a templated message to
 * Telegram. The token never reaches the browser.
 *
 * Secrets (set with `wrangler secret put ...`):
 *   TELEGRAM_BOT_TOKEN   – from @BotFather
 *   TELEGRAM_CHAT_ID     – your user or group chat id
 *
 * Security posture:
 *   - Only requests from the allow-listed origins are accepted.
 *   - The message is templated server-side from a fixed converter whitelist,
 *     so a caller can never inject arbitrary text — worst case is a generic
 *     "X converted" ping. Add a Cloudflare rate-limit rule if ever abused.
 */

const ALLOWED_ORIGINS = [
  'https://www.bank2lexware.de',
  'https://bank2lexware.de',
  'http://localhost:8080', // local testing — remove for stricter production
];

const CONVERTERS = {
  paypal: 'PayPal',
  ebay: 'eBay',
  shopify: 'Shopify',
  amazon_fees: 'Amazon-Gebühren',
  deutsche_bank: 'Deutsche Bank',
  revolut: 'Revolut',
};

function corsHeaders(origin) {
  const allowed = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const cors = corsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405, headers: cors });
    }
    // Defense-in-depth: reject anything not from our site (Origin can be
    // spoofed by non-browser clients, but this blocks other websites).
    if (!ALLOWED_ORIGINS.includes(origin)) {
      return new Response('Forbidden', { status: 403, headers: cors });
    }

    let body = {};
    try { body = await request.json(); } catch (_) {}

    const key = String(body.converter || '').replace(/-/g, '_');
    const label = CONVERTERS[key];
    if (!label) {
      return new Response('Unknown converter', { status: 400, headers: cors });
    }

    const rows = Number.isFinite(body.rows)
      ? Math.max(0, Math.min(10_000_000, Math.floor(body.rows)))
      : null;

    const text = `✅ Konvertierung: ${label}` + (rows != null ? ` — ${rows} Zeilen` : '');

    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
      return new Response('Server not configured', { status: 500, headers: cors });
    }

    const tgRes = await fetch(
      `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }),
      }
    );

    if (!tgRes.ok) {
      return new Response('Telegram error', { status: 502, headers: cors });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  },
};
