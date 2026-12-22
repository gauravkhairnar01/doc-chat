/**
 * End-to-end smoke test against a running API (use AI_PROVIDER=fake for an offline run).
 *   BASE=http://localhost:4000 DOCS=../testdocs npm test
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://localhost:4000';
const DOCS = process.env.DOCS || '../testdocs';

class Client {
  cookie = '';
  async req(method: string, path: string, body?: any) {
    const isForm = body instanceof FormData;
    const res = await fetch(BASE + path, {
      method,
      headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...(body && !isForm ? { 'content-type': 'application/json' } : {}) },
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    return { status: res.status, json: await res.json().catch(() => ({})) };
  }
  async upload(file: string, asName = file) {
    const fd = new FormData();
    fd.append('file', new Blob([readFileSync(join(DOCS, file))]), asName);
    return this.req('POST', '/api/documents', fd);
  }
  async waitReady() {
    for (let i = 0; i < 60; i++) {
      const { json } = await this.req('GET', '/api/documents');
      if (json.documents.every((d: any) => !d.processing)) return json.documents;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('timeout waiting for ingestion');
  }
  ask(question: string) {
    return this.req('POST', '/api/chat', { question }).then((r) => r.json);
  }
}

const stamp = Date.now();
const alice = new Client();
const bob = new Client();

assert.equal((await alice.req('POST', '/api/auth/signup', { email: `alice${stamp}@test.dev`, password: 'password123' })).status, 200);
assert.equal((await bob.req('POST', '/api/auth/signup', { email: `bob${stamp}@test.dev`, password: 'password123' })).status, 200);
assert.equal((await new Client().req('GET', '/api/documents')).status, 401, 'anonymous access must be rejected');

for (const f of ['policy.pdf', 'notes.txt', 'contract.docx']) assert.equal((await alice.upload(f)).status, 202);
let docs = await alice.waitReady();
assert.ok(docs.every((d: any) => d.active?.status === 'ready'), JSON.stringify(docs));

let a = await alice.ask('How many days of paid annual leave does each employee get?');
assert.ok(a.found && /18 days/.test(a.answer), 'answer from v1: ' + JSON.stringify(a));
assert.equal(a.sources[0].page, 1);

a = await alice.ask('What were North region Q3 revenue numbers?');
console.log('table answer:', a.answer, a.sources.map((s: any) => `${s.filename} p${s.page}`));

a = await alice.ask('What is the penalty in the Globex vendor contract payment terms?');
assert.ok(a.found && /2% per week/.test(a.sources[0].excerpt), 'docx table must be retrieved: ' + JSON.stringify(a));

// unanswerable question -> refuse instead of guessing
a = await alice.ask('What is the capital of Australia?');
assert.equal(a.found, false, 'should refuse: ' + JSON.stringify(a));

// privacy: bob sees nothing of alice's
assert.equal((await bob.req('GET', '/api/documents')).json.documents.length, 0);
assert.equal((await bob.req('POST', '/api/chat', { question: 'How many days of paid annual leave?' })).status, 400);
await bob.upload('notes.txt');
await bob.waitReady();
const bobA = await bob.ask('How many days of paid annual leave does each employee get?');
assert.equal(bobA.found, false, 'bob must not get answers from alice docs');

// new version replaces old: same name (different case) -> v2, answers only from v2
assert.equal((await alice.upload('Policy.pdf')).status, 202);
docs = await alice.waitReady();
const policy = docs.find((d: any) => d.docKey === 'policy.pdf');
assert.equal(policy.active.version, 2);
a = await alice.ask('How many days of paid annual leave does each employee get?');
assert.ok(a.found && /21 days/.test(a.answer) && !/18 days/.test(a.answer), 'must use v2: ' + JSON.stringify(a));
assert.ok(a.sources.every((s: any) => s.version === 2));

// delete -> gone, including answers that cited it
const before = (await alice.req('GET', '/api/chat/history')).json.turns.length;
assert.equal((await alice.req('DELETE', '/api/documents/' + encodeURIComponent('policy.pdf'))).status, 200);
a = await alice.ask('How many days of paid annual leave does each employee get?');
assert.equal(a.found, false, 'deleted doc must not answer');
const history = (await alice.req('GET', '/api/chat/history')).json.turns;
assert.ok(history.every((t: any) => !/days of paid/.test(t.answer)), 'answers citing deleted doc must be removed');
assert.ok(history.length < before + 1);

// bob cannot delete alice's document
assert.equal((await bob.req('DELETE', '/api/documents/' + encodeURIComponent('contract.docx'))).status, 404);

console.log('ALL SMOKE TESTS PASSED');
