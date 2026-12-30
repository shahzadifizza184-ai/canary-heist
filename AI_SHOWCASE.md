# AI Showcase — Best AI-Powered Workflow Story ($1K Bonus)

## Honest disclosure first

This repository does **not** claim that WebStorm, Junie or JetBrains Air was used to author the initial code. The `.idea/` folder committed here is WebStorm project configuration that documents the intended IDE setup and run configurations. **Real `.junie/` (or `.air/`) session logs must be captured by the contestant inside their own JetBrains IDE and committed before submission** — no session logs have been fabricated. The workflow story below describes the actual, reproducible AI-assisted engineering loop used to build this submission and the exact JetBrains capture step that turns it into eligible bonus evidence.

## The workflow story: "port the referee, prove the trust boundary, wrap it in an arcade"

**Goal:** compress a serious cryptographic trust-boundary concept (AttestKit's off-host Merkle verification) into a 60-second game without weakening the math.

**Step 1 — Ground the AI in primary sources, not vibes.** We fed the AI agent the MIT `attestkit/src/attestkit/core.py`, `demo/demo_tamper.py`, the `cyc-002`/`cyc-003` synthetic fixtures, and `lab-code/villain_maze.py` (`HEART_TIERS`, `SOFT_FAILS`, `.invalid` decoys). The brief was explicit: *reproduce 100 PASS → 58 FAIL bit-for-bit using browser `crypto.subtle`, and do not invent signature verification*.

**Step 2 — AI ports & tests, human defines the trust boundary.** The agent translated canonical JSON, `canonical_row_hash`, `merkle_root`, `derive_head_hash`, `_score`/`_verdict` into a dependency-free ES module (`src/verifier.js`), then wrote a Node built-in test suite asserting exact parity with `demo_tamper.py`. Two real bugs surfaced during verification and were fixed from test failures:
- `compute_anchor_sha256` must hash `Anchor.to_dict()` (canonical payload excluding the digest), not the raw fixture dict — discovered when clean scored `84` instead of `100`.
- `telemetry-chain` in the game checks local canonical continuity only, leaving off-host binding to `merkle-root` + `head-hash-chain` so a valid local rechain yields exactly `58` rather than `36`.

**Step 3 — AI turns a verifier into game mechanics.** Using the same fixture, the agent built the Canvas arena, aligned accessible DOM tile buttons, adaptive friction tiers, decoy-lure tiles, deterministic seeded soft fails, optional Web Audio effects and the dramatic `100 → 58 FAIL` reveal. The key design decision: *the attacker is allowed to win locally* (host console `OK (clean)`, all 5 canary rows forged) *and still lose the off-host verdict* — the player physically experiences why an untrusted host console cannot be evidence.

**Step 4 — Verification gate.** `npm run check` + `npm test` (7/7 green) + headless Chrome DOM smoke test + one-click static deploy spec (`amplify.yml`). No live AWS calls, no credentials, no external assets.

## Why this is an AI-powered workflow story (not "AI wrote a game")

- **Determinism as a leash:** every random-looking event (soft fails, decoy layout) is derived from a seeded FNV-1a hash, and every score comes from `crypto.subtle` SHA-256. AI generated code, but the cryptographic referee is independently reproducible with Node or Python AttestKit.
- **Test-first parity with upstream:** the unit test suite is the contract between the Python MIT core and the browser port; failures drove the two real fixes above.
- **Bounded scope, audited claims:** AI was explicitly constrained against claiming RSA/ML-DSA-65 verification or host integrity, matching the documented trust boundary.

## Capturing genuine JetBrains / Junie evidence (owner action required)

To satisfy the hard eligibility gate and make the bonus story authentic:

1. Open this repository in **WebStorm** (or IntelliJ IDEA Ultimate with the JavaScript plugin).
2. Open **Junie** (or AI Assistant) in the IDE and ask it to review `src/verifier.js`, add a comment or run `npm test` via the `.idea/runConfigurations/Verify.xml` run configuration. Let the IDE create `.junie/` session logs naturally.
3. Verify `.idea/` (already present) and the newly generated `.junie/` folder are committed to the public OSS repo **before Jan 12 2027 11:00 AM PST** (no changes after deadline).
4. Screenshot the WebStorm + Junie session for the `<3 min` YouTube demo (`DEMO-SCRIPT.md`) and mention the real refactoring step in the video.
5. Ensure the repository has the root MIT `LICENSE`, source, run instructions and a live public demo URL.

Checklist of what is **already done** here: MIT `LICENSE`, `README.md`, `METHODOLOGY.md`, `AI_SHOWCASE.md`, `DEMO-SCRIPT.md`, `.idea/` config, `amplify.yml`, playable static app, verifier + 7 tests.
Checklist of what **requires the owner**: real `.junie`/`.air` session logs from JetBrains IDE, public GitHub repo + live URL, YouTube demo upload, Devpost submission.
