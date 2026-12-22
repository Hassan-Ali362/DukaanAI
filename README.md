# DukaanAI

DukaanAI is a WhatsApp-first shop record system for small businesses in Pakistan. It processes incoming WhatsApp text and voice messages through a provider pipeline, turns the interpretation into a validated intent, and lets deterministic backend services update inventory and financial records in a PostgreSQL transaction. The optional browser dashboard is for setup, review and development; normal shop activity can stay in WhatsApp.

The app is deliberately conservative around records: missing prices, unresolved customer or supplier names, unsupported speech, and insufficient stock stop the operation and produce a clarification. Money is stored in PKR with integer-paisa calculations. Stock, journals, audit records and financial source records are append-only; corrections use reversals.

## Included

- Node.js 22.12+ TypeScript application, PostgreSQL schema and migrations.
- Sales, credit sales, purchases, inventory adjustments, expenses, income, customer and supplier accounts/payments, and reports.
- Strict Zod intent validation; mock interpreter for the demo and configurable OpenAI-compatible structured-output interpretation for live use.
- Speech, text-to-speech and WhatsApp provider interfaces with local mock implementations and OpenAI-compatible / Meta Cloud API adapters.
- A persistent PostgreSQL work queue with deduplication, `SKIP LOCKED` claims and exponential retries. Redis is not required.
- Token-protected administrative API and a Next.js (App Router) + TypeScript + Tailwind CSS dashboard with business settings, integration health, privacy controls, microphone transcription when a real STT provider is configured, and demo-only message simulation.
- PGlite integration tests that execute the PostgreSQL migration and business flows without an external database.

## Quick start (local demo)

Requirements: Node.js 22.12 or newer, npm, and PostgreSQL 16 or a compatible PostgreSQL server. Docker Compose is an alternative if Docker Engine is running.

1. Copy `.env.example` to `.env`. The defaults are explicitly for a local demo. Replace `ADMIN_API_TOKEN` with a random value of at least 24 characters. Optionally set a different `ADMIN_VIEWER_TOKEN` (also 24+ characters) for read-only dashboard access.
2. Set `DATABASE_URL` to a database and user that can create tables, views, triggers and functions.
3. Install and initialize:

   ```sh
   npm ci
   npm run migrate
   npm run seed
   npm run dev
   ```

4. `npm run dev` starts the Next.js app (dashboard and API). Open [http://localhost:3000](http://localhost:3000) and enter the owner or optional viewer token.

For a production-style local run, run `npm run build`, then `npm start` (set `PORT` to change the port).

The demo seed is blocked in production and creates sample records only when `APP_MODE=demo`. Mock audio uses a `DEMO:` payload rather than real audio bytes, so it exercises queue/intent/business/reply flow but does not measure speech recognition quality. Use the transcript examples in `docs/DEMO_TRANSCRIPTS.md`.

To test browser microphone capture in demo mode, set `STT_PROVIDER=openai-compatible`, provide `STT_API_KEY`, and keep `STT_MODEL=whisper-1`. The dashboard sends the short recording to the configured STT provider, displays the transcript for correction, and queues only the reviewed text. With `STT_PROVIDER=mock`, microphone bytes cannot be transcribed; use the text/sample transcript flow instead.

## Live setup

Live mode requires production credentials and refuses to start with mock providers. It also requires a unique `ADMIN_BUSINESS_ID`, a 64-character hex encryption key, and all enabled provider credentials. Do not reuse demo secrets.

1. Copy `.env.example` to `.env`, then set `NODE_ENV=production`, `APP_MODE=live`, `ADMIN_BUSINESS_ID`, `BUSINESS_NAME`, `BUSINESS_TIMEZONE`, `BUSINESS_PREFERRED_LANGUAGE`, and `BUSINESS_DEFAULT_PAYMENT_TYPE`.
2. Set a strong `ADMIN_API_TOKEN`; generate `DATA_ENCRYPTION_KEY` with a cryptographically secure random generator, for example `openssl rand -hex 32`.
3. Configure non-mock `LLM_PROVIDER`, `STT_PROVIDER`, `TTS_PROVIDER` and `WHATSAPP_PROVIDER`, their API keys and model IDs, plus Meta's `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_API_VERSION`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, and a random `WHATSAPP_VERIFY_TOKEN`.
4. Create an empty PostgreSQL database and set `DATABASE_URL`. Then run:

   ```sh
   npm ci
   npm run migrate
   npm run setup:business
   npm start
   ```

`setup:business` creates the tenant and an owner membership. It is safe to rerun and will not overwrite an existing business. It does not create products or sample transactions. Add the catalog through the dashboard or WhatsApp. The dashboard supports separate owner and read-only viewer bearer tokens, but these are app-level credentials, not individual user accounts or a multi-user identity provider. Keep the dashboard/API behind HTTPS and a trusted network or gateway.

`APP_MODE=live` currently routes one configured Meta phone-number ID to one `ADMIN_BUSINESS_ID` per application instance. The schema and business operations are tenant-scoped, so deploy isolated app instances for separate businesses; this release does not include self-service multi-tenant signup or per-user login.

## Docker Compose

With Docker Engine running:

```sh
cp .env.example .env
# Set a random ADMIN_API_TOKEN and a local POSTGRES_PASSWORD in .env.
docker compose up --build
```

Compose starts PostgreSQL, waits for its health check, applies migrations, seeds only in demo mode, then starts the app. PostgreSQL data is stored in the named `postgres_data` volume. Live mode uses the same Compose file, but production validation still requires the live environment and provider credentials. Do not publish a live dashboard port to the public internet without HTTPS and network access controls.

## Operations

- `GET /healthz` reports database and WhatsApp adapter health.
- `npm run migrate` applies pending SQL files in order and records them in `schema_migrations`.
- `npm run setup:business` creates the configured live tenant and owner membership.
- `npm run seed` is only for non-production demo mode.
- `npm test` runs unit and PGlite integration tests; `npm run typecheck` checks TypeScript.
- The dashboard transaction form records sales, purchases, expenses, income, stock adjustments and customer/supplier payments through the same deterministic service used by WhatsApp. Browser microphone capture transcribes audio with the configured STT provider and shows the transcript for review before queueing it as text. Mock STT deliberately rejects real recordings; use the transcript simulator for no-credential demos.
- Queue retries stop after five attempts; inspect failed inbound rows and service logs before retrying operationally.
- Financial transactions are not deleted. Use the authenticated `POST /api/transactions/:id/reverse` endpoint with a reason.

## Provider boundaries

Provider configuration is explicit in `.env.example`; credentials are never stored in source. `docs/VOICE_LANGUAGE.md` documents the verified default provider language coverage and fallbacks. The OpenAI-compatible adapters target the documented `/chat/completions`, `/audio/transcriptions`, and `/audio/speech` endpoints. Only the `whisper-1` model uses the checked-in verified language list. A custom provider/model requires its own coverage review and adapter configuration.

This repository includes mock providers so the local product can be exercised without external accounts. Real Meta, LLM, STT and TTS calls require credentials and were not exercised in this environment. The Meta Cloud API adapter is not represented as a verified production integration until configured against a real Meta app and phone number.

## Documentation

- [Architecture and data integrity](docs/ARCHITECTURE.md)
- [Acceptance status and remaining external validation](docs/ACCEPTANCE_STATUS.md)
- [Dashboard design system](design-system/dukaanai/MASTER.md)
- [HTTP API](docs/API.md)
- [WhatsApp Cloud API setup](docs/WHATSAPP.md)
- [Speech and language coverage](docs/VOICE_LANGUAGE.md)
- [Multilingual demo transcripts](docs/DEMO_TRANSCRIPTS.md)
- [Regional language voice test phrases](docs/MULTILINGUAL_TRANSCRIPTS.md)
- [Assignment 03 no-credential demo guide](docs/ASSIGNMENT_03_DEMO_GUIDE.md)

## Hosting on Vercel

Set `DATABASE_URL` (a hosted PostgreSQL, migrated with `npm run migrate` and, for a demo, `npm run seed`), `ADMIN_API_TOKEN` (24+ characters), `ADMIN_BUSINESS_ID`, `APP_MODE=demo` and `ALLOW_PUBLIC_DEMO=true`. Without `ALLOW_PUBLIC_DEMO`, production refuses demo mode. Queued messages are processed after each webhook or simulator request.
