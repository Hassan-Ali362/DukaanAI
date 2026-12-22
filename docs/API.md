# HTTP API

Base URL is the app origin. JSON is UTF-8. Business API routes require `Authorization: Bearer <ADMIN_API_TOKEN>` unless marked public. If `ADMIN_VIEWER_TOKEN` is set, it grants GET-only access; all write methods return 403. These app-level tokens do not represent individual user identities. The app binds to `0.0.0.0`; expose it only behind HTTPS and an access-controlled network for live deployments. Error bodies have `{ "error": "..." }`; validation errors are intentionally summarized without internal details.

## Public routes

| Method and path | Purpose |
|---|---|
| `GET /healthz` | Up/down status. Database and provider details only with a dashboard token. |
| `GET /webhook?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...` | Meta webhook verification. |
| `POST /webhook` | Meta webhook; checks `X-Hub-Signature-256` using the raw body. In mock mode, send `X-Demo-Webhook-Token`. Enqueues supported inbound messages and processes delivery statuses. |
| `GET /api-docs` | Markdown copy of this API document (requires a dashboard token). |

Webhook success means the message was durably accepted into the queue; business processing and outbound replies happen asynchronously. Duplicate provider message IDs are acknowledged without reprocessing.

## Authenticated routes

| Method and path | Purpose / body |
|---|---|
| `GET /api/overview` | Today's summary, low stock, recent transactions, party dues and preferences. |
| `GET /api/session` | Returns the current token role (`owner` or `viewer`) and configured business ID. |
| `GET /api/integrations/health` | Adapter mode and health state; does not expose secrets. |
| `GET /api/reports?period=today\|week\|month\|all` | Ledger-based financial facts and profit completeness. |
| `GET /api/products` | Active catalog, aliases, current inventory and prices. |
| `POST /api/products` | `{name, unit, sellPrice?, costPrice?, minimumStock?, aliases?}`. Unit: `kg`, `g`, `l`, `ml`, `piece`, `packet`, `carton`. |
| `PATCH /api/products/:id` | `{sellPrice?, costPrice?, minimumStock?, aliases?}`. Prices must be positive when supplied. |
| `GET /api/transactions` | Latest 100 transactions. |
| `POST /api/operations` | Records one validated sale, purchase, expense, income, customer/supplier payment, or stock adjustment through the deterministic business service. Send an `Idempotency-Key` header for safe retries. |
| `POST /api/transactions/:id/reverse` | `{reason}`; appends reversal records. |
| `GET /api/audit` | Latest 100 business audit entries. |
| `GET /api/conversations` | Recent conversation logs with sender phone omitted. Transcript access is still sensitive; protect the dashboard. |
| `GET /api/customers`, `GET /api/suppliers` | Names and ledger-derived balances. |
| `POST /api/customers`, `POST /api/suppliers` | `{name}`. |
| `GET /api/settings` | Business name, timezone, language, default payment and stock policy. |
| `PATCH /api/settings` | Any non-empty subset of `{preferredLanguage, defaultPaymentType, allowNegativeStock}`. Payment default is `cash` or `credit`. |
| `POST /api/demo/messages` | Demo mode only: `{text, type?: "text"\|"audio", messageId?}`. Audio text is wrapped as a mock transcript. |
| `POST /api/demo/voice/transcribe` | Demo mode only: `{audioBase64, mimeType}`. Requires a non-mock STT provider; audio is transcribed in memory, returned for review, and not stored. Submit the reviewed transcript to `/api/demo/messages` as text. |

`POST /api/operations` accepts only the following operation fields: `intent`, `productName`, `quantity`, `unit`, `unitPrice`, `paymentType`, `customerName`, `supplierName`, `amount`, `category`, and `description`. Required fields depend on the operation; conditional validation rejects incomplete entries before the business service runs. For example:

```json
{
  "intent": "RECORD_SALE",
  "productName": "cheeni",
  "quantity": 10,
  "unit": "kg",
  "unitPrice": 180,
  "paymentType": "cash"
}
```

Credit sales require `customerName`; credit purchases require `supplierName`; customer and supplier payments require their respective name plus `amount`. Product and account names resolve only within the configured business.

Financial operations invoked through WhatsApp use the inbound provider message ID as the idempotency key. Dashboard create requests can use an `Idempotency-Key` header; absent one, the server generates a unique key.

## Example demo call

```sh
curl -X POST http://localhost:8080/api/demo/messages \
  -H 'Authorization: Bearer replace-with-a-long-random-token' \
  -H 'Content-Type: application/json' \
  -d '{"type":"text","text":"Aaj 10 kilo cheeni 180 rupay kilo ke hisaab se bechi hai."}'
```

Then refresh overview/transactions after a moment; the response is queued asynchronously. `/api/docs` also returns this document but requires the admin bearer token.
