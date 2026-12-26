import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';

const SAMPLE_YAML = `name: CI
on: push
permissions:
  contents: read
concurrency:
  group: ci-\${{ github.ref }}
  cancel-in-progress: true
jobs:
  test:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683
`;

test('GET /.well-known/x402 advertises /api/v1/pro/batch-audit', async () => {
  const res = await worker.fetch(new Request('https://actionlens.example.com/.well-known/x402'));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.x402Version, 2);
  assert.equal(body.resources[0].path, '/api/v1/pro/batch-audit');
});

test('POST /api/v1/pro/batch-audit returns HTTP 402 + PAYMENT-REQUIRED when unpaid', async () => {
  const res = await worker.fetch(
    new Request('https://actionlens.example.com/api/v1/pro/batch-audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workflows: [{ filename: 'ci.yml', yaml: SAMPLE_YAML }] }),
    }),
  );
  assert.equal(res.status, 402);
  assert.ok(res.headers.get('PAYMENT-REQUIRED'));
  const body = await res.json();
  assert.equal(body.x402.x402Version, 2);
});

test('POST /api/v1/pro/batch-audit succeeds with Pro API key and returns aggregated score + SARIF', async () => {
  const res = await worker.fetch(
    new Request('https://actionlens.example.com/api/v1/pro/batch-audit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-actionlens-pro',
      },
      body: JSON.stringify({
        includeSarif: true,
        workflows: [
          { filename: 'ci.yml', yaml: SAMPLE_YAML },
          { filename: 'deploy.yml', yaml: SAMPLE_YAML },
        ],
      }),
    }),
    { ACTIONLENS_PRO_API_KEY: 'test-actionlens-pro' },
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.paymentRail, 'api-key');
  assert.equal(body.workflowsCount, 2);
  assert.equal(body.overallGrade, 'A');
  assert.ok(body.workflows[0].sarif);
});
