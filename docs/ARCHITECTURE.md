# Architecture

## Request and processing path

```text
Meta webhook or demo simulator
  -> signature/token and payload validation
  -> tenant mapping + unique WhatsApp provider message ID
  -> PostgreSQL inbound queue
  -> worker claims one queued message with FOR UPDATE SKIP LOCKED
  -> download/transcribe audio when needed
  -> intent provider returns JSON -> strict Zod validation
  -> deterministic business service, transaction and audit/journal writes
  -> localized text + optional TTS -> WhatsApp provider
```

The optional dashboard microphone flow captures audio in the browser only after the owner starts recording. In demo mode, a configured non-mock STT provider transcribes the audio in memory; the transcript is returned for review and correction, then queued as text only after the owner submits it. The browser audio is not written to the database or disk. Mock STT cannot transcribe real microphone recordings. An explicitly configured unsupported language is rejected with a text fallback message.

The HTTP server, worker, providers and business operations are separated into small TypeScript modules. PostgreSQL is the only runtime datastore and queue, keeping deployment compact. The app has a `SpeechToTextProvider`, `TextToSpeechProvider`, `WhatsAppProvider`, and an `IntentInterpreter`; mock and network adapters implement those boundaries.

## Administrative dashboard

The optional dashboard is a React + TypeScript client styled with Tailwind CSS and the semantic tokens in `design-system/dukaanai/tokens.css`. `npm run dev` starts the Node API and Vite client separately; Vite proxies `/api`, `/webhook`, and `/healthz` to the configured API port. `npm run build` writes static assets to `dist/client`, which the Node server serves in production and in Docker. Dashboard data and calculations remain API-backed; the client does not compute financial totals.

The light and dark themes share semantic color tokens. The interface uses responsive navigation, labeled forms, visible focus, reduced-motion rules, transcript privacy controls, and explicit empty/loading/error states. Owners can record inventory adjustments and common financial/account entries from the ledger page; these use the same validated deterministic business service as WhatsApp.

## Trust boundaries

- Webhook transcripts and LLM output are untrusted. The prompt treats transcripts as data, the Zod schema rejects unknown properties, and a backend intent allowlist maps validated fields to deterministic methods. The LLM receives no SQL or database credentials.
- The webhook uses Meta's HMAC SHA-256 signature over the raw request body in live mode. Demo mode requires a separate header token.
- Administrative endpoints require a bearer token checked with constant-time comparison and are rate limited per source IP. Static dashboard assets and `/api-docs` are public; no business records are returned by those routes.
- An optional `ADMIN_VIEWER_TOKEN` grants GET-only dashboard access. The owner and viewer credentials are app-level role tokens, not individual accounts or a substitute for an identity provider; write routes reject viewer credentials on the server.
- Sender phone numbers are encrypted using AES-256-GCM. Conversation lookup uses a keyed HMAC; application logs redact the phone number and omit transcript contents. Audio bytes are processed in memory and not retained.
- All business queries include a business ID, foreign keys include tenant ID for dependent records, and the configured WhatsApp phone-number ID resolves to one business per app instance.

## Accounting and inventory source of truth

- `business_transactions` owns idempotency keys and status. A duplicate key returns the prior result rather than inserting a second record.
- Business source tables (sales/items, purchases/items, payments, expenses, income) describe activity. The balanced, append-only `journal_entries` and `ledger_postings` record its accounting effect. Customer and supplier balances are derived from ledger views, not maintained in a second mutable balance column.
- A journal entry must balance before commit. Amounts use PostgreSQL `numeric(14,2)` and integer paisa in TypeScript. Quantities are stored at three decimal places and converted to a canonical product unit.
- Inventory rows hold the current quantity. Append-only stock movements explain every opening, sale, purchase, adjustment and reversal. Sales lock all participating product and inventory rows in stable product-ID order, aggregate repeated lines by product, verify stock, then post sale, stock and journal rows within one transaction.
- Stock deductions also use a conditional numeric decrement, so the database rechecks available quantity when applying the write. The PGlite suite verifies stock-shortage rollback and repeated-line aggregation; its in-process test pool does not model independent PostgreSQL connections, so it does not establish real cross-connection lock behavior.
- Reversals append reversal postings and stock movements, update the original transaction's status once, and preserve its source record/audit history.
- Unit conversion is intentionally bounded to kg/g, l/ml, and like-for-like count units. The system does not guess conversions between packet/carton/piece without a catalog-defined pack size.
- Gross profit is sales net of discounts minus known item cost snapshots. Net profit subtracts expenses and adds other income. If any sold product lacks a cost snapshot, reports flag profit as incomplete.

## Reliability and deployment boundaries

Inbound webhook IDs are unique per tenant. The webhook responds after durable queue insertion; the worker retries external failures with exponential backoff and stops after five attempts. Financial work runs in one PostgreSQL transaction. There is no Redis service in this version.

The owner token authorizes the configured business instance as a whole. `users` and `business_memberships` retain setup membership data, but this release does not implement individual user login or self-service multi-tenant onboarding. The optional viewer token provides a limited read-only role. Deploy a separate app instance and credentials per business.

## Known limits

- Built-in `mockInterpret` is a small, explicit demo parser, not an LLM. Use a configured structured-output LLM provider for broad conversational understanding.
- Provider availability, language quality, regional accent performance, and delivery reliability vary; see [VOICE_LANGUAGE.md](VOICE_LANGUAGE.md). Unsupported languages receive a text fallback or a request to send text.
- The mock audio simulator stores a transcript in a `DEMO:` payload. Browser microphone transcription requires a configured non-mock STT provider and is available only in demo mode; actual WhatsApp audio is transcribed by the worker when a real provider is configured.
- The Meta adapter and real provider adapters have not been validated against live credentials in this delivery environment.
- There is no automated deletion/retention scheduler yet. Apply an operational retention policy to conversation data and database backups before storing real customer messages at scale.
