# Telegram conversion notifier (Cloudflare Worker)

Sends a Telegram message to you whenever someone successfully converts a file on
bank2lexware.de. The static site calls this Worker; the Worker holds the bot
token as a secret and forwards a templated message to Telegram — the token is
never exposed in the browser.

```
browser (conversion) ──POST──▶ this Worker ──▶ Telegram sendMessage ──▶ your chat
                                (holds token)
```

## One-time setup

### 1. Create the Telegram bot + get your chat id
1. In Telegram, message **@BotFather** → `/newbot` → follow prompts → copy the **bot token** (looks like `123456:ABC-DEF...`).
2. Send any message to your new bot (or add it to a group and send a message there).
3. Get your **chat id**: open `https://api.telegram.org/bot<BOT_TOKEN>/getUpdates` in a browser and read `result[].message.chat.id`. (For a group it's a negative number.)

> You keep the token yourself — it goes into the Worker as a secret below and is never committed to the repo or shipped to the browser.

### 2. Deploy the Worker
```bash
npm install -g wrangler        # if not installed
cd telegram-notify-worker
wrangler login                 # opens Cloudflare auth in your browser
wrangler secret put TELEGRAM_BOT_TOKEN   # paste the bot token when prompted
wrangler secret put TELEGRAM_CHAT_ID     # paste the chat id when prompted
wrangler deploy
```
`wrangler deploy` prints the Worker URL, e.g. `https://b2l-telegram-notify.<your-subdomain>.workers.dev`.

### 3. Point the site at the Worker
In the repo root `index.html`, set the endpoint constant near the top of the main script:
```js
var CONVERSION_NOTIFY_URL = 'https://b2l-telegram-notify.<your-subdomain>.workers.dev';
```
While this is empty, the site does nothing (no broken requests) — it only starts notifying once the URL is set.

### 4. Test
```bash
curl -X POST https://b2l-telegram-notify.<your-subdomain>.workers.dev \
  -H 'Content-Type: application/json' \
  -H 'Origin: https://www.bank2lexware.de' \
  -d '{"converter":"paypal","rows":42}'
```
You should get `{"ok":true}` and a Telegram message: `✅ Konvertierung: PayPal — 42 Zeilen`.

## Notes
- **Allowed origins** are set in `src/worker.js` (`ALLOWED_ORIGINS`). `http://localhost:8080` is included for local testing — remove it for stricter production.
- **Abuse:** the Worker only sends a fixed template from a 6-item converter whitelist, so the worst a bad actor can do is trigger a generic "X converted" ping. If that ever happens, add a Cloudflare **Rate Limiting** rule on the Worker route.
- **Privacy:** the browser talks only to this Worker (your infrastructure); it never contacts Telegram directly, and no personal data is sent — just which converter ran and an optional row count.
- **Cost:** Cloudflare Workers' free tier (100k requests/day) is far above what this needs.
