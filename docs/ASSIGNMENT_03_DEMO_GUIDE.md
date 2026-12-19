# Assignment 03: no-credential demonstration

This guide demonstrates the business workflow without Meta WhatsApp credentials. The dashboard submits a simulated inbound WhatsApp message to the same backend queue and business services used by the webhook. It is a development demonstration; it does not connect to a WhatsApp number.

## Start the local demo

1. Install Node.js 22.12 or newer and start PostgreSQL. Docker users can run `docker compose up -d --wait postgres`.
2. In PowerShell, from the project folder, copy `.env.example` to `.env` if needed. Keep `APP_MODE=demo` and all four providers set to `mock`. Set a private `ADMIN_API_TOKEN` of at least 24 characters. If port 8080 is blocked on your computer, set `PORT=8081` in `.env`.
3. Run:

   ```powershell
   npm ci
   npm run migrate
   npm run seed
   npm run dev
   ```

4. Open `http://127.0.0.1:5173` and sign in with the `ADMIN_API_TOKEN` value from `.env`.

## Demonstrate the assignment scenario

1. In **Integration health**, show that the services are marked `mock`. This makes the demo boundary visible.
2. In **Try the assistant**, select **Roman Urdu** under **Scripted language sample**, then click **Load phrase**. With mock STT, this sets the message type to **Simulated voice transcript**.
3. Click **Send message** and wait for processing. The seeded shop starts with 50 kg of Cheeni. The sale should record PKR 1,800 and leave 40 kg in stock.
4. Open **Transactions**, **Inventory**, and **WhatsApp log** to show the resulting sale, stock movement, and assistant reply. In the WhatsApp log, reveal messages and click **Read aloud on this device** on an assistant reply if a suitable system voice is installed. Roman Urdu can fall back to an installed English voice.
5. For a clarification demonstration, submit `Ali ko paise de diye.` The assistant should request the missing amount and account type; no transaction should be recorded.
6. Run `npm test` to demonstrate the curated sale examples for all assignment languages and the Gurmukhi Punjabi example, plus credit sales, report precedence, safety confirmations, reversals, adapter request sequencing and financial integration coverage.

Use a clean demo database before repeating the sale so the starting stock is 50 kg. The seed command does not reset previous inventory movements.

## What this demonstrates—and what it does not

- The simulated inbound message uses the application queue, mock speech-transcript path, intent validation, product lookup, deterministic transaction service, database, and mock reply path.
- The eight language examples are fixed transcripts, not eight live speech-recognition models. Passing their tests does not establish broad conversational accuracy.
- **Read aloud on this device** uses browser-installed speech voices. It is a local playback aid, not WhatsApp audio delivery.
- A live WhatsApp conversation, microphone transcription, and provider-generated audio require real provider credentials and account setup. The mock provider does not send messages to a phone.

See [WhatsApp setup](WHATSAPP.md) and [speech coverage](VOICE_LANGUAGE.md) before describing any provider as live.
