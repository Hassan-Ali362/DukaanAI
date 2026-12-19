# Speech and language coverage

The app separates STT, intent extraction, response rendering and TTS. A detected language or a provider model name is not proof of reliable regional recognition. Quality must be checked with recordings from the intended speakers and accents before live use.

## Default OpenAI-compatible configuration

The checked-in coverage gate applies specifically to the OpenAI endpoint (`STT_BASE_URL=https://api.openai.com/v1`) with `STT_PROVIDER=openai-compatible` and `STT_MODEL=whisper-1`:

| Requested language | Recognition path in this build | Notes |
|---|---|---|
| Urdu | Urdu transcription hint | Language listed by the Whisper reference; accuracy varies. |
| Roman Urdu | Pass Urdu hint | Latin-script Urdu is not a separately verified Whisper language. Test spelling and number accuracy with local speakers. |
| Punjabi | Punjabi transcription hint | `pa` appears in the Whisper language list; regional varieties still need testing. |
| Pashto | Pashto transcription hint | `ps` appears in the Whisper language list; quality is not guaranteed. |
| Sindhi | Sindhi transcription hint | `sd` appears in the Whisper language list; test local audio. |
| Hindi | Hindi transcription hint | `hi` appears in the Whisper language list. |
| English | English transcription hint | `en` appears in the Whisper language list. |
| Saraiki | No verified default STT coverage | The Whisper language list used here does not list Saraiki (`skr`). An explicitly preferred Saraiki voice message receives a text fallback request. |
| Balochi | No verified default STT coverage | The list does not list Balochi (`bal`). An explicitly preferred Balochi voice message receives a text fallback request. |

An unrecognized/automatic language uses the configured provider's automatic detection; it cannot promise language correctness. With the default OpenAI Whisper endpoint, requests outside the checked-in coverage list are rejected by the adapter rather than silently treated as supported. Custom OpenAI-compatible endpoints or models are unverified and require an explicit adapter/coverage review before enabling language-specific transcription.

## Intent and response language

In the dashboard demo, the owner may record a short microphone sample when a non-mock STT provider is configured. The application shows the provider transcript for review before enqueueing the edited text; it does not retain the audio. With `STT_PROVIDER=mock`, use the transcript simulator instead. The real WhatsApp voice path continues to send audio through the worker's STT adapter.

The deterministic demo parser recognizes curated sale phrases in Urdu, Roman Urdu, Punjabi Shahmukhi/Gurmukhi, Pashto, Sindhi, Saraiki, Balochi transliteration and Hindi. It also has a limited stock, purchase, payment and expense lexicon for Punjabi Gurmukhi and Pashto. These are controlled examples and vocabulary rules, not broad conversational AI. For open-ended phrasing, configure an LLM provider; low-confidence rules fall back to it, and returned JSON must still pass strict schema validation and backend business rules.

Urdu-script and Roman Urdu confirmations and clarifications use deterministic templates. Other configured languages may use the live LLM response translator; it is accepted only if the numeric sequence exactly matches the source response. If translation fails or no live LLM is configured, the response falls back to English and must be reviewed for the target audience.

## Text-to-speech

The default configured TTS language list is `ur,hi,en`. These are languages documented by the referenced OpenAI TTS guide for this configuration. `TTS_SUPPORTED_LANGUAGES` controls which languages get audio; all others receive text. Do not add a language code to this variable just because the service returns audio: verify the chosen provider/model's language and pronunciation quality first. `TTS_VOICE` configures the selected voice.

## Provider references

- [OpenAI speech-to-text guide](https://platform.openai.com/docs/guides/speech-to-text) describes transcription models, input and language behavior.
- [Whisper tokenizer language names/codes](https://github.com/openai/whisper/blob/main/whisper/tokenizer.py) is the specific checked-in language-list reference. It includes Urdu, Hindi, Punjabi, Pashto and Sindhi; it does not include Saraiki or Balochi.
- [OpenAI text-to-speech guide](https://platform.openai.com/docs/guides/text-to-speech) describes the supported language caveat and TTS endpoint.

Those references do not establish performance for Pakistani regional accents or business vocabulary. Validate number, quantity, product and payment transcription accuracy before enabling voice-driven financial records. The system's clarification path should remain enabled.
