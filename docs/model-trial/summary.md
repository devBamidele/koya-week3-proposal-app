# Model trial (prompt p2, 2026-12-28)

4 inputs × 6 settings × 2 repeats = 48 calls. Total cost $0.82.

| Model | Effort | Runs OK | Clean runs* | Invented figures | Gap markers on complete input | Length breaches | Leaks (trap) | Supporting facts used (of 4) | Median time | Median output tokens | Cost per draft |
|---|---|---|---|---|---|---|---|---|---|---|---|
| claude-opus-5-6 | low | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 3.0 | 7.7 s | 920 | $0.0310 |
| claude-opus-5-6 | medium | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 3.5 | 10.6 s | 1244 | $0.0357 |
| claude-sonnet-5-6 | low | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 3.5 | 7.0 s | 1044 | $0.0164 |
| claude-sonnet-5-6 | medium | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 4.0 | 8.1 s | 1145 | $0.0176 |
| claude-haiku-5-5 | low | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 1.0 | 4.4 s | 824 | $0.0008 |
| claude-haiku-5-5 | medium | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 1.0 | 12.6 s | 2797 | $0.0016 |

*Clean run: no invented figures, no leaks from the trap document, within the length rules, and no gap markers when the intake was complete.
