import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { auditWorkflow, formatMarkdown } from '../src/audit.js';
import { toSarif } from '../src/sarif.js';
import { MAX_INPUT_BYTES } from '../src/yaml.js';

const HARDENED_WORKFLOW = `
name: CI
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

permissions:
  contents: read

concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: true

jobs:
  test:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    steps:
      - name: Checkout
        uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683
        with:
          persist-credentials: false
      - name: Run tests
        run: npm test
`;

const VULNERABLE_WORKFLOW = `
name: Vulnerable CI
on:
  pull_request_target:
    types: [opened]

permissions: write-all

env:
  GLOBAL_TOKEN: \${{ secrets.API_KEY }}

jobs:
  build:
    runs-on: self-hosted
    container: node:latest
    steps:
      - name: Checkout PR head
        uses: actions/checkout@v4
        with:
          ref: \${{ github.event.pull_request.head.sha }}
      - name: Docker step
        uses: docker://alpine:latest
      - name: Unsafe script
        run: |
          echo "PR: \${{ github.event.pull_request.title }}"
          echo \${{ secrets.DEPLOY_TOKEN }}
          echo "::set-output name=ok::1"
`;

test('hardened workflow scores 100 / Grade A with 0 findings', () => {
  const res = auditWorkflow(HARDENED_WORKFLOW, '.github/workflows/ci.yml');
  assert.equal(res.ok, true);
  assert.equal(res.score, 100);
  assert.equal(res.grade, 'A');
  assert.equal(res.summary.total, 0);
  assert.equal(res.meta.jobsCount, 1);
  assert.equal(res.meta.stepsCount, 2);
});

test('vulnerable workflow triggers AL001, AL002, AL003, AL004, AL006, AL007, AL009, AL010, AL011, AL012', () => {
  const res = auditWorkflow(VULNERABLE_WORKFLOW, '.github/workflows/vuln.yml');
  assert.equal(res.ok, true);
  assert.equal(res.grade, 'F');
  const ids = new Set(res.findings.map((f) => f.ruleId));
  for (const expected of ['AL001', 'AL002', 'AL003', 'AL004', 'AL006', 'AL007', 'AL009', 'AL010', 'AL011', 'AL012']) {
    assert.ok(ids.has(expected), `Expected rule ${expected} to fire, got: ${[...ids].join(', ')}`);
  }
});

test('missing permissions (AL005) and missing concurrency (AL008) + floating runner (AL012)', () => {
  const yml = `
name: Minimal
on: [push, pull_request]
jobs:
  lint:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - run: echo ok
`;
  const res = auditWorkflow(yml, 'minimal.yml');
  assert.equal(res.ok, true);
  const ids = new Set(res.findings.map((f) => f.ruleId));
  assert.ok(ids.has('AL005'));
  assert.ok(ids.has('AL008'));
  assert.ok(ids.has('AL012'));
});

test('guards reject empty, oversized, and tab-indented YAML', () => {
  assert.equal(auditWorkflow('').ok, false);
  assert.equal(auditWorkflow('a'.repeat(MAX_INPUT_BYTES + 10)).ok, false);
  assert.equal(auditWorkflow('name: bad\n\tjobs:\n').ok, false);
});

test('SARIF 2.1.0 output conforms to expected schema', () => {
  const res = auditWorkflow(VULNERABLE_WORKFLOW, '.github/workflows/vuln.yml');
  const sarif = toSarif(res);
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs.length, 1);
  assert.equal(sarif.runs[0].tool.driver.name, 'ActionLens');
  assert.equal(sarif.runs[0].tool.driver.rules.length, 12);
  assert.ok(sarif.runs[0].results.length >= 10);
  assert.ok(sarif.runs[0].results[0].locations[0].physicalLocation.region.startLine >= 1);
});

test('Markdown formatter renders summary and table', () => {
  const res = auditWorkflow(VULNERABLE_WORKFLOW, 'vuln.yml');
  const md = formatMarkdown(res);
  assert.match(md, /ActionLens Audit/);
  assert.match(md, /AL001/);
});

test('CLI runs end-to-end with json, sarif, and --fail-on exit code', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actionlens-'));
  const file = path.join(tmpDir, 'vuln.yml');
  fs.writeFileSync(file, VULNERABLE_WORKFLOW, 'utf8');

  const binPath = path.resolve('bin/actionlens.js');
  const jsonOut = execFileSync(process.execPath, [binPath, file, '--format', 'json'], { encoding: 'utf8' });
  const parsed = JSON.parse(jsonOut);
  assert.equal(parsed.ok, true);
  assert.ok(parsed.findings.length >= 10);

  let exitCode = 0;
  try {
    execFileSync(process.execPath, [binPath, file, '--fail-on', 'critical'], { encoding: 'utf8' });
  } catch (err) {
    exitCode = err.status;
  }
  assert.equal(exitCode, 1);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('red-team regressions (Issue #2): inline depth limit, long AL002 expr, refs/pull AL003', () => {
  // 1. Deep inline array nesting must fail cleanly instead of stack overflow
  const deepInline = `name: deep\non: push\njobs:\n  a:\n    runs-on: ${'['.repeat(60)}1${']'.repeat(60)}\n`;
  const deepRes = auditWorkflow(deepInline, 'deep.yml');
  assert.equal(deepRes.ok, false);
  assert.match(deepRes.error, /nesting depth/i);

  // 2. Long >200-char expression & format() must still trigger AL002
  const pad = ' '.repeat(220);
  const longExprYml = `name: long\non: pull_request\npermissions: {}\njobs:\n  t:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n    steps:\n      - run: echo "\${{${pad}format('{0}', github.event.issue.title) }}"\n`;
  const longRes = auditWorkflow(longExprYml, 'long.yml');
  assert.equal(longRes.ok, true);
  assert.ok(longRes.findings.some((f) => f.ruleId === 'AL002'), 'Expected AL002 on >200-char format() expr');

  // 3. refs/pull/.../merge on pull_request_target must trigger AL003
  const prMergeYml = `name: prt\non: pull_request_target\npermissions: {}\njobs:\n  t:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n    steps:\n      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683\n        with:\n          persist-credentials: false\n          ref: refs/pull/\${{ github.event.pull_request.number }}/merge\n`;
  const prMergeRes = auditWorkflow(prMergeYml, 'prt.yml');
  assert.equal(prMergeRes.ok, true);
  assert.ok(prMergeRes.findings.some((f) => f.ruleId === 'AL003'), 'Expected AL003 on refs/pull/.../merge');
});
