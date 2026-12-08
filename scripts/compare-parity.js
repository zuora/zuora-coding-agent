#!/usr/bin/env node
'use strict';
// Sandbox parity check for the v2 -> public API migration (read-only).
//
// For each card of a parity plan it reads the same record(s) through the v2 API and through the
// public Object Query route, then compares only the fields the customer's code reads, using the
// mapping of the shipped pack (references/v2-v1/pack). A card is "verified" only when every field
// the customer reads was compared and matched on every sampled record. "verified_with_limits":
// everything that could be compared matched, and the only fields skipped are limits the pack states
// itself (limitation, GraphQL only, not on this route); any other skip keeps the card "partial".
//
// Safety: GET requests only; sandbox hosts only (override with --allow-non-sandbox, not recommended);
// the token is requested or read from the environment and is never printed or written; a call cap
// bounds the run.
//
//   ZUORA_PARITY_BASE_URL           default https://rest.apisandbox.zuora.com
//   ZUORA_PARITY_BEARER_TOKEN       a ready bearer token, or
//   ZUORA_PARITY_CLIENT_ID + ZUORA_PARITY_CLIENT_SECRET   (client credentials; token requested from <base>/oauth/token)
//
// Usage: node compare-parity.js --plan parity-plan.json [--out parity-report.json] [--dry-run] [--max-calls 40]
//                               [--allow-non-sandbox]
//
// Plan:  { "cards": [ { "pack_id": "accounts.get",
//                       "used_fields": ["account_number", ...],      // v2 field names the code reads
//                       "samples": [ { "key": "<id or number>" } ],  // get cards
//                       "limit": 3,                                  // list cards: records per page
//                       "v2": { "params": { "expand[]": ["bill_to"] } },
//                       "public": { "params": { "expand[]": ["billto"] } } } ] }
// The "route" key is accepted for backward compat with old plans but is ignored — the pack now has
// one card file per v2 operation. Unknown pack_id fails clearly.

const fs = require('fs');
const path = require('path');

const PACK_DIR = path.resolve(__dirname, '../references/v2-v1/pack');
const arg = (n, d = null) => { const i = process.argv.indexOf(n); return i < 0 ? d : process.argv[i + 1]; };
const flag = (n) => process.argv.includes(n);

// ---- value helpers ----
function getPath(obj, p) {
  return String(p).split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
}
function norm(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) { const t = Date.parse(v); if (!Number.isNaN(t)) return t; }
  if (typeof v === 'number') return v;
  return v;
}
function same(a, b) {
  const x = norm(a); const y = norm(b);
  if (typeof x === 'number' && typeof y === 'number') return Math.abs(x - y) < 1e-9;
  return JSON.stringify(x) === JSON.stringify(y);
}
const short = (v) => { const s = JSON.stringify(v); return s === undefined ? 'undefined' : s.length > 80 ? s.slice(0, 77) + '...' : s; };

// ---- known transforms (pack items whose mapping is a rule, not a rename) ----
const STATE_MAPS = {
  invoices: { draft: ['Draft'], posted: ['Posted'], open: ['Posted'], canceled: ['Canceled'], failed: ['Error'] },
  billing_documents: { draft: ['Draft'], open: ['Posted'], uncollectible: ['Canceled'], failed: ['Error'] },
  subscriptions: { draft: ['Draft'], pending_activation: ['Pending Activation'], pending_acceptance: ['Pending Acceptance'], active: ['Active'], expired: ['Expired'], canceled: ['Cancelled'], paused: ['Suspended'] }
};
function customFields(rec) {
  const arr = rec.customFields || rec.custom_fields;
  const out = {};
  if (Array.isArray(arr)) {
    for (const e of arr) {
      let v = e.value;
      if (e.type === 'long' || e.type === 'number') v = v === null || v === undefined ? v : Number(v);
      else if (e.type === 'boolean') v = typeof v === 'string' ? JSON.parse(v) : v;
      out[e.key] = v;
    }
    return out;
  }
  for (const k of Object.keys(rec)) if (k.endsWith('__c')) out[k] = rec[k];
  return out;
}
function compareCustomFields(v2rec, pubrec) {
  const a = v2rec.custom_fields || {}; const b = customFields(pubrec);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  const bad = keys.filter((k) => !same(a[k], b[k]));
  return bad.length ? { ok: false, v2: short(Object.fromEntries(bad.map((k) => [k, a[k]]))), pub: short(Object.fromEntries(bad.map((k) => [k, b[k]]))) } : { ok: true };
}
const family = (id) => id.split('.')[0];
const SPECIAL = {
  enabled: (v2, pub) => ({ ok: same(v2.enabled, pub.status === 'Active'), v2: short(v2.enabled), pub: short(pub.status) }),
  state: (v2, pub, id) => {
    const map = STATE_MAPS[family(id)]; if (!map) return null;
    const allowed = map[v2.state]; return { ok: !!allowed && allowed.includes(pub.status), v2: short(v2.state), pub: short(pub.status) };
  },
  paid: (v2, pub) => { if (pub.balance === undefined || pub.balance === null || !pub.status) return { ok: v2.paid === undefined || v2.paid === null, v2: short(v2.paid), pub: 'not derivable' }; const d = Number(pub.balance) === 0 && pub.status === 'Posted'; return { ok: same(v2.paid, d), v2: short(v2.paid), pub: short(d) }; },
  past_due: (v2, pub) => { if (!pub.dueDate || pub.balance === undefined || pub.balance === null || !pub.status) return { ok: v2.past_due === undefined || v2.past_due === null, v2: short(v2.past_due), pub: 'not derivable' }; const paid = Number(pub.balance) === 0 && pub.status === 'Posted'; const d = Date.parse(pub.dueDate) < Date.now() && !paid; return { ok: same(v2.past_due, d), v2: short(v2.past_due), pub: short(d) }; },
  custom_fields: (v2, pub) => compareCustomFields(v2, pub)
};

// ---- pack access ----
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

// loadCard: returns { indexCard, card } where card is the card file content.
// Accepts old plans that still carry a "route" key (ignored — the pack is now one file per card).
// Throws clearly when the pack_id is unknown.
function loadCard(packId) {
  const index = readJson(path.join(PACK_DIR, 'index.json'));
  const indexCard = index.cards.find((c) => c.id === packId);
  if (!indexCard) throw new Error(`unknown pack id ${packId}`);
  // New format: index card has file (single card file); old format had files map — handle both.
  const file = indexCard.file || (indexCard.files && (indexCard.files['public_oq'] || Object.values(indexCard.files)[0]));
  if (!file) throw new Error(`${packId}: no card file in index`);
  return { indexCard, card: readJson(path.join(PACK_DIR, file)) };
}

// ---- HTTP (GET only) ----
let BASE = (process.env.ZUORA_PARITY_BASE_URL || 'https://rest.apisandbox.zuora.com').replace(/\/+$/, '');
let TOKEN = process.env.ZUORA_PARITY_BEARER_TOKEN || null;
let CALLS = 0; let MAX_CALLS = Number(arg('--max-calls', 40));
async function fetchRetry(url, init) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await fetch(url, init); } catch (e) { last = e; await new Promise((r) => setTimeout(r, 1000 * (attempt + 1))); }
  }
  throw new Error('network error: ' + ((last && last.cause && last.cause.code) || (last && last.message)));
}
async function ensureToken() {
  if (TOKEN) return;
  const id = process.env.ZUORA_PARITY_CLIENT_ID; const secret = process.env.ZUORA_PARITY_CLIENT_SECRET;
  if (!id || !secret) throw new Error('Set ZUORA_PARITY_BEARER_TOKEN or ZUORA_PARITY_CLIENT_ID and ZUORA_PARITY_CLIENT_SECRET');
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret });
  const res = await fetchRetry(`${BASE}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  if (!res.ok) throw new Error(`token request failed: HTTP ${res.status}`);
  TOKEN = (await res.json()).access_token;
  if (!TOKEN) throw new Error('token response has no access_token');
}
function qs(params) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) for (const x of Array.isArray(v) ? v : [v]) p.append(k, String(x));
  const s = p.toString(); return s ? '?' + s : '';
}
// get() returns { status, body }; enforces call cap.
async function get(pathAndQuery) {
  if (CALLS >= MAX_CALLS) return { status: null, body: null, capped: true };
  CALLS++;
  const res = await fetchRetry(BASE + pathAndQuery, { method: 'GET', headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' } });
  let body = null; try { body = await res.json(); } catch (_) { /* not json */ }
  return { status: res.status, body };
}

// ---- card comparison ----
// itemFor: finds the response map entry for a v2 field.
function itemFor(packCard, v2Field) {
  return packCard.response.find((i) => i.v2 === v2Field);
}

// Records of `stepId` that belong to the root record `pubrec`, found through the step's input key pair
// (from_field on the origin record, path key or filter_field on this step's records). The root step maps to the record itself.
const stripList = (f) => String(f || '').replace(/^data\[\]\./, '');
function attachedRecords(packCard, stepResults, stepId, pubrec) {
  const steps = packCard.steps || [];
  const step = steps.find((x) => x.step === stepId);
  if (!step) return [];
  const inputs = step.inputs || [];
  if (!inputs.length) return [pubrec];
  const inp = inputs[0];
  const sr = stepResults.get(stepId);
  if (!sr || !sr.byKey) return [];
  const keys = attachedRecords(packCard, stepResults, inp.from_step, pubrec).map((r) => getPath(r, stripList(inp.from_field))).filter((v) => v !== null && v !== undefined);
  return keys.flatMap((k) => sr.byKey.get(String(k)) || []);
}

// pubValueForStep: the public value of `item` for one root record, read from the records its target.step attached to it.
function pubValueForStep(packCard, stepResults, item, pubrec) {
  const target = item.target || {};
  const rootId = packCard.steps && packCard.steps[0] && packCard.steps[0].step;
  const f = stripList(target.field);
  if (!f) return undefined;
  if (!target.step || target.step === rootId) return pubrec !== null ? getPath(pubrec, f) : undefined;
  const recs = attachedRecords(packCard, stepResults, target.step, pubrec);
  // No attached record (for example a subscription with no prepaid balances): the public value is null.
  // Several attached records: the first one is compared (single-value fields); array-valued fields are skipped as nested.
  return recs.length ? getPath(recs[0], f) : null;
}

function compareRecord(plan, packCard, v2rec, pubrec, fields, stepResults) {
  const rows = [];
  for (const f of fields) {
    const item = itemFor(packCard, f);
    if (!item) { rows.push({ field: f, verdict: 'skipped', reason: 'no pack item for this field' }); continue; }
    if (item.disposition === 'limitation') { rows.push({ field: f, verdict: 'skipped', reason: 'limitation (see the pack note)' }); continue; }
    if (item.disposition === 'not_on_route') { rows.push({ field: f, verdict: 'skipped', reason: 'not on this route' }); continue; }
    const tstep = item.target && item.target.step && (packCard.steps || []).find((x) => x.step === item.target.step);
    if (tstep && tstep.method && String(tstep.method).toUpperCase() !== 'GET') { rows.push({ field: f, verdict: 'skipped', reason: 'limitation: write step not exercised' }); continue; }
    if (item.disposition === 'confirmed_via_graphql') { rows.push({ field: f, verdict: 'skipped', reason: 'GraphQL only' }); continue; }
    if (SPECIAL[f]) {
      const r = SPECIAL[f](v2rec, pubrec, plan.pack_id);
      if (r) { rows.push({ field: f, verdict: r.ok ? 'match' : 'mismatch', v2: r.ok ? undefined : r.v2, public: r.ok ? undefined : r.pub }); continue; }
    }
    const t = ((item.target && item.target.transform) || '').trim();
    if (item.computed_from || !(t === 'none' || t === 'rename' || t === '')) { rows.push({ field: f, verdict: 'skipped', reason: 'transform not checked automatically: ' + t.slice(0, 60) }); continue; }
    if (item.v2_type === 'object' || item.v2_type === 'array') { rows.push({ field: f, verdict: 'skipped', reason: 'nested value (compare through its own expand)' }); continue; }
    const tf = ((item.target && item.target.field) || '').replace(/^data\[\]\./, '');
    if (tf.includes('.')) {
      const rel = tf.split('.')[0].toLowerCase();
      const expands = [].concat((plan.public && plan.public.params && plan.public.params['expand[]']) || []).map((x) => String(x).toLowerCase());
      if (!expands.includes(rel)) { rows.push({ field: f, verdict: 'skipped', reason: `needs expand[]=${rel} on the public request` }); continue; }
    }
    const a = getPath(v2rec, f);
    const b = pubValueForStep(packCard, stepResults || new Map(), item, pubrec);
    if (same(a, b)) rows.push({ field: f, verdict: 'match' });
    else if (norm(a) === null && norm(b) !== null) rows.push({ field: f, verdict: 'extra', v2: short(a), public: short(b) });
    else rows.push({ field: f, verdict: 'mismatch', v2: short(a), public: short(b) });
  }
  return rows;
}

// ---- multi-step runner ----
// Runs the steps of a card in dependency order (roots first; a step runs after every from_step it reads).
// Paging: a root step keeps the caller's paging, so it fetches one page (the sample); a dependent step pages to the end.
// Returns { stepResults, errors, calls, stepsNotRun }. stepResults: Map<stepId, { records, byKey }>;
// byKey maps an input key to the records of that step that belong to it.
const ciGet = (rec, field) => { if (!rec) return undefined; const k = Object.keys(rec).find((x) => x.toLowerCase() === String(field).toLowerCase()); return k === undefined ? undefined : rec[k]; };
function orderSteps(steps) {
  const done = new Set(); const out = [];
  while (out.length < steps.length) {
    const ready = steps.filter((s) => !done.has(s.step) && (s.inputs || []).every((i) => done.has(i.from_step)));
    if (!ready.length) throw new Error('the step inputs contain a cycle or an unknown from_step');
    for (const s of ready) { done.add(s.step); out.push(s); }
  }
  return out;
}
async function pageToEnd(step, params, errors, calls) {
  const records = []; let cursor = null;
  for (;;) {
    const pq = Object.assign({}, params); if (cursor) pq.cursor = cursor;
    const url = step.path + qs(pq);
    const r = await get(url);
    if (r.capped) { errors.push(`${step.step}: call cap reached`); break; }
    calls.push('GET ' + url);
    if (r.status !== 200) { errors.push(`${step.step} HTTP ${r.status}`); break; }
    records.push(...((r.body && r.body.data) || []));
    cursor = r.body && r.body.nextPage;
    if (!cursor) break;
  }
  return records;
}
async function runStepsForSample(packCard, sampleKey, planPublicParams, limit) {
  const stepResults = new Map(); const errors = []; const allCalls = []; const stepsNotRun = [];
  for (const step of orderSteps(packCard.steps)) {
    // A write step is never run (GET-only rule); its fields are reported as a stated limit, not as a failure.
    if (step.method && String(step.method).toUpperCase() !== 'GET') continue;
    const inputs = step.inputs || [];
    if (!inputs.length) {
      if (/\{[^}]+\}/.test(step.path)) {
        if (!sampleKey) { stepsNotRun.push(step.step); continue; }
        const url = step.path.replace(/\{[^}]+\}/g, encodeURIComponent(sampleKey)) + qs(planPublicParams);
        const r = await get(url);
        if (r.capped) { errors.push(`${step.step}: call cap reached`); stepsNotRun.push(step.step); continue; }
        allCalls.push('GET ' + url);
        if (r.status !== 200) { errors.push(`${step.step} HTTP ${r.status}`); stepResults.set(step.step, { records: [], byKey: new Map() }); continue; }
        stepResults.set(step.step, { records: [r.body], byKey: new Map() });
      } else {
        const url = step.path + qs(Object.assign({ pageSize: limit }, planPublicParams || {})); // a pageSize in the plan's public params wins over plan.limit
        const r = await get(url); // the root list keeps the caller's paging: one page
        if (r.capped) { errors.push(`${step.step}: call cap reached`); stepsNotRun.push(step.step); continue; }
        allCalls.push('GET ' + url);
        if (r.status !== 200) { errors.push(`${step.step} HTTP ${r.status}`); stepResults.set(step.step, { records: [], byKey: new Map() }); continue; }
        stepResults.set(step.step, { records: (r.body && r.body.data) || [], byKey: new Map() });
      }
      continue;
    }
    // The runner and attachedRecords() follow one input per step (every current card has one). Fail loudly rather than ignore a second input.
    if (inputs.length > 1) { stepsNotRun.push(step.step); errors.push(`${step.step}: ${inputs.length} inputs; the runner supports one input per step`); continue; }
    // Dependent step: gather values from every origin record, then call per key (path) or per chunk (filter[]).
    const inp = inputs[0];
    const origin = stepResults.get(inp.from_step);
    if (!origin) { stepsNotRun.push(step.step); errors.push(`${step.step}: from_step ${inp.from_step} did not run`); continue; }
    let keys = origin.records.map((r) => getPath(r, stripList(inp.from_field))).filter((v) => v !== null && v !== undefined);
    // A `key` (path) input is always one call per distinct value; a `filter[]` input is de-duplicated only when the card says `dedupe`.
    if (inp.dedupe || inp.param === 'key') keys = [...new Set(keys)];
    const result = { records: [], byKey: new Map() };
    const add = (k, rec) => { const id = String(k); if (!result.byKey.has(id)) result.byKey.set(id, []); result.byKey.get(id).push(rec); result.records.push(rec); };
    if (inp.param === 'key') {
      for (const k of keys) {
        const url = step.path.replace(/\{[^}]+\}/, encodeURIComponent(k));
        const r = await get(url);
        if (r.capped) { errors.push(`${step.step}: call cap reached`); break; }
        allCalls.push('GET ' + url);
        if (r.status !== 200) { errors.push(`${step.step} HTTP ${r.status}`); continue; }
        if (r.body) add(k, r.body);
      }
    } else if (inp.param === 'filter[]') {
      const field = inp.filter_field || stripList(inp.from_field);
      const size = inp.chunk_size || 50;
      const wanted = new Set(keys.map(String));
      for (let i = 0; i < keys.length; i += size) {
        const chunk = keys.slice(i, i + size);
        // One IN expression per chunk; the filter built from the inputs is never replaced by the plan's own params.
        const recs = await pageToEnd(step, { 'filter[]': `${field}.IN:[${chunk.join(',')}]`, pageSize: limit }, errors, allCalls);
        for (const rec of recs) { const k = ciGet(rec, field); if (k !== undefined && wanted.has(String(k))) add(k, rec); else result.records.push(rec); }
      }
    } else {
      const url = step.path + qs({ [inp.param]: keys.join(',') });
      const r = await get(url);
      if (r.capped) errors.push(`${step.step}: call cap reached`);
      else { allCalls.push('GET ' + url); if (r.status !== 200) errors.push(`${step.step} HTTP ${r.status}`); else result.records.push(...((r.body && r.body.data) || [])); }
    }
    stepResults.set(step.step, result);
  }
  return { stepResults, errors, calls: allCalls, stepsNotRun };
}

// Build the v2 request URL for a sample (get or list).
// v2Meta: the v2 block from the index card (has method, path, operation_id).
function v2UrlFor(v2Meta, plan, sampleKey) {
  const v2Path = '/v2' + v2Meta.path;
  if (sampleKey !== null && /\{[^}]+\}/.test(v2Path)) {
    return v2Path.replace(/\{[^}]+\}/g, encodeURIComponent(sampleKey)) + qs(plan.v2 && plan.v2.params);
  }
  const limit = plan.limit || 3;
  return v2Path + qs(Object.assign({ page_size: limit }, plan.v2 && plan.v2.params));
}

// runCard: main entry point for a single card.
async function runCard(plan, dry) {
  // One expand[] parameter per value: a comma-joined value is not what the reference defines (array parameter), and the
  // comparison below checks each value separately, so a joined string would silently skip the rows that need an expand.
  const pubExpand = [].concat((plan.public && plan.public.params && plan.public.params['expand[]']) || []);
  const joined = pubExpand.filter((x) => String(x).includes(','));
  if (joined.length) throw new Error(`public expand[] must be one value per entry (an array), not comma-joined: ${joined.join(' | ')}`);
  const { indexCard, card: packCard } = loadCard(plan.pack_id);
  // A card with variants is a write card: the tool never runs a write, and the variant (hence the steps) depends on the
  // request body at the call site, which a plan does not carry. Report it plainly instead of comparing nothing.
  if (packCard.variants) throw new Error(`${plan.pack_id} is a write card (variants chosen by the request body): the parity tool never runs writes, so nothing was compared`);
  const isList = /\.(list|versions)$/.test(plan.pack_id);
  const limit = plan.limit || 3;
  const planPublicParams = (plan.public && plan.public.params) || {};
  const samples = plan.samples && plan.samples.length ? plan.samples : (isList ? [null] : []);

  const v2Meta = indexCard.v2;
  // Build the list of v2 URLs for display (with sample keys substituted in root step paths)
  const v2Urls = isList
    ? [v2UrlFor(v2Meta, plan, (samples[0] && samples[0].key) || null)]
    : samples.map((s) => v2UrlFor(v2Meta, plan, s.key));

  // Build public step display: for root path-var steps, substitute the sample key
  const pubDisplayUrls = (isList ? [null] : samples).map((s) => {
    const sampleKey = s && s.key ? s.key : null;
    return packCard.steps.map((step) => {
      const p = sampleKey && /\{[^}]+\}/.test(step.path)
        ? step.path.replace(/\{[^}]+\}/g, encodeURIComponent(sampleKey))
        : step.path;
      return step.step + ':' + p;
    }).join(', ');
  });

  const result = {
    pack_id: plan.pack_id,
    calls: v2Urls.map((u, i) => ({ v2: 'GET ' + u, public: 'GET ' + (pubDisplayUrls[i] || pubDisplayUrls[0] || '').split(',')[0].split(':').slice(1).join(':') })),
    records: 0,
    fields: {},
    errors: [],
    steps_not_run: []
  };
  if (dry) return result;

  const fields = plan.used_fields && plan.used_fields.length
    ? plan.used_fields
    : packCard.response.filter((i) => i.disposition === 'confirmed' && !i.computed_from).map((i) => i.v2).filter((f) => !/[\[\]]/.test(f) && f !== 'data' && f !== 'next_page');

  for (const s of samples) {
    const sampleKey = s && s.key ? s.key : null;

    // Fetch v2 response
    const v2Url = v2UrlFor(v2Meta, plan, sampleKey);
    const v2res = await get(v2Url);
    if (v2res.capped) { result.errors.push('call cap reached (v2)'); break; }
    if (v2res.status !== 200) { result.errors.push(`v2 HTTP ${v2res.status}`); continue; }

    // Run all steps for this sample.
    // Step errors that only affect fields not in `fields` are informational (warnings); they don't
    // cause the card to be partial unless the missing data was actually needed for a comparison.
    const { stepResults, errors: stepErrors, calls: stepCalls, stepsNotRun } = await runStepsForSample(packCard, sampleKey, planPublicParams, limit);
    // Every HTTP failure on an executed step is reported; the verdict then cannot be better than partial.
    result.errors.push(...stepErrors);
    result.steps_not_run.push(...stepsNotRun);

    // Build record pairs for comparison
    const pairs = []; // [ [v2rec, pubRec, stepResults] ]
    if (isList) {
      // List: v2 returns data[]. Root steps are the pool of public rows: a card with several independent roots
      // (a union such as billing_documents.list) concatenates them, then rows pair with v2 by id.
      const roots = packCard.steps.filter((x) => !(x.inputs || []).length);
      const pubRows = roots.flatMap((x) => (stepResults.get(x.step) || {}).records || []);
      const byId = new Map(pubRows.map((x) => [x.id, x]));
      const v2data = (v2res.body && v2res.body.data) || [];
      for (const x of v2data) if (byId.has(x.id)) pairs.push([x, byId.get(x.id), stepResults]);
      if (!pairs.length) {
        if (v2data.length > 0 && pubRows.length > 0) pairs.push([v2data[0], pubRows[0], stepResults]);
        else result.errors.push('no record appears in both lists (compare by id)');
      }
    } else {
      // Get: v2 returns a single record; public s1 returns a single record
      const s1 = packCard.steps[0];
      const s1Result = stepResults.get(s1 && s1.step);
      const pubRec = (s1Result && s1Result.records && s1Result.records[0]) || null;
      pairs.push([v2res.body, pubRec, stepResults]);
    }

    for (const [v2rec, pubrec, sr] of pairs) {
      result.records++;
      for (const row of compareRecord(plan, packCard, v2rec, pubrec, fields, sr)) {
        const e = result.fields[row.field] || (result.fields[row.field] = { match: 0, mismatch: 0, extra: 0, skipped: 0, reason: row.reason, examples: [] });
        e[row.verdict]++;
        if ((row.verdict === 'mismatch' || row.verdict === 'extra') && e.examples.length < 2) e.examples.push({ v2: row.v2, public: row.public });
        if (row.reason) e.reason = row.reason;
      }
    }
  }

  // Dedupe steps_not_run
  result.steps_not_run = [...new Set(result.steps_not_run)];

  const f = Object.values(result.fields);
  const mism = f.some((e) => e.mismatch > 0);
  const skipped = f.some((e) => e.skipped > 0 && e.match === 0 && e.mismatch === 0 && e.extra === 0);
  const STATED = /^(limitation|GraphQL only|not on this route)/;
  const onlyStated = f.filter((e) => e.skipped > 0 && !e.match && !e.mismatch && !e.extra).every((e) => STATED.test(e.reason || ''));
  const anyCompared = f.some((e) => e.match > 0 || e.extra > 0);
  // Call cap or steps not run → partial
  const cappedOrMissing = result.errors.some((e) => /call cap/.test(e)) || result.steps_not_run.length > 0;
  result.verdict = mism ? 'mismatch' : (!result.records ? 'error' : (result.errors.length || cappedOrMissing || (skipped && !(onlyStated && anyCompared))) ? 'partial' : (skipped ? 'verified_with_limits' : 'verified'));
  return result;
}

async function main() {
  const planFile = arg('--plan'); if (!planFile) { console.error('usage: compare-parity.js --plan parity-plan.json [--out report.json] [--dry-run] [--max-calls 40]'); process.exit(2); }
  const host = new URL(BASE).hostname;
  if (!/sandbox|\.test\.|^(localhost|127\.0\.0\.1)$/i.test(host) && !flag('--allow-non-sandbox')) throw new Error(`refusing to run against non-sandbox host ${host}`);
  const plan = readJson(planFile); const dry = flag('--dry-run');
  if (!dry) await ensureToken();
  const report = { generated_at: new Date().toISOString(), base_host: host, dry_run: dry, note: 'Read-only GET calls. Values appear only for mismatches and may contain tenant data: do not commit this file.', cards: [] };
  for (const c of plan.cards) { try { report.cards.push(await runCard(c, dry)); } catch (e) { report.cards.push({ pack_id: c.pack_id, verdict: 'error', errors: [String(e.message)] }); } }
  report.calls_made = CALLS;
  const out = arg('--out'); if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
  for (const c of report.cards) {
    if (dry) {
      console.log(`${c.pack_id}: ${c.calls.length} step set(s)`);
      c.calls.forEach((x) => console.log('   ', x.v2, '|', x.public));
      continue;
    }
    const fl = Object.entries(c.fields || {});
    console.log(`${c.pack_id}: ${c.verdict} (${c.records || 0} record(s); ${fl.filter(([, e]) => (e.match || e.extra) && !e.mismatch).length} fields match, ${fl.filter(([, e]) => e.mismatch).length} mismatch, ${fl.filter(([, e]) => !e.match && !e.mismatch && !e.extra).length} skipped, ${fl.filter(([, e]) => e.extra).length} where public returns a value v2 did not)`);
    for (const [k, e] of fl) if (e.mismatch) console.log(`    MISMATCH ${k}: v2 ${e.examples[0] && e.examples[0].v2} vs public ${e.examples[0] && e.examples[0].public}`);
    for (const [k, e] of fl) if (e.extra && !e.mismatch) console.log(`    NOTE ${k}: v2 returned nothing, public returns ${e.examples[0] && e.examples[0].public}`);
    if (c.steps_not_run && c.steps_not_run.length) console.log(`    STEPS NOT RUN (call cap or missing dependency): ${c.steps_not_run.join(', ')}`);
    for (const e of c.errors || []) console.log('    ERROR', e);
  }
  console.log(`calls made: ${CALLS}`);
}

function _setCallCap(n) { MAX_CALLS = n; CALLS = 0; }
function _setAuth(base, token) { BASE = base; TOKEN = token; }
module.exports = { norm, same, customFields, compareRecord, loadCard, runCard, runStepsForSample, attachedRecords, _setCallCap, _setAuth };
if (require.main === module) main().catch((e) => { console.error('error:', e.message); process.exit(1); });
