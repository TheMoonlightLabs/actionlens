import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/dist.js';

test('Worker GET /health returns service metadata', async () => {
  const res = await worker.fetch(new Request('https://actionlens.test/health'));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, 'actionlens');
  assert.equal(body.rulesCount, 12);
});

test('Worker GET /api/rules returns all 12 rules', async () => {
  const res = await worker.fetch(new Request('https://actionlens.test/api/rules'));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.count, 12);
});

test('Worker POST /api/audit audits YAML and optionally includes SARIF', async () => {
  const res = await worker.fetch(
    new Request('https://actionlens.test/api/audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'ci.yml',
        includeSarif: true,
        yaml: 'name: CI\non: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n',
      }),
    }),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.ok(body.findings.length >= 3);
  assert.equal(body.sarif.version, '2.1.0');
});

test('Worker POST /api/audit rejects bad JSON and missing yaml', async () => {
  const bad = await worker.fetch(
    new Request('https://actionlens.test/api/audit', {
      method: 'POST',
      body: '{not-json',
    }),
  );
  assert.equal(bad.status, 400);

  const missing = await worker.fetch(
    new Request('https://actionlens.test/api/audit', {
      method: 'POST',
      body: JSON.stringify({ filename: 'ci.yml' }),
    }),
  );
  assert.equal(missing.status, 400);
});

test('Worker GET /api/github rejects invalid/traversal repo slugs', async () => {
  for (const slug of ['', '../etc/passwd', 'owner/repo/extra', 'http://127.0.0.1/a']) {
    const res = await worker.fetch(
      new Request(`https://actionlens.test/api/github?repo=${encodeURIComponent(slug)}`),
    );
    assert.equal(res.status, 400, `Expected 400 for slug: ${slug}`);
  }
});
