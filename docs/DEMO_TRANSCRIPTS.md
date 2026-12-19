# Demo transcripts

The demo mode uses a deterministic interpreter and seeded catalog. These examples demonstrate supported paths and clarification behavior; they are not a claim that the demo parser understands every natural phrasing.

## Initial setup

Demo seed: Rehmat General Store, sugar (`Cheeni`, aliases `sugar`, `chini`, `چینی`), atta, milk, tea, two similarly named Ali customers, and one supplier. The sample seed is restricted to `APP_MODE=demo`.

## Sample messages

| Message | Expected result |
|---|---|
| `50 kilo cheeni add kar do.` | Increase Cheeni stock; confirm the new total. |
| `Aaj 10 kilo cheeni 180 rupay kilo ke hisaab se bechi hai.` | PKR 1,800 cash sale; deduct 10 kg atomically; return new stock. |
| `Ali ko 5 kilo chawal udhaar di 200 rupay kilo.` | Itemized PKR 1,000 credit sale; deduct 5 kg rice and add PKR 1,000 to the matched customer dues. |
| `aaj ki sale kitni hui` | Generate today's sales report; do not ask sale-entry questions. |
| `Ali Khan ko 2000 rupay udhaar de diye.` | Record a credit sale/receivable without stock items; balance belongs to Ali Khan. |
| `Ali Khan ne 1000 rupay wapas kar diye.` | Apply PKR 1,000 as a customer payment; reduce the balance. |
| `Aaj 4500 rupay bijli ka bill diya.` | Record a utilities expense when the configured parser identifies the request. |
| `Aaj ka hisaab batao.` | Report sales, purchases, expenses, collections, dues and profit completeness. |
| `Ali ko paise de diye.` | Ask for amount and whether the account is a customer or supplier; make no entry. |
| `Aaj cheeni bech di.` | Ask quantity and price; make no entry. |
| `cancel last entry` | Show the latest posted entry and reverse it only after an explicit yes. |
| A sale totaling PKR 100,000 or more | Summarize the sale and wait for yes/no before recording it. |

The demo seed begins with Cheeni stock of 50 kg. Run the first stock-add example only if you want a stock increase before sale; re-seed does not reset existing business transactions or inventory.

## Simulated voice

In the dashboard choose one of the eight **Scripted language sample** phrases and load it. When `STT_PROVIDER=mock`, the dashboard chooses **Simulated voice transcript** and sends the phrase through the normal mock STT, intent, and business-operation paths. This tests a fixed transcript, not real speech recognition. For microphone recordings, configure and test a live STT provider first.
