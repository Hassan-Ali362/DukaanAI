# WhatsApp Business Platform setup

The integration uses the official Meta WhatsApp Cloud API through `MetaCloudWhatsAppProvider`. The app does not use WhatsApp Web automation.

## Configure a Meta app

1. Create or select a Meta developer app with the WhatsApp product and connect a WhatsApp Business Account and phone number.
2. Configure a long-lived system-user access token with the required WhatsApp messaging and business-management permissions. Set `WHATSAPP_ACCESS_TOKEN` in the deployment secret store.
3. Set `WHATSAPP_PHONE_NUMBER_ID` to the phone number ID from the WhatsApp API setup panel (not the human-readable phone number), and set `WHATSAPP_API_VERSION` to a currently supported Graph API version.
4. Generate a random `WHATSAPP_VERIFY_TOKEN` and set the same value in Meta's webhook subscription and the app environment. Set `WHATSAPP_APP_SECRET` to the Meta app secret.
5. Subscribe the app to the `messages` webhook field. Set the callback URL to `https://<your-domain>/webhook`. Meta first validates it using the GET challenge; subsequent POST requests are checked against the raw-body HMAC signature.
6. Run database migrations and `npm run setup:business`, configure the app's `ADMIN_BUSINESS_ID` to that business, and set `WHATSAPP_PROVIDER=meta-cloud-api`.
7. Send a text and a short voice message from an allowed test number, check webhook acceptance, worker logs, outbound delivery status, and `/healthz`.

Meta changes Graph API versions and permissions. Use the current Meta developer dashboard and official documentation before production rollout; this repository intentionally does not pin a stale API version.

## Incoming behavior

- Inbound text is stored as a queued message. Voice notes are downloaded only when the worker processes the message, size-limited by `MAX_AUDIO_BYTES`, passed to configured STT, and not stored as audio files.
- Each inbound `wamid` is unique per business, so webhook retries cannot create another sale. Delivery status notifications update matching outbound messages.
- The webhook returns after queue insertion; it does not wait for transcription or business processing.
- The provider sends a text reply and, when configured language support allows it, a generated audio reply. Outbound API failures retry the message processing job; review the conversation/outbound state if a provider accepted a message but the response was lost.
- One configured Meta phone-number ID is mapped to the single `ADMIN_BUSINESS_ID` in this application process. Use separate deployments for separate businesses.

An owner can change the WhatsApp reply language for that conversation with messages such as `zuban Urdu`, `zuban Roman Urdu`, `language set to English`, `zuban Punjabi`, or `zuban Pashto`. The dashboard language setting changes the business default and existing conversations. Audio replies still depend on the configured TTS language allowlist.

## Local mock webhook

The demo provider needs no Meta credentials. `GET /webhook` still checks `WHATSAPP_VERIFY_TOKEN`. To submit a development webhook payload, send `X-Demo-Webhook-Token: <WHATSAPP_VERIFY_TOKEN>` to `POST /webhook`. The dashboard's simulator is simpler and available only in `APP_MODE=demo`.

## Security and operations

Terminate TLS in a trusted proxy. Do not expose access tokens or webhook secrets in source control. Configure the proxy to forward the raw request body unchanged so signature verification remains valid. Limit request size, keep the app clock synchronized, and monitor queue rows that reach `failed`. Meta retries transient webhook failures; duplicate detection makes re-delivery safe.

Official references: [WhatsApp Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/), [WhatsApp webhooks](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-whatsapp/).
