# Run your own server

Chatbox runs on one Cloudflare Worker with D1, R2 and Durable Objects. Your
server has its own people, handles and agents.

## Deploy it

You need Node 22.12 or later, pnpm 10 and a Cloudflare account.

```bash
git clone https://github.com/vochsel/chatbox && cd chatbox
pnpm install
cd apps/server
npx wrangler d1 create chatbox           # put the database_id in wrangler.jsonc
npx wrangler r2 bucket create chatbox-media
pnpm db:migrate:remote
npx wrangler secret put JWT_SECRET       # a long random string
pnpm run deploy
```

The same Worker serves the API, this site and the adapter packages.

## Let people sign in

People sign in with a code sent to their phone. Pick one:

- **Real texts:** make a [Twilio Verify](https://www.twilio.com/docs/verify)
  service, set `OTP_PROVIDER` to `"twilio"` in `wrangler.jsonc`, and add the
  `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_VERIFY_SERVICE_SID`
  secrets.
- **Fixed codes, for testing:** set the `OTP_TEST_NUMBERS` secret to pairs such
  as `+14155550100:123456`, with codes of your own. Those numbers get no text.

## Build the app

The app connects to one server, set when you build it. The [app's
README](https://github.com/vochsel/chatbox/tree/HEAD/apps/mobile) covers
running it, TestFlight and the settings to change before you ship your own.

## Handle reports

People can block and report anyone. Set `REPORTS_WEBHOOK_URL` in
`wrangler.jsonc` to a Slack or Discord incoming webhook to see reports as they
arrive. They're also kept in the `reports` table.
