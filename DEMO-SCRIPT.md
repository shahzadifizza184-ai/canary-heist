# Demo Script — Public YouTube Video (≤ 3:00)

**Target runtime:** 2:35–2:50. Record at 1280×720 or 1080p, voice-over optional but recommended. Show the app live in the first 5 seconds. All footage uses synthetic offline fixtures only — no live AWS console, no credentials, no real telemetry.

## Shot list

| Time | Shot | Narration / on-screen text |
|---|---|---|
| 0:00–0:08 | Live app title screen → click **Start heist** | "Canary Heist: Lockdown Arena — 60 seconds to fake a clean canary record. Five telemetry tables. One independent Merkle referee." |
| 0:08–0:18 | HUD close-up: `100 PASS`, host console `OK (clean)`, anchor root `518eb631…` | "At rest, the off-host anchor verifies at 100 PASS. The host console only checks local shape and chain continuity." |
| 0:18–0:30 | Keyboard demo: arrow keys select `events` CANARY row `#8`, visible focus ring, Enter | "I select the canary trip row in `events` and mutate its payload. Forge mode rechains the table locally — so the host console still says clean." |
| 0:30–0:40 | **THE MOMENT**: `100 → 58 FAIL` full-screen flash, referee checks panel zoom | "But the independent off-host referee recomputes SHA-256 leaves and the Merkle root. 100 to 58 — FAIL. Partial integrity is not a pass." |
| 0:40–0:55 | Side-by-side: host `OK (clean)` vs off-host `FAIL 58`; highlight `merkle-root FAIL`, `head-hash-chain FAIL`, `telemetry-chain PASS` | "The local chain passes because I rechained it. The off-host root and head hash catch the edit. That is the trust boundary." |
| 0:55–1:15 | Click a `.invalid` decoy-lure tile; friction tier climbs `T0 observe → T1 standard`; soft-fail banner | "Decoy-lure tiles and adaptive friction come from deception-lab concepts: bounded `.invalid` links, soft fails, escalating latency." |
| 1:15–1:35 | Switch to **Smash** mode (`F`), mutate a row; host turns `ERROR`, score `36 FAIL` | "Smash is fast but sloppy: broken chain, host alarm, 36 FAIL." |
| 1:35–1:55 | Switch back to Forge, mutate remaining 4 canary targets, show progress `5 / 5` | "Forge all five tables locally and the end screen still refuses to call the record clean." |
| 1:55–2:15 | End screen: untrusted host verdict vs off-host verdict, check breakdown, trust boundary | "The host says clean. The off-host referee says FAIL. That is why evidence must be verified from an independent anchor." |
| 2:15–2:35 | Cut to WebStorm/Junie session (owner capture) + `npm test` 7/7 green + GitHub repo / MIT LICENSE / `amplify.yml` | "Built as an offline static HTML5 Canvas app, Web Crypto verifier with 7 passing unit tests, MIT licensed, deployable on Amplify free tier. JetBrains WebStorm and Junie session logged in `.junie/`." |
| 2:35–2:45 | End card: title, Category 3, repo URL, live demo URL | "Canary Heist: Lockdown Arena — Cloud9 x JetBrains Sky's The Limit 2026, Category 3 Event Mini Game." |

## Recording checklist

- [ ] Capture a real WebStorm / Junie session in the IDE and commit `.junie/` (hard eligibility gate; do not fabricate).
- [ ] Show `npm test` passing (7/7) briefly in the IDE terminal.
- [ ] Verify keyboard focus ring is visible during the arrow-key segment.
- [ ] Keep total duration **under 3:00**; export MP4, upload as public/unlisted YouTube video, paste URL into Devpost.
- [ ] Confirm the public live demo URL is reachable before recording and at judging time.
- [ ] No production AWS account IDs, credentials, real canary users or private telemetry in frame.
