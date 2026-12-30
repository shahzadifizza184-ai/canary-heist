# Methodology — Canary Heist: Lockdown Arena

## Category and problem solved

**Category 3: Event Mini Game.** Security telemetry integrity is usually explained with static diagrams: "the hash changed, so the log was tampered with." That fails to convey the most important operational insight — an attacker who controls the host can keep its local chain perfectly consistent while an **independent off-host anchor** still catches the edit. The mini game turns that trust-boundary lesson into a 60-second booth arcade loop that a judge can feel in one play.

**Core design question:** *How do you make "partial integrity is not a pass" visceral in under a minute?*

## Approach

1. **Real cryptography, not simulated scores.** `src/verifier.js` ports the MIT AttestKit core to browser-native `crypto.subtle` SHA-256:
   - `canonicalJson` (key-sorted compact JSON) and `canonicalRowHash(prev_hash, row, excludes)` = `sha256(prev_hash + "|" + canonical_json(sorted_items))`, with `null` → `""` and enrichment columns excluded per table (`EXCLUDE_COLUMNS`).
   - `merkleRoot(leaves)` pairs UTF-8 leaf-hash bytes and duplicates an odd last leaf (identical to `attestkit.core.merkle_root`).
   - `deriveHeadHash(prior_head_hash, root)` = `sha256("attestkit:v2|" + prior + "|" + root)`.
   - `verify(anchor, leafSet, prior_head_hash)` runs 5 weighted checks: `cycle-pairing` (20), `leaf-set-integrity` (16), `merkle-root` (26), `head-hash-chain` (16), `telemetry-chain` (22). Deductions mirror AttestKit's `_score` and `_verdict` (FAIL if any FAIL; WARN if any WARN or score < 85; WARN never displays 100).
2. **Authentic synthetic fixture.** `data/fixture-cyc-003.json` is the real MIT AttestKit `cyc-003` synthetic fixture plus the `cyc-002` prior head hash (`ed8e0d2b…`). Clean verification reproduces anchor root `518eb6313e761f59…`, head `a08c3eb6ba3ecf01…`, **score 100 PASS**. This ensures parity with `attestkit/demo/demo_tamper.py` (100 → 58).
3. **Asymmetric trust in the game loop.** The attacker edits canonical row fields (`event`, `payload_hash`) and rechains that table locally. The untrusted **host console** checks only leaf count, 64-hex shape and local chain continuity — it never compares against the anchor, so it reports `OK (clean)`. The **off-host referee** recomputes leaves and Merkle root from the rows every 220 ms against the untouched anchor: `merkle-root` FAIL (26) + `head-hash-chain` FAIL (16) → **score 58 FAIL**, while `telemetry-chain` PASS (local continuity holds). That exact 100 → 58 drop is the "aha" moment; on the first drop a full-screen `100 → 58 FAIL` flash and `aria-live` announcement fire.
4. **Game mechanics from the Deception Lab.**
   - **Decoy-lure tiles** come from `villain_maze.py`: bounded `.invalid` follow-on links that look like pagination tokens; clicking one burns 1.5–4 s and raises heat.
   - **Adaptive friction** maps `HEART_TIERS` (`observe` → `bureaucratic`) to commit latency, deterministic `SOFT_FAILS` (`409 DL_REVISION_CONFLICT`, `429 DL_WINDOW_ROTATING`, …), and decoy link density.
   - **Deterministic PRNG** (FNV-1a over seed + counters) makes soft fails reproducible for QA and demo recording; no `Math.random` in verdicts.
5. **Accessible + responsive static UI.** HTML5 Canvas renders the arena (Merkle tree band, 5 table columns, animated referee scan beam, timer/progress bar); aligned focusable DOM `<button>` tiles provide keyboard navigation, visible focus rings and screen-reader labels. `prefers-reduced-motion` is respected; sound is optional and synthesized with Web Audio (no external assets). Loading, title, empty-selection, pending-friction, paused and end states are explicit.

## Verification performed

- `npm run check` and `node --check` on all JS modules.
- `npm test` (`node --test tests/verifier.test.mjs`): 7/7 pass, proving clean = **100 PASS**, single-row mutation with local rechain = **58 FAIL** with host console `OK (clean)`, raw leaf-hash flip parity with `demo_tamper.py` = **58 FAIL**, unrechained edit = **78 FAIL**, smash = **36 FAIL**, head-hash binding, and WARN scoring.
- Local static server + headless Chrome DOM smoke check (see `DEMO-SCRIPT.md` / handoff report for the exact commands and result).

## Limitations / honest claims

- The game's `telemetry-chain` check verifies local canonical continuity across all 5 tables; production AttestKit additionally binds the `events` terminal `chain_hash` to `anchor.tables.events.head_hash`. The off-host binding is still enforced here by `merkle-root` and `head-hash-chain`.
- Signature material (RSA / ML-DSA-65) is not present in this offline game; it does not claim dual-signature verification.
- Single-player, single 60-second round; no backend scoreboard or live AWS calls. All data is synthetic.
