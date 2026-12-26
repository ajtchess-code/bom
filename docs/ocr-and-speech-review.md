# BOM OCR and speech review

## Scoreboard names

The first improvement to test is a Korean PaddleOCR recognition model for name crops. The cached PP-OCRv6 Small dictionary contains zero Hangul syllables and zero Cyrillic characters. Extra contrast passes cannot recover characters outside that dictionary.

A local smoke test fed clean, single-line names rendered with Sharp at font size 28 through `runOcr`. Confidence is rounded. These results describe the recognizer alone. The full scoreboard pipeline combines multiple readings and roster evidence.

| Input | Standard result | Confidence |
| --- | --- | --- |
| [BOM] Litefoot | [BOM] Litefoot | 100% |
| [FAT] SaltyBall | [FAT] SaltyBall | 99% |
| [BOM] 바다사자 | [BOM] | 79% |
| [BOM] Лисёнок | [] | 97% |
| [BOM] 海神殿 | [BOM] 海神殿 | 98% |

The existing Cyrillic reader recovered Лисёнок at 98% confidence but read the guild tag as Cyrillic ВОМ. A high score can accompany missing characters or the wrong alphabet.

1. Strip the guild tag before testing how much of a name survived. Flag tag-only reads, disagreement and missing text in a visibly occupied crop. Run the appropriate Paddle language model on those crops and retain the original evidence.
2. Check the guild tag separately against the catalogue. Preserve mixed-script player spellings and send ambiguous matches to review. Never assign credit on confidence alone.
3. Measure exact player and guild matches, incorrect automatic links, missing rows and processing time against officer-confirmed screenshots grouped by battle, resolution and script. Try stopping early when two independent numeric crops agree. The full retry path currently schedules eleven crop reads before additional checks.

## Live captions

The default is automatic model selection. Inspect the startup log for the selected model, runtime and measured speed. Silero gates each phrase before transcription. Medium is available through `MISFIT_WHISPER_MODEL=medium`.

The local test used the cached quantized Whisper Medium model, native ONNX with four threads, automatic language selection, and mono 16 kHz FFmpeg Flite speech using the SLT voice. Silero accepted all four phrases. Timing covers feature extraction and transcription only.

| Spoken command | Audio | Recognition | Result |
| --- | ---: | ---: | --- |
| Turn left | 1.09 s | 6.47 s, first run | Turn left. |
| Hold fire | 1.21 s | 4.18 s | Hold fire |
| Enemy ships heading two seven zero | 2.29 s | 3.86 s | Enemy ships heading 270 |
| Heavy shot on the left | 1.50 s | 4.00 s | Heavy shot on the left. |

With one recognizer and a 3.5-second queue deadline, another speaker can expire while waiting for Medium. The deadline applies before work begins. A four-second inference can still finish when it starts immediately.

1. On the host, record aggregate queue wait, recognition time, time to first caption and dropped phrases by model. Keep raw audio and transcripts out of operational logs.
2. Compare automatic selection, Small and Medium on the same consented clips, including overlapping speakers. Score headings, numbers, negations and ship names separately. Select the fastest model that preserves these calls. If Medium is required and misses the deadline, benchmark a dedicated inference worker with more compute.
3. Test short commands near the 200 ms audio cutoff and words split at three seconds. Compare a short overlap with duplicate-word removal against the current boundary logic before changing live timing.

Synthetic examples cannot establish live Discord accuracy or Novonode throughput. This review leaves recognition settings unchanged.
