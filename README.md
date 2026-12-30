# Canary Heist: Lockdown Arena

**Cloud9 x JetBrains "Sky's The Limit 2026" — Category 3: Event Mini Game**

A self-contained, offline-playable HTML5 Canvas arcade game. You play an attacker with **60 seconds** to forge canary telemetry rows across **5 tables** and fake a clean record. Locally rechain the rows so the untrusted host console still says `OK (clean)` — but an **independent off-host Merkle referee** recomputes canonical SHA-256 row chains and the Merkle root every 220 ms and catches edited leaves in real time, dropping the integrity score from **100 → 58 FAIL**.

No backend, no AWS credentials, no external assets, no network calls at runtime. Deployable as a static site.

## Quick start

```bash
cd canary-heist
python3 -m http.server 8080
# open http://localhost:8080
```

ES modules require an HTTP server (opening `index.html` via `file://` is blocked by browser CORS). Node 20+ is needed only for the unit tests:

```bash
npm run check     # node --check on every JS module
npm test          # 7 deterministic verifier tests (100 PASS / 58 FAIL)
npm run smoke     # headless Chrome CDP DOM/gameplay check (requires google-chrome)
```

## Controls

| Input | Action |
|---|---|
| `←` `→` `↑` `↓` | Move selection across the 5 table columns, 3 rows and decoy-lure tiles |
| `Enter` / `Space` | Mutate the selected row (or trip a decoy) |
| Mouse / touch | Click any canvas tile or use the visible side-panel buttons |
| `F` | Switch mode: **Forge** (local rechain, host stays clean) ↔ **Smash** (instant, broken chain) |
| `M` | Toggle optional synthesized Web Audio sound (off by default) |
| `P` / `Esc` | Pause / resume |
| `R` | Restart round |

Every canvas tile has an aligned, focusable DOM `<button>` with an `aria-label` and a high-contrast `:focus-visible` ring. A screen-reader `aria-live` region announces verdicts, soft fails and decoys. Keyboard navigation also works from the visible buttons.

## Game rules

1. One row per table is marked **CANARY TRIP** (row `#8` in the synthetic fixture). Forge all 5 targets before the 60-second timer expires to trigger the "local escape" ending.
2. **Forge mode** edits `event` and `payload_hash`, then rechains that table locally with `canonicalRowHash` (`sha256(prev_hash + "|" + canonical_json(items))`). The host-local console checks only leaf shape and local chain continuity, so it still reports `OK (clean)`. The off-host referee compares the recomputed Merkle root and derived head hash against the sealed anchor: **merkle-root FAIL (26) + head-hash-chain FAIL (16) → score 58, verdict FAIL**.
3. **Smash mode** overwrites `chain_hash` without rechaining: no friction delay, but the host console reports `ERROR` and the referee drops to **36 FAIL**.
4. **Decoy-lure tiles** (`.invalid` links inspired by `villain_maze.py`) burn 1.5–4 s and raise heat. **Adaptive friction** (5 tiers from `HEART_TIERS`) adds latency, bounded `SOFT_FAILS` retries and extra decoy tiles as heat climbs. Soft fails use a seeded deterministic hash, never `Math.random`.
5. The end screen always contrasts the **untrusted host verdict** against the **off-host verdict**, shows the `100 → 58 FAIL` moment, check-by-check breakdown, and the trust boundary.

## Deploy: public live URL

`amplify.yml` is included for **AWS Amplify (free tier)** — connect the public GitHub repository, accept the default build spec, and Amplify serves `index.html`, `styles.css`, `src/`, `data/` from the repo root at a public HTTPS URL. Zero dependencies to install; build output artifact is the repository root.

Manual S3 + CloudFront equivalent:

```bash
aws s3 sync . s3://<your-static-bucket> --exclude '.idea/*' --exclude 'tests/*'
# serve index.html as static site via CloudFront or S3 website hosting
```

Never upload live AWS credentials or production telemetry to the app: the game uses synthetic fixtures only.

## Repository layout

- `index.html`, `styles.css` — accessible responsive shell and arcade styling
- `src/verifier.js` — deterministic Web Crypto (`crypto.subtle`) canonical row chain, Merkle root, head-hash chain and PASS/WARN/FAIL scoring
- `src/fixture.js`, `data/fixture-cyc-003.json` — synthetic offline fixture derived from MIT AttestKit `demo/fixtures`
- `src/game.js` — canvas renderer, tile geometry, adaptive friction, decoys, game loop, keyboard/mouse handlers
- `src/audio.js` — optional synthesized Web Audio effects
- `src/main.js` — bootstrap and loading state
- `tests/verifier.test.mjs` — Node built-in test runner suite
- `.idea/` — WebStorm project configuration (see JetBrains evidence note below)
- `LICENSE`, `METHODOLOGY.md`, `AI_SHOWCASE.md`, `DEMO-SCRIPT.md`, `amplify.yml`

## JetBrains eligibility evidence (IMPORTANT)

Hard contest gate: the app must be built with at least one JetBrains tool and a `.idea`, `.junie` or `.air` folder committed as evidence. This repository commits `.idea/` WebStorm project configuration (`modules.xml`, `.name`, `webstorm.xml`, run configurations). **Real `.junie` / `.air` session logs are not fabricated here** — open this project in WebStorm / Junie on the owner's machine, perform the final QA/refactor session there, and commit the generated `.junie/` (or `.air/`) folder before the Jan 12 2027 11:00 AM PST deadline. See `AI_SHOWCASE.md` for the exact capture checklist.

## Trust boundary

The verifier proves integrity of telemetry **once written to the off-host anchor**: committed leaves match the Merkle root and head-hash chain, and local row chains are continuous. It does **not** prove the host was uncompromised before writing, does not detect absence of telemetry, and does not enforce immutability itself (S3 Object Lock in an independent account is assumed in the production design). The game is a synthetic educational simulation; no live systems or credentials are involved.
