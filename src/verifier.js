/**
 * Canary Heist: Lockdown Arena — deterministic offline Merkle/chain-head referee.
 *
 * Pure ES module using Web Crypto (crypto.subtle, SHA-256), with no network,
 * no storage and no dependencies. Hash rules mirror the MIT AttestKit core
 * (`attestkit/src/attestkit/core.py`) so the game and the Python verifier agree
 * bit-for-bit on canonical row hashes, Merkle roots and head-hash chaining.
 *
 * Trust boundary: proves integrity of telemetry once written to the off-host
 * anchor. It does NOT prove the host was clean before writing and does NOT
 * enforce immutability itself (S3 Object Lock in an independent account is
 * assumed in the production design).
 */

export const TABLES = Object.freeze([
  'events', 'credentials', 'tokens', 'alerts', 'dns_queries',
]);

export const EXCLUDE_COLUMNS = Object.freeze({
  events: Object.freeze([
    'chain_hash', 'country', 'city', 'asn', 'org',
    'is_scanner', 'scanner_name', 'enriched',
  ]),
  credentials: Object.freeze(['chain_hash']),
  tokens: Object.freeze(['chain_hash', 'triggered_count', 'last_trigger', 'last_trigger_src']),
  alerts: Object.freeze(['chain_hash', 'notified']),
  dns_queries: Object.freeze(['chain_hash']),
});

export const GENESIS_PREV_HASH = 'GENESIS';
export const PASS_THRESHOLD = 85;
export const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const HEX64_RE = /^[0-9a-f]{64}$/;

/** Check weights mirror attestkit.core.CHECK_WEIGHTS for the 5 executed checks. */
export const CHECK_WEIGHTS = Object.freeze({
  'cycle-pairing': 20,
  'leaf-set-integrity': 16,
  'merkle-root': 26,
  'head-hash-chain': 16,
  'telemetry-chain': 22,
});

export const TRUST_BOUNDARY =
  'Proves the integrity of telemetry once written to the off-host anchor, that committed leaves match the Merkle root/head hash, and that anchored chains are continuous. ' +
  'It does NOT prove the host was uncompromised before writing telemetry, does NOT prove a canary fired if no telemetry was generated, and does NOT enforce immutability itself. ' +
  'Supports evidence mapping for SOC 2 CC7.2, NIST SP 800-53 AU-9 and ISO/IEC 27001:2022 A.8.15; grants no certification.';

const encoder = new TextEncoder();

function toBytes(input) {
  return typeof input === 'string' ? encoder.encode(input) : new Uint8Array(input);
}

function bytesToHex(bytes) {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

/** SHA-256 over UTF-8 text or raw bytes; identical to Python hashlib.sha256(...).hexdigest(). */
export async function sha256Hex(input) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', toBytes(input));
  return bytesToHex(new Uint8Array(digest));
}

async function sha256Bytes(bytes) {
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
}

/** Compact, key-sorted JSON matching Python json.dumps(sort_keys=True, separators=(',',':'), ensure_ascii=False). */
export function canonicalJson(obj) {
  if (obj === null || obj === undefined) return 'null';
  if (Array.isArray(obj)) return '[' + obj.map(canonicalJson).join(',') + ']';
  if (typeof obj === 'object') {
    const keys = Object.keys(obj).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k])).join(',') + '}';
  }
  return JSON.stringify(obj);
}

export async function canonicalSha256(obj) {
  return sha256Hex(canonicalJson(obj));
}

/**
 * Hash one telemetry row bound to its predecessor chain hash.
 * Python equivalent: sha256(f"{prev_hash}|{canonical_json(sorted_items)}").
 */
export async function canonicalRowHash(prevHash, rowDict, excludeCols = []) {
  const excludes = new Set(excludeCols);
  const items = Object.entries(rowDict)
    .filter(([k]) => !excludes.has(k))
    .map(([k, v]) => [k, v === null || v === undefined ? '' : v])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const canon = '[' + items.map((pair) => canonicalJson(pair)).join(',') + ']';
  return sha256Hex(`${prevHash}|${canon}`);
}

/** SHA-256 Merkle root over ordered leaf-hash strings; odd last leaf is duplicated. */
export async function merkleRoot(leaves) {
  if (!leaves.length) return sha256Hex('');
  let level = leaves.map((leaf) => encoder.encode(String(leaf)));
  while (level.length > 1) {
    if (level.length % 2 === 1) level.push(level[level.length - 1]);
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const pair = new Uint8Array(level[i].length + level[i + 1].length);
      pair.set(level[i], 0);
      pair.set(level[i + 1], level[i].length);
      next.push(await sha256Bytes(pair));
    }
    level = next;
  }
  return bytesToHex(level[0]);
}

export async function leafFingerprint(leaves) {
  return sha256Hex(leaves.map(String).join('|'));
}

export async function deriveHeadHash(priorHeadHash, root) {
  return sha256Hex(`attestkit:v2|${priorHeadHash || GENESIS_PREV_HASH}|${root}`);
}

/** Rehash every row in a table from i=0 (GENESIS) / i=n (previous chain_hash). */
export async function recomputeTableChain(rows, table, genesisPrevHash = GENESIS_PREV_HASH) {
  const excludes = EXCLUDE_COLUMNS[table] || ['chain_hash'];
  const mismatches = [];
  const expectedHashes = [];
  for (let i = 0; i < rows.length; i++) {
    const prev = i === 0 ? genesisPrevHash : String(rows[i - 1].chain_hash ?? '');
    const expected = await canonicalRowHash(prev, rows[i], excludes);
    expectedHashes.push(expected);
    if (String(rows[i].chain_hash ?? '') !== expected) mismatches.push(i);
  }
  return {
    expected_hashes: expectedHashes,
    mismatches,
    last_id: rows.length ? rows[rows.length - 1].id : null,
    last_chain_hash: rows.length ? String(rows[rows.length - 1].chain_hash ?? '') : '',
    expected_last_chain_hash: expectedHashes.length ? expectedHashes[expectedHashes.length - 1] : '',
  };
}

/** Canonical anchor digest check (matches attestkit.core.compute_anchor_sha256). */
export async function computeAnchorSha256(anchor) {
  const payload = {
    cycle_slug: anchor.cycle_slug,
    head_hash: anchor.head_hash,
    leaf_count: anchor.leaf_count,
    created_at: anchor.created_at,
    merkle_root: anchor.merkle_root,
    version: anchor.version,
  };
  if (anchor.version === 2) {
    payload.ts = anchor.ts || anchor.created_at;
    payload.table_order = anchor.table_order || TABLES;
    payload.tables = anchor.tables || {};
    payload.merkle_root_all = anchor.merkle_root_all || "";
  }
  return canonicalSha256(payload);
}

/** Re-chain a table locally after a row edit (the attacker's host-side forgery). */
export async function rechainTable(rows, table) {
  const excludes = EXCLUDE_COLUMNS[table] || ['chain_hash'];
  let prev = GENESIS_PREV_HASH;
  for (const row of rows) {
    row.chain_hash = await canonicalRowHash(prev, row, excludes);
    prev = row.chain_hash;
  }
  return rows;
}

/** Build the canonical ordered leaf set from per-table telemetry rows. */
export async function buildLeafSetFromRows(rowsByTable, cycleSlug, anchorDigest = '') {
  const tableLeaves = {};
  const leaves = [];
  for (const table of TABLES) {
    const rows = rowsByTable[table] || [];
    const hashes = rows.map((row) => String(row.chain_hash ?? ''));
    tableLeaves[table] = hashes;
    leaves.push(...hashes);
  }
  return {
    cycle_slug: cycleSlug,
    leaf_count: leaves.length,
    leaves,
    table_leaves: tableLeaves,
    merkle_root: await merkleRoot(leaves),
    anchor_sha256: anchorDigest,
  };
}

export function scoreChecks(checks) {
  const totalWeight = checks.reduce((sum, c) => sum + (CHECK_WEIGHTS[c.name] ?? 10), 0);
  if (totalWeight <= 0) return 0;
  let deduction = 0;
  for (const c of checks) {
    if (c.status === 'PASS') continue;
    const normalized = ((CHECK_WEIGHTS[c.name] ?? 10) * 100) / totalWeight;
    deduction += c.status === 'FAIL' ? normalized : Math.max(1, normalized * 0.6);
  }
  let score = Math.max(0, 100 - Math.round(deduction));
  if (checks.some((c) => c.status !== 'PASS')) score = Math.min(score, 99);
  return score;
}

export function verdict(checks, score) {
  if (checks.some((c) => c.status === 'FAIL')) return 'FAIL';
  if (checks.some((c) => c.status === 'WARN') || score < PASS_THRESHOLD) return 'WARN';
  return 'PASS';
}

function makeCheck(name, status, detail) {
  return { name, status, detail, passed: status === 'PASS', partial: status === 'WARN' };
}

/**
 * Independent off-host referee verification (5 deterministic integrity checks).
 * Returns { checks, score, verdict, reason_codes, recomputed_root, derived_head }.
 */
export async function verify(anchor, leafSet, priorHeadHash = null) {
  const checks = [];
  const reasonCodes = [];
  const hasBoth = Boolean(anchor && leafSet);

  const slugMatch = hasBoth &&
    Boolean(anchor.cycle_slug) &&
    anchor.cycle_slug === leafSet.cycle_slug &&
    SLUG_RE.test(anchor.cycle_slug);
  checks.push(makeCheck(
    'cycle-pairing',
    slugMatch ? 'PASS' : 'FAIL',
    slugMatch
      ? `Anchor and leaves share exact cycle slug ${anchor.cycle_slug}.`
      : `Anchor slug ${anchor?.cycle_slug ?? '?'} != leaf-set slug ${leafSet?.cycle_slug ?? '?'}; pair strictly by exact cycle slug.`
  ));
  if (!slugMatch) reasonCodes.push('cycle-slug-mismatch');

  const leaves = hasBoth ? Array.from(leafSet.leaves || []) : [];
  const countOk = leaves.length > 0 && leaves.length === anchor?.leaf_count;
  const digestOk = anchor?.anchor_sha256
    ? anchor.anchor_sha256 === (await computeAnchorSha256(anchor))
    : true;
  const integrityOk = Boolean(hasBoth && countOk && digestOk);
  checks.push(makeCheck(
    'leaf-set-integrity',
    integrityOk ? 'PASS' : 'FAIL',
    integrityOk
      ? `Leaf set has ${leaves.length} leaves matching anchor.leaf_count; anchor digest is consistent.`
      : !countOk
        ? `leaf count ${leaves.length} != anchor.leaf_count ${anchor?.leaf_count}`
        : 'anchor_sha256 does not match canonical anchor digest'
  ));
  if (!integrityOk) reasonCodes.push('leaf-set-integrity-error');

  const recomputedRoot = await merkleRoot(leaves);
  const rootOk = Boolean(hasBoth && anchor.merkle_root &&
    recomputedRoot === anchor.merkle_root &&
    (!leafSet.merkle_root || recomputedRoot === leafSet.merkle_root));
  checks.push(makeCheck(
    'merkle-root',
    rootOk ? 'PASS' : 'FAIL',
    rootOk
      ? `Recomputed Merkle root ${recomputedRoot.slice(0, 16)}... matches committed root.`
      : `Recomputed Merkle root ${recomputedRoot.slice(0, 16)}... != anchor root ${String(anchor?.merkle_root ?? '').slice(0, 16)}...; leaf set was altered.`
  ));
  if (!rootOk) reasonCodes.push('merkle-root-mismatch');

  const derivedHead = priorHeadHash != null
    ? await deriveHeadHash(priorHeadHash, recomputedRoot)
    : null;
  const headOk = Boolean(hasBoth && derivedHead && derivedHead === anchor.head_hash);
  checks.push(makeCheck(
    'head-hash-chain',
    headOk ? 'PASS' : 'FAIL',
    headOk
      ? `Head hash ${anchor.head_hash.slice(0, 16)}... chains to prior head and recomputed Merkle root.`
      : 'Anchor head hash does not chain to prior head hash and recomputed Merkle root.'
  ));
  if (!headOk) reasonCodes.push('head-hash-mismatch');

  const chainErrors = [];
  if (hasBoth) {
    for (const table of TABLES) {
      const rows = (leafSet.table_rows || {})[table] || [];
      if (!rows.length) continue;
      const res = await recomputeTableChain(rows, table);
      if (res.mismatches.length) {
        chainErrors.push(`${table}: canonical row chain mismatch at row(s) ${res.mismatches.join(',')}`);
      }
      // telemetry-chain tests local canonical continuity only; binding to the
      // off-host anchor is enforced by merkle-root and head-hash-chain.
    }
  } else {
    chainErrors.push('missing anchor or leaf set');
  }
  checks.push(makeCheck(
    'telemetry-chain',
    chainErrors.length ? 'FAIL' : 'PASS',
    chainErrors.length
      ? chainErrors.join('; ')
      : 'Canonical row chains and head-hash continuity verified.'
  ));
  if (chainErrors.length) reasonCodes.push('chain-error');

  const score = scoreChecks(checks);
  return {
    checks,
    score,
    verdict: verdict(checks, score),
    reason_codes: reasonCodes,
    recomputed_root: recomputedRoot,
    derived_head: derivedHead,
  };
}

/**
 * Untrusted host-local console: shape + local chain consistency only.
 * Deliberately NEVER compares against the off-host anchor.
 */
export async function hostConsoleView(leafSet) {
  const leaves = leafSet?.leaves || [];
  const shapeOk = leaves.length === (leafSet?.leaf_count ?? -1) &&
    leaves.length > 0 && leaves.every((h) => HEX64_RE.test(String(h)));
  let chainOk = true;
  for (const table of TABLES) {
    const rows = (leafSet?.table_rows || {})[table] || [];
    if (!rows.length) continue;
    const res = await recomputeTableChain(rows, table);
    if (res.mismatches.length) chainOk = false;
  }
  return {
    status: shapeOk && chainOk ? 'OK (clean)' : 'ERROR',
    clean: shapeOk && chainOk,
    leaves: leaves.length,
    local_chain_consistent: chainOk,
    anchor_compared: false,
  };
}
