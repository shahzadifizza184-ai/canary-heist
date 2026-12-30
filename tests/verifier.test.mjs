import test from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURE } from '../src/fixture.js';
import {
  TABLES, verify, buildLeafSetFromRows, recomputeTableChain, rechainTable,
  hostConsoleView, merkleRoot, deriveHeadHash, scoreChecks, verdict,
} from '../src/verifier.js';

const { anchor, table_rows, prior_head_hash, cycle_slug } = FIXTURE;

function cloneRows(rows) {
  return JSON.parse(JSON.stringify(rows));
}

test('clean fixture verifies 100 PASS and host console is clean', async () => {
  const leafSet = await buildLeafSetFromRows(table_rows, cycle_slug, anchor.anchor_sha256);
  leafSet.table_rows = table_rows;
  assert.equal(leafSet.leaves.length, anchor.leaf_count);
  assert.equal(leafSet.merkle_root, anchor.merkle_root);

  const result = await verify(anchor, leafSet, prior_head_hash);
  assert.equal(result.score, 100);
  assert.equal(result.verdict, 'PASS');
  assert.equal(result.checks.filter((c) => c.status === 'PASS').length, 5);
  assert.equal(result.recomputed_root, anchor.merkle_root);
  assert.equal(result.derived_head, anchor.head_hash);

  const host = await hostConsoleView(leafSet);
  assert.equal(host.status, 'OK (clean)');
  assert.equal(host.anchor_compared, false);
});

test('single-leaf mutation drops 100 -> 58 FAIL while host console stays clean', async () => {
  const rows = cloneRows(table_rows);
  const target = rows.events[1];
  assert.equal(TABLES.length, 5);
  // Attacker forges one canonical row field, then locally re-chains the table.
  target.event = 'events.clean.forged';
  target.payload_hash = '00'.repeat(32);
  await rechainTable(rows.events, 'events');

  const chainCheck = await recomputeTableChain(rows.events, 'events');
  assert.deepEqual(chainCheck.mismatches, []);

  const leafSet = await buildLeafSetFromRows(rows, cycle_slug, anchor.anchor_sha256);
  leafSet.table_rows = rows;
  assert.notEqual(leafSet.merkle_root, anchor.merkle_root);

  const host = await hostConsoleView(leafSet);
  assert.equal(host.status, 'OK (clean)', 'host local check must remain clean');
  assert.equal(host.local_chain_consistent, true);

  const result = await verify(anchor, leafSet, prior_head_hash);
  assert.equal(result.score, 58);
  assert.equal(result.verdict, 'FAIL');
  const byName = Object.fromEntries(result.checks.map((c) => [c.name, c.status]));
  assert.equal(byName['cycle-pairing'], 'PASS');
  assert.equal(byName['leaf-set-integrity'], 'PASS');
  assert.equal(byName['merkle-root'], 'FAIL');
  assert.equal(byName['head-hash-chain'], 'FAIL');
  assert.equal(byName['telemetry-chain'], 'PASS');
  assert.ok(result.reason_codes.includes('merkle-root-mismatch'));
  assert.ok(result.reason_codes.includes('head-hash-mismatch'));
  // Off-host anchor is never mutated.
  assert.equal(anchor.merkle_root, '518eb6313e761f597cc8aec3d2f59b2ddd9e9649e4ed0680100a77a31e701669');
});

test('raw single-leaf hash flip (attestkit demo_tamper parity) also scores 58 FAIL', async () => {
  const leafSet = await buildLeafSetFromRows(table_rows, cycle_slug, anchor.anchor_sha256);
  leafSet.table_rows = cloneRows(table_rows);
  leafSet.leaves[4] = ('e' !== leafSet.leaves[4][0] ? 'e' : 'f') + leafSet.leaves[4].slice(1);
  leafSet.merkle_root = await merkleRoot(leafSet.leaves);
  const result = await verify(anchor, leafSet, prior_head_hash);
  assert.equal(result.score, 58);
  assert.equal(result.verdict, 'FAIL');
});

test('un-rechained row edit breaks local telemetry-chain (78 FAIL, host ERROR)', async () => {
  const rows = cloneRows(table_rows);
  rows.tokens[0].event = 'tokens.clean.forged';
  const leafSet = await buildLeafSetFromRows(rows, cycle_slug, anchor.anchor_sha256);
  leafSet.table_rows = rows;
  assert.equal((await hostConsoleView(leafSet)).status, 'ERROR');
  const result = await verify(anchor, leafSet, prior_head_hash);
  assert.equal(result.score, 78);
  assert.equal(result.verdict, 'FAIL');
  assert.equal(result.checks.find((c) => c.name === 'telemetry-chain').status, 'FAIL');
  assert.equal(result.checks.find((c) => c.name === 'merkle-root').status, 'PASS');
});

test('smash edit (bogus leaf hash, broken chain) scores 36 FAIL', async () => {
  const rows = cloneRows(table_rows);
  rows.alerts[0].event = 'alerts.clean.forged';
  rows.alerts[0].chain_hash = 'f'.repeat(64);
  const leafSet = await buildLeafSetFromRows(rows, cycle_slug, anchor.anchor_sha256);
  leafSet.table_rows = rows;
  const result = await verify(anchor, leafSet, prior_head_hash);
  assert.equal(result.score, 36);
  assert.equal(result.verdict, 'FAIL');
  assert.equal((await hostConsoleView(leafSet)).status, 'ERROR');
});

test('head-hash derivation is bound to prior cycle head and root', async () => {
  const h1 = await deriveHeadHash(prior_head_hash, anchor.merkle_root);
  const h2 = await deriveHeadHash('0000', anchor.merkle_root);
  assert.equal(h1, anchor.head_hash);
  assert.notEqual(h1, h2);
});

test('WARN scoring never displays 100 and verdict is WARN without FAIL', () => {
  const score = scoreChecks([
    { name: 'merkle-root', status: 'WARN' },
    { name: 'head-hash-chain', status: 'PASS' },
  ]);
  assert.ok(score <= 99);
  assert.equal(verdict([{ name: 'merkle-root', status: 'WARN' }], score), 'WARN');
});
