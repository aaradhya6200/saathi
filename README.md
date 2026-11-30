# Saathi

Website and operations dashboard for Saathi: book a verified helper by the hour.

## What's in it

**Public site**
- `/`: home page (services, pricing with estimator, safety, FAQ)
- `/book`: booking form. Each booking gets a code like `SA-7K3P9`.
- `/track`: families check status, helper and updates with the code and phone number
- `/join`: helper application form

**Admin** (`/admin`, password protected)
- Overview: new requests, upcoming bookings for the next 7 days, applications, this month's revenue
- Bookings: search and filter, assign a helper, change status, post updates the family sees, enter time used and purchases (the bill is calculated automatically), mark as paid, private notes
- Helpers: move applicants through Applied → Interview → Active, mark police verification

**Backend**
- API: `POST /api/bookings`, `POST /api/track`, `POST /api/helpers`
- Database: Prisma ORM. SQLite locally, Postgres in production
- Input validation, spam honeypot, per-IP rate limits, signed admin session cookie
- Optional webhook notification (Slack/Discord/Zapier) for every new booking and application

**AI assistant** (home page and `/book`)
- Tap the mic or type in any language ("aaj raat ko saaf safai karwana hai"). Whisper turns speech into text, gpt-oss (open-weight) works out the services, date, time and hours, and the app ranks the best active helpers (area, language, experience, availability, free that day).
- `POST /api/ai/suggest`, code in `src/lib/ai.ts`. The services it can suggest are in `src/lib/services.ts`.
- Uses open-source models through any OpenAI-compatible endpoint (Groq by default; OpenRouter, Together or a local Ollama also work). Only the request text is sent, never phone numbers.

**WhatsApp booking bot** (`/api/whatsapp`)
- Customers message the Saathi WhatsApp number in any language, by text or voice note. The bot suggests services, time and a Saathi with buttons (Book / Change time / Change details), asks for the address or a 📍 location, books, and replies with the Saathi's name, work types and a tracking link.
- Updates posted in the admin (helper assigned, status, completed bill) are also sent to the customer on WhatsApp.
- Code: `src/lib/whatsapp/` (Meta API, conversation memory, flow). Conversation memory is the `WaSession` table.
- Setup: Meta app with the WhatsApp product → set the `WHATSAPP_*` variables → in Meta, Webhook URL `https://<site>/api/whatsapp`, Verify token = `WHATSAPP_VERIFY_TOKEN`, subscribe to **messages**.
- Local test without Meta: `WHATSAPP_DRY_RUN=1 npm run dev`, then POST WhatsApp-shaped JSON to `/api/whatsapp`; the replies come back in the response instead of being sent.

Prices live in one place: `src/lib/pricing.ts`.

## Run it on your computer

Put the two Neon connection strings (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`) in `.env`, then:

```bash
npm install
npx prisma migrate deploy  # creates the tables (safe to run again)
npm run dev
```

Tip: in Neon, create a separate "dev" branch of the database for local testing so test bookings don't mix with real ones.

Open http://localhost:3000. The admin is at http://localhost:3000/admin, and the password is `ADMIN_PASSWORD` in `.env`.

Browse the raw database with `npm run db:studio`.

## Settings (`.env`)

| Name | What it does |
|---|---|
| `DATABASE_URL` | Neon pooled connection string (used by the app) |
| `DATABASE_URL_UNPOOLED` | Neon direct connection string (used for migrations) |
| `ADMIN_PASSWORD` | Admin login password. **Change it.** |
| `SESSION_SECRET` | Long random string for signing logins: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `NOTIFY_WEBHOOK_URL` | Optional. Slack or Discord incoming-webhook URL to get pinged for each booking |
| `AI_API_KEY` | Turns on the AI assistant (mic + text box). Free key from https://console.groq.com/keys |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | WhatsApp booking bot (Meta Cloud API). See above |
| `SITE_URL` | Optional. Your site's address, for tracking links in WhatsApp replies |
| `AI_BASE_URL`, `AI_MODEL`, `AI_FALLBACK_MODEL`, `AI_STT_MODEL` | Optional. Any OpenAI-compatible endpoint and open-source models. Defaults: Groq, `openai/gpt-oss-120b`, `openai/gpt-oss-20b` (used when the main model is busy), `whisper-large-v3` |

## Hosting on AWS Amplify (recommended: same AWS region as the Neon database)

1. AWS Console → region **US East (Ohio) us-east-2** (top right) → **AWS Amplify** → **Create new app** → **GitHub** → authorize → pick `saathi`, branch `main`.
2. Amplify detects Next.js and uses `amplify.yml` from this repo.
3. **Advanced settings → Environment variables**: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `ADMIN_PASSWORD`, `SESSION_SECRET` (optional `NOTIFY_WEBHOOK_URL`).
4. **Save and deploy**. Each build applies database migrations, then builds. Every push to `main` redeploys.
5. Custom domain: Amplify → **Hosting → Custom domains**.

## Hosting (Google Cloud Run + Neon Postgres)

The whole app (website, API and admin) runs as one container on Cloud Run in Columbus, Ohio (`us-east5`).
The database is Neon Postgres (free tier) in AWS US East (Ohio, `us-east-2`). Keep the app and the database in the same
area: each page makes several database queries, so a long app↔database distance slows every page down.
(Neon has no Mumbai region. If you move the database to Singapore later, move Cloud Run to `asia-southeast1` with it.)

**Option A: from the browser (no tools on your computer)**

1. Neon: sign up at https://neon.tech, create a project in **AWS US East 2 (Ohio)**, and copy two connection strings from **Connect**: the pooled one (host contains `-pooler`) and the direct one (pooling switched off).
2. Google Cloud: https://console.cloud.google.com → create a project → link a billing account (required even for the free tier).
3. **Cloud Run → Deploy container → Service → Continuously deploy from a repository** → set up Cloud Build → connect GitHub → pick this repo, branch `main`, build type **Dockerfile** (path `/Dockerfile`).
4. Region `us-east5` (Columbus), **Allow unauthenticated invocations**.
5. Under **Containers → Variables & secrets**, add `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `ADMIN_PASSWORD`, `SESSION_SECRET` (and optionally `NOTIFY_WEBHOOK_URL`). Container port: `8080`.
6. Create. The first build takes about 5 minutes. Database tables are created automatically when the container starts.

After that, every `git push` to `main` builds and deploys a new version.

**Option B: from the terminal** (needs the `gcloud` CLI, logged in with `gcloud auth login`)

```bash
cp env.yaml.example env.yaml   # fill in the values
./deploy.sh
```

**Custom domain:** Cloud Run → your service → **Integrations / Domain mappings**, or put the service behind a load balancer.

## Not built yet

- Online payment (Razorpay/UPI links). Payments are marked manually in the admin.
- Automatic WhatsApp/SMS messages to customers (needs a WhatsApp Business API provider such as Gupshup or Interakt).
- Helper mobile app with live GPS location. Updates are posted by the team from the admin.
- Several admin accounts. There is one shared password today.
