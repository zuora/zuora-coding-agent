#!/usr/bin/env node
'use strict';
// Unit tests for compare-parity.js (offline, no network calls).
// Tests cover: loadCard, compareRecord, runStepsForSample (via mock), norm/same helpers, call-cap/paging logic.
// Plain Node, no new dependencies. Summary line: "N named checks PASS".

const assert = require('assert');
const path = require('path');

const {
  norm, same, customFields, compareRecord, loadCard, runStepsForSample
} = require('./compare-parity');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('PASS: ' + name); passed++; }
  catch (e) { console.error('FAIL: ' + name + ': ' + e.message); failed++; }
}

// ── norm / same helpers ──────────────────────────────────────────────────────

test('norm-null-equivalent', () => {
  assert.equal(norm(undefined), null);
  assert.equal(norm(null), null);
  assert.equal(norm(''), null);
});

test('norm-numeric-string', () => {
  assert.equal(norm('42'), 42);
  assert.equal(norm('-3.14'), -3.14);
});

test('norm-iso-date', () => {
  const v = norm('2024-01-01T00:00:00Z');
  assert(typeof v === 'number' && !Number.isNaN(v), 'expected timestamp number');
});

test('same-nulls', () => {
  assert(same(null, undefined));
  assert(same('', null));
  assert(!same(null, 1));
});

test('same-numbers-epsilon', () => {
  assert(same(1.0, '1'));
  assert(same('3.14', 3.14));
  assert(!same(1, 2));
});

// ── customFields helper ──────────────────────────────────────────────────────

test('customFields-from-array', () => {
  const rec = { customFields: [
    { key: 'cf1', value: '10', type: 'long' },
    { key: 'cf2', value: 'true', type: 'boolean' },
    { key: 'cf3', value: 'hello', type: 'string' }
  ]};
  const out = customFields(rec);
  assert.equal(out.cf1, 10, 'long must be coerced to number');
  assert.equal(out.cf2, true, 'boolean must be coerced to boolean');
  assert.equal(out.cf3, 'hello');
});

test('customFields-from-double-underscore-c', () => {
  const rec = { foo__c: 'bar', baz: 'skip' };
  const out = customFields(rec);
  assert.equal(out.foo__c, 'bar');
  assert(!('baz' in out), 'non-__c keys must not appear');
});

// ── loadCard ─────────────────────────────────────────────────────────────────

test('loadCard-known-id-returns-card', () => {
  // Should load one of the actual pack cards without throwing
  const { indexCard, card } = loadCard('accounts.get');
  assert(indexCard && indexCard.id === 'accounts.get', 'index card must have correct id');
  assert(Array.isArray(card.steps) && card.steps.length > 0, 'card must have steps');
  assert(typeof card.id === 'string', 'card must have id');
  assert(!('route' in card), 'card must not have old route key');
});

test('loadCard-new-file-field', () => {
  const { indexCard } = loadCard('subscriptions.get');
  assert(typeof indexCard.file === 'string' && indexCard.file.endsWith('.json'), 'index card must have file field');
  assert(!('files' in indexCard), 'index card must not have old files map');
});

test('loadCard-unknown-id-throws', () => {
  let threw = false;
  try { loadCard('does.not.exist'); } catch (e) { threw = true; assert(/unknown pack id/.test(e.message)); }
  assert(threw, 'expected throw for unknown id');
});

test('loadCard-accepts-old-route-key-in-plan', () => {
  // Old plans may carry a "route" key; loadCard ignores it since the new format is one file per card.
  // We test that loadCard(packId) works regardless (the caller ignores the route param).
  const { card } = loadCard('invoices.list');
  assert(card && card.id === 'invoices.list');
});

// ── compareRecord ─────────────────────────────────────────────────────────────

function makeCard(responseItems) {
  return {
    id: 'test.card',
    steps: [{ step: 's1', method: 'GET', path: '/test', operation: 'getTest' }],
    request: [],
    response: responseItems,
    unsupported: [],
    errors: { v2: { body: 'x', retry_signal: 'x' }, route: { body: 'x', retry_signal: 'x' }, cases: [] }
  };
}

test('compareRecord-confirmed-match', () => {
  const card = makeCard([
    { v2: 'amount', disposition: 'confirmed', target: { field: 'balance', transform: 'none' } }
  ]);
  const rows = compareRecord({pack_id:'test.card'}, card, { amount: 42 }, { balance: 42 }, ['amount'], new Map());
  assert(rows.some(r => r.field === 'amount' && r.verdict === 'match'));
});

test('compareRecord-confirmed-mismatch', () => {
  const card = makeCard([
    { v2: 'amount', disposition: 'confirmed', target: { field: 'balance', transform: 'none' } }
  ]);
  const rows = compareRecord({pack_id:'test.card'}, card, { amount: 1 }, { balance: 2 }, ['amount'], new Map());
  assert(rows.some(r => r.field === 'amount' && r.verdict === 'mismatch'));
});

test('compareRecord-limitation-skipped', () => {
  const card = makeCard([
    { v2: 'foo', disposition: 'limitation', target: { field: 'foo', transform: 'none' } }
  ]);
  const rows = compareRecord({pack_id:'test.card'}, card, { foo: 1 }, { foo: 2 }, ['foo'], new Map());
  assert(rows.some(r => r.field === 'foo' && r.verdict === 'skipped'));
});

test('compareRecord-graphql-only-skipped', () => {
  const card = makeCard([
    { v2: 'items', disposition: 'confirmed_via_graphql', pointer: 'GP-1', v2: 'items' }
  ]);
  const rows = compareRecord({pack_id:'test.card'}, card, { items: [] }, {}, ['items'], new Map());
  assert(rows.some(r => r.field === 'items' && r.verdict === 'skipped' && /GraphQL/.test(r.reason)));
});

test('compareRecord-no-pack-item-skipped', () => {
  const card = makeCard([]);
  const rows = compareRecord({pack_id:'test.card'}, card, { x: 1 }, {}, ['x'], new Map());
  assert(rows.some(r => r.field === 'x' && r.verdict === 'skipped'));
});

test('compareRecord-extra-verdict', () => {
  // v2 returns null, public returns a value → extra
  const card = makeCard([
    { v2: 'bal', disposition: 'confirmed', target: { field: 'balance', transform: 'none' } }
  ]);
  const rows = compareRecord({pack_id:'test.card'}, card, { bal: null }, { balance: 10 }, ['bal'], new Map());
  assert(rows.some(r => r.field === 'bal' && r.verdict === 'extra'));
});

// ── runner with a mocked fetch (no network) ──────────────────────────────────

const { runCard, attachedRecords, _setCallCap, _setAuth } = require('./compare-parity');
_setAuth('http://localhost.test', 'token');
const realFetch = global.fetch;
// route(url: URL) => { status, body }; every call is recorded in `seen`.
function mockFetch(route) {
  const seen = [];
  global.fetch = async (u) => { const url = new URL(u); seen.push(url); const r = route(url); return { status: r.status, json: async () => r.body }; };
  return seen;
}
const asyncTests = [];
function testAsync(name, fn) { asyncTests.push([name, fn]); }

testAsync('chain-filter-uses-in-and-pages-dependent-step-to-the-end', async () => {
  const { card } = loadCard('subscriptions.get');
  const seen = mockFetch((url) => {
    if (url.pathname.startsWith('/object-query/subscriptions/')) return { status: 200, body: { id: 'S1', originalId: 'O1' } };
    const page2 = url.searchParams.get('cursor') === 'c2';
    return { status: 200, body: { data: [{ origSubscriptionId: 'O1', n: page2 ? 2 : 1 }], nextPage: page2 ? null : 'c2' } };
  });
  const r = await runStepsForSample(card, 'S1', {}, 3);
  const prepaid = seen.filter((u) => u.pathname === '/object-query/prepaid-balances');
  assert.equal(prepaid.length, 2, 'both pages are read');
  assert.equal(prepaid[0].searchParams.get('filter[]'), 'origSubscriptionId.IN:[O1]');
  assert(!/\.EQ:/.test(prepaid.map((u) => u.search).join()), 'no EQ filter');
  assert.deepEqual(r.errors, []);
  assert.equal(attachedRecords(card, r.stepResults, 's2', { id: 'S1', originalId: 'O1' }).length, 2);
});

testAsync('plan-params-never-replace-the-dependent-filter', async () => {
  const { card } = loadCard('subscriptions.list');
  const seen = mockFetch((url) => url.pathname === '/object-query/subscriptions'
    ? { status: 200, body: { data: [{ id: 'S1', originalId: 'O1' }] } }
    : { status: 200, body: { data: [] } });
  await runStepsForSample(card, null, { 'filter[]': 'status.EQ:Active', 'expand[]': 'account' }, 3);
  const prepaid = seen.find((u) => u.pathname === '/object-query/prepaid-balances');
  assert.deepEqual(prepaid.searchParams.getAll('filter[]'), ['origSubscriptionId.IN:[O1]']);
  assert.equal(prepaid.searchParams.get('expand[]'), null);
  const root = seen.find((u) => u.pathname === '/object-query/subscriptions');
  assert.equal(root.searchParams.get('filter[]'), 'status.EQ:Active', 'the root step still gets the plan params');
});

testAsync('chunk-size-defaults-to-50', async () => {
  const { card } = loadCard('subscriptions.list');
  const rows = Array.from({ length: 120 }, (_, i) => ({ id: 'S' + i, originalId: 'O' + i }));
  const seen = mockFetch((url) => url.pathname === '/object-query/subscriptions' ? { status: 200, body: { data: rows } } : { status: 200, body: { data: [] } });
  _setCallCap(40);
  await runStepsForSample(card, null, {}, 99);
  const prepaid = seen.filter((u) => u.pathname === '/object-query/prepaid-balances');
  assert.equal(prepaid.length, 3);
  assert(prepaid.every((u) => u.searchParams.get('filter[]').split(',').length <= 50));
});

testAsync('empty-batch-is-null-on-both-sides', async () => {
  const card = { steps: [{ step: 's1', path: '/a/{key}' }, { step: 's2', path: '/b', inputs: [{ from_step: 's1', from_field: 'originalId', param: 'filter[]', filter_field: 'origSubscriptionId' }] }],
    response: [{ v2: 'pb', disposition: 'confirmed', v2_type: 'string', target: { step: 's2', field: 'data[].amount', transform: 'none' } }] };
  const sr = new Map([['s1', { records: [{ originalId: 'O1' }], byKey: new Map() }], ['s2', { records: [], byKey: new Map() }]]);
  const rows = compareRecord({ pack_id: 'x' }, card, { pb: null }, { originalId: 'O1' }, ['pb'], sr);
  assert.equal(rows[0].verdict, 'match');
});

testAsync('union-roots-are-all-fetched-and-pooled', async () => {
  const seen = mockFetch((url) => {
    if (url.pathname.startsWith('/v2/')) return { status: 200, body: { data: [{ id: 'I1' }, { id: 'C1' }, { id: 'D1' }] } };
    const id = { '/object-query/invoices': 'I1', '/object-query/credit-memos': 'C1', '/object-query/debit-memos': 'D1' }[url.pathname];
    return { status: 200, body: { data: [{ id }] } };
  });
  const res = await runCard({ pack_id: 'billing_documents.list', limit: 3, used_fields: ['id'] }, false);
  assert.equal(res.records, 3, 'rows from all three roots pair with v2 rows');
  assert.equal(seen.filter((u) => u.pathname.startsWith('/object-query/')).length, 3);
});

testAsync('call-cap-is-reported-and-the-card-is-partial', async () => {
  const { card } = loadCard('subscriptions.list');
  mockFetch((url) => url.pathname === '/object-query/subscriptions' ? { status: 200, body: { data: [{ id: 'S1', originalId: 'O1' }] } } : { status: 200, body: { data: [] } });
  _setCallCap(1);
  const r = await runStepsForSample(card, null, {}, 3);
  assert(r.errors.some((e) => /call cap/.test(e)), r.errors.join());
  _setCallCap(40);
});

testAsync('http-failure-on-a-single-step-card-is-reported', async () => {
  mockFetch((url) => url.pathname.startsWith('/v2/') ? { status: 200, body: { id: 'A1' } } : { status: 404, body: {} });
  const res = await runCard({ pack_id: 'accounts.get', samples: [{ key: 'A1' }], used_fields: ['id'] }, false);
  assert(res.errors.some((e) => /s1 HTTP 404/.test(e)), res.errors.join());
  assert.notEqual(res.verdict, 'verified');
});

testAsync('write-step-is-never-sent-and-its-fields-are-a-stated-limit', async () => {
  const card = {
    id: 'test.write',
    steps: [
      { step: 's1', method: 'GET', path: '/object-query/things/{key}' },
      { step: 's2', method: 'PUT', path: '/v1/things/{key}/customFields' }
    ],
    request: [], unsupported: [],
    response: [
      { v2: 'name', disposition: 'confirmed', target: { step: 's1', field: 'name', transform: 'none' } },
      { v2: 'custom_fields', disposition: 'confirmed', target: { step: 's2', field: 'customFields', transform: 'none' } }
    ]
  };
  const seen = mockFetch(() => ({ status: 200, body: { id: 'T1', name: 'n' } }));
  const r = await runStepsForSample(card, 'T1', {}, 3);
  assert.equal(seen.length, 1, 'only the GET is sent');
  assert.equal(seen[0].pathname, '/object-query/things/T1');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.stepsNotRun, [], 'a write step is not a failure');
  const rows = compareRecord({ pack_id: 'test.write' }, card, { name: 'n', custom_fields: {} }, { id: 'T1', name: 'n' }, ['name', 'custom_fields'], r.stepResults);
  assert(rows.some((x) => x.field === 'name' && x.verdict === 'match'));
  const cf = rows.find((x) => x.field === 'custom_fields');
  assert.equal(cf.verdict, 'skipped');
  assert(/^limitation/.test(cf.reason), 'stated limit, so the card can still be verified_with_limits');
});

testAsync('step-with-two-inputs-is-reported-not-ignored', async () => {
  const card = { id: 'test.multi', request: [], response: [], unsupported: [], steps: [
    { step: 's1', method: 'GET', path: '/object-query/things' },
    { step: 's2', method: 'GET', path: '/object-query/others', inputs: [
      { from_step: 's1', from_field: 'data[].a', param: 'filter[]', filter_field: 'a' },
      { from_step: 's1', from_field: 'data[].b', param: 'filter[]', filter_field: 'b' } ] }
  ] };
  const seen = mockFetch(() => ({ status: 200, body: { data: [{ a: 1, b: 2 }] } }));
  const r = await runStepsForSample(card, null, {}, 3);
  assert(r.errors.some((e) => /s2: 2 inputs/.test(e)), 'error names the step and the input count');
  assert.deepEqual(r.stepsNotRun, ['s2']);
  assert(!seen.some((u) => u.pathname === '/object-query/others'), 'the step is not called with a partial filter');
});

testAsync('unknown-pack-id-fails-clearly', async () => {
  await assert.rejects(() => runCard({ pack_id: 'nope.get' }, true), /unknown pack id nope\.get/);
});

testAsync('old-plan-with-route-key-is-accepted', async () => {
  const res = await runCard({ pack_id: 'accounts.get', route: 'v1_rest', samples: [{ key: 'A1' }] }, true);
  assert.equal(res.pack_id, 'accounts.get');
});

// ── card shape invariants ─────────────────────────────────────────────────────

test('all-cards-have-steps-array', () => {
  const index = require('../../zuora-coding-agent/references/v2-v1/pack/index.json');
  for (const c of index.cards) {
    const card = require(path.join(__dirname, '../../zuora-coding-agent/references/v2-v1/pack', c.file));
    assert(Array.isArray(card.steps) && card.steps.length > 0, c.id + ' must have steps array');
    for (const s of card.steps) {
      assert(!('linked_by' in s), c.id + '/' + s.step + ' must not have linked_by');
    }
  }
});

test('all-index-cards-have-file-field', () => {
  const index = require('../../zuora-coding-agent/references/v2-v1/pack/index.json');
  for (const c of index.cards) {
    assert(typeof c.file === 'string' && c.file.endsWith('.json'), c.id + ': file must be a .json string');
    assert(!('route' in c), c.id + ': index card must not have route key');
    assert(!('files' in c), c.id + ': index card must not have old files key');
  }
});

// ── Summary ──────────────────────────────────────────────────────────────────

(async () => {
  for (const [name, fn] of asyncTests) {
    try { await fn(); console.log('PASS: ' + name); passed++; }
    catch (e) { console.error('FAIL: ' + name + ': ' + e.message); failed++; }
  }
  global.fetch = realFetch;
  if (failed > 0) {
    console.error('\n' + failed + ' named check(s) FAIL, ' + passed + ' PASS');
    process.exit(1);
  } else {
    console.log('\n' + passed + ' named checks PASS');
  }
})();
