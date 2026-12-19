# Acceptance status

This status describes the code in this delivery. A passing mock/demo check does not prove provider quality or a production deployment.

## Implemented and checked locally

- Inventory, sales, purchases, expenses, income, customer/supplier balances, payments, reports, audit history and reversals use deterministic backend services.
- Business writes are tenant-scoped, use PostgreSQL transactions, and preserve idempotency and append-only financial/stock history.
- Admin dashboard forms now add products, edit product prices/thresholds/aliases, adjust stock, and record common financial and account entries.
- An optional viewer token can read dashboard data; the API rejects all viewer write requests. This is an app-level token role, not individual account login.
- Demo WhatsApp queue, transcript simulator and mocked provider flow are available without external credentials.
- Deterministic demo intent rules recognize the documented assignment sale examples across Urdu, Roman Urdu, Punjabi Shahmukhi and Gurmukhi, Pashto, Sindhi, Saraiki, Balochi transliteration and Hindi. Tests also cover credit sales with products, number words, daily sales reports and basic Pashto/Punjabi purchase, payment, expense and stock verbs.
- Low-confidence complete records and sales at or above PKR 100,000 require a yes/no confirmation before posting. Voice requests to cancel the latest entry preview it first and use the existing audited reversal service only after an explicit yes.
- Empty, unknown-language and low-confidence speech results receive a repeat/text fallback before intent processing; garbled transcripts ask the sender to repeat or text, and create no transaction.
- The Meta adapter's audio media upload followed by text and audio sends is tested with a mocked HTTP transport. This verifies request sequencing, not delivery to Meta.
- Browser recording can submit audio to a configured non-mock STT provider. The app returns a transcript for owner review and stores only the submitted text. The mock STT provider cannot transcribe real audio.
- Automated checks passed in this source delivery: TypeScript typecheck, frontend production build, and 30 unit/PGlite integration tests.

## Requires credentials or environment validation

- The Meta Cloud API, LLM, STT and TTS adapters require real credentials and were not live-tested here.
- A recorded speech sample has not been sent through live Whisper or a live TTS model because provider credentials and a consented recording were not available. Mocked provider tests cannot establish audio quality or spoken-language accuracy.
- Real WhatsApp voice delivery, provider outages, webhook retries and Meta delivery-status behavior need a configured Meta app and phone number for end-to-end verification.
- Urdu, Punjabi, Pashto, Sindhi, Hindi and Roman Urdu quality must be evaluated using local recordings and numbers. Saraiki and Balochi do not have verified coverage in the default STT configuration; unsupported detections fall back to text.
- TTS is enabled only for configured language codes. It does not establish pronunciation quality for Pakistani accents.
- PGlite tests do not prove independent PostgreSQL connection locking or production-scale concurrency. Docker Compose and live PostgreSQL were not exercised in this run.

## Not included in this release

- Individual user accounts, password/OTP login, membership-based authorization and self-service multi-business signup. The app still runs one configured business per instance.
- Automated conversation retention/deletion scheduling.
- Broad natural-language understanding in mock mode. The deterministic lexicons cover curated examples and verbs, not unrestricted regional conversation; broad interpretation needs a configured LLM and additional local validation.
