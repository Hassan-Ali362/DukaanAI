# Multilingual voice test phrases

These are **curated scripted demo phrases**, not a claim of broad language understanding or speech-recognition accuracy. The local deterministic demo interpreter recognizes these exact sale examples and normalizes them to the same structured operation. Ask fluent speakers from the intended region to correct the wording and record consenting sample audio before using these for an accuracy evaluation.

Each phrase expresses: “Today I sold 10 kg of sugar at PKR 180 per kg.” Punjabi is shown in both Shahmukhi and Gurmukhi scripts; Roman Urdu is also included. Digits and transliterations are included to make the quantities easy to compare during testing.

| Language | Example transcript |
|---|---|
| Urdu | آج 10 کلو چینی 180 روپے فی کلو کے حساب سے بیچی ہے۔ |
| Roman Urdu | Aaj 10 kilo cheeni 180 rupay kilo ke hisaab se bechi hai. |
| Punjabi (Shahmukhi) | اج 10 کلو چینی 180 روپے فی کلو دے حساب نال وِچی اے۔ |
| Punjabi (Gurmukhi) | ਅੱਜ 10 ਕਿਲੋ ਖੰਡ 180 ਰੁਪਏ ਕਿਲੋ ਵੇਚੀ। |
| Pashto | نن مې 10 کیلو بوره په یو کیلو 180 روپۍ خرڅه کړه. |
| Sindhi | اڄ مون 10 ڪلو کنڊ 180 رپيا في ڪلو جي حساب سان وڪڻي. |
| Saraiki (illustrative) | اڄ 10 کلو چینی 180 روپئے فی کلو دے حساب نال ویچی۔ |
| Balochi (illustrative Latin transliteration) | Man emroz 10 kilo shakk, har kilo 180 rupya, forokht kanag. |
| Hindi | आज 10 किलो चीनी 180 रुपये प्रति किलो के हिसाब से बेची है। |

For each local evaluation, check the transcript fields separately: product identity, quantity, unit, unit price, payment status, and language. The expected structured facts are `product=Cheeni`, `quantity=10`, `unit=kg`, `unit_price=180`, `currency=PKR`; the payment default is the configured business policy. If speech or payment status is uncertain, the expected outcome is a clarification and no transaction. Scripted phrase tests do not establish real-world accuracy, general conversational coverage, or STT/TTS support for all listed languages.
