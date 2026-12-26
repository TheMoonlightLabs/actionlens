/**
 * ActionLens Rule Engine (AL001 - AL012)
 * Deterministic GitHub Actions security, supply-chain, and reliability checks.
 */

const SHA40_RE = /^[0-9a-f]{40}$/i;

const UNTRUSTED_EXPRESSIONS = [
  'github.event.issue.title',
  'github.event.issue.body',
  'github.event.pull_request.title',
  'github.event.pull_request.body',
  'github.event.pull_request.head.ref',
  'github.event.pull_request.head.label',
  'github.event.comment.body',
  'github.event.review.body',
  'github.event.review_comment.body',
  'github.event.discussion.title',
  'github.event.discussion.body',
  'github.event.head_commit.message',
  'github.event.commits',
  'github.head_ref',
];

const WRITE_SCOPES = new Set([
  'contents',
  'packages',
  'id-token',
  'actions',
  'security-events',
  'deployments',
  'pages',
  'statuses',
  'pull-requests',
  'issues',
]);

export const RULES = [
  {
    id: 'AL001',
    title: 'Unpinned third-party GitHub Action',
    severity: 'critical',
    category: 'supply-chain',
    description: 'Third-party actions referenced by mutable tag or branch can be hijacked in supply-chain attacks.',
    remediation: 'Pin the action to a full 40-character commit SHA (e.g. actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2).',
  },
  {
    id: 'AL002',
    title: 'Script injection via untrusted GitHub expression',
    severity: 'critical',
    category: 'security',
    description: 'Interpolating attacker-controlled GitHub context values directly inside a shell run: block enables arbitrary command execution.',
    remediation: 'Pass the expression through an intermediate env: variable and quote "$VAR" in the shell script.',
  },
  {
    id: 'AL003',
    title: 'Dangerous pull_request_target checkout of untrusted PR head',
    severity: 'critical',
    category: 'security',
    description: 'Checking out github.event.pull_request.head in a pull_request_target workflow executes untrusted fork code with base repo secrets and write tokens.',
    remediation: 'Use pull_request instead of pull_request_target, or avoid checking out untrusted PR head code.',
  },
  {
    id: 'AL004',
    title: 'Overly broad workflow permissions',
    severity: 'high',
    category: 'security',
    description: 'Granting write-all or broad write scopes at the workflow level expands blast radius across every job.',
    remediation: 'Set top-level `permissions: read-all` or `permissions: {}` and grant minimal write scopes per job only where needed.',
  },
  {
    id: 'AL005',
    title: 'Missing explicit top-level permissions block',
    severity: 'medium',
    category: 'security',
    description: 'Omitting top-level permissions falls back to repository/org defaults, which may grant read-write GITHUB_TOKEN.',
    remediation: 'Add explicit top-level `permissions: { contents: read }` (or `{}`).',
  },
  {
    id: 'AL006',
    title: 'Potential secret exposure in env or shell command',
    severity: 'high',
    category: 'security',
    description: 'Passing secrets at workflow-level env or echoing/curling secrets in run: blocks risks leaking credentials to logs or third-party steps.',
    remediation: 'Scope secrets to the specific step that needs them and never echo or embed secrets in URLs.',
  },
  {
    id: 'AL007',
    title: 'Missing job timeout-minutes',
    severity: 'medium',
    category: 'reliability',
    description: 'Jobs without timeout-minutes default to 360 minutes (6 hours), risking hung runners and runaway CI bills.',
    remediation: 'Set an explicit `timeout-minutes: 15` (or appropriate bound) on every job.',
  },
  {
    id: 'AL008',
    title: 'Missing concurrency cancellation',
    severity: 'low',
    category: 'reliability',
    description: 'Without a concurrency group and cancel-in-progress: true, rapid pushes waste CI minutes on superseded runs.',
    remediation: 'Add `concurrency: { group: ${{ github.workflow }}-${{ github.ref }}, cancel-in-progress: true }`.',
  },
  {
    id: 'AL009',
    title: 'Unpinned Docker container image',
    severity: 'high',
    category: 'supply-chain',
    description: 'Docker images using :latest or no digest can silently change between runs.',
    remediation: 'Pin Docker images to an immutable sha256 digest (e.g. image@sha256:...).',
  },
  {
    id: 'AL010',
    title: 'actions/checkout without persist-credentials: false',
    severity: 'medium',
    category: 'security',
    description: 'By default actions/checkout persists GITHUB_TOKEN in .git/config, exposing it to subsequent steps and build scripts.',
    remediation: 'Add `with: { persist-credentials: false }` to actions/checkout.',
  },
  {
    id: 'AL011',
    title: 'Self-hosted runner on untrusted pull request trigger',
    severity: 'high',
    category: 'security',
    description: 'Running pull_request or pull_request_target workflows on self-hosted runners allows external forks to compromise persistent infrastructure.',
    remediation: 'Use GitHub-hosted ephemeral runners (e.g. ubuntu-24.04) for pull request workflows.',
  },
  {
    id: 'AL012',
    title: 'Deprecated or floating runner / runtime',
    severity: 'medium',
    category: 'reliability',
    description: 'Floating -latest runners or deprecated ubuntu-20.04 / set-output commands cause unexpected CI breakage.',
    remediation: 'Pin runner labels to an explicit OS version (e.g. ubuntu-24.04) and replace deprecated ::set-output with $GITHUB_OUTPUT.',
  },
];

function getTriggers(doc) {
  const onVal = doc.on ?? doc['true']; // YAML 1.1 quirk safety
  if (!onVal) return [];
  if (typeof onVal === 'string') return [onVal];
  if (Array.isArray(onVal)) return onVal.map(String);
  if (typeof onVal === 'object') return Object.keys(onVal);
  return [];
}

function getLine(lineMap, path, fallback = 1) {
  return lineMap.get(path) || fallback;
}

function getSnippet(lines, lineNo) {
  if (!lines || lineNo < 1 || lineNo > lines.length) return '';
  return lines[lineNo - 1].trim().slice(0, 160);
}

export function runRules(doc, lines, lineMap) {
  const findings = [];
  const triggers = getTriggers(doc);
  const hasPrTarget = triggers.includes('pull_request_target');
  const hasUntrustedPr = hasPrTarget || triggers.includes('pull_request');

  function add(ruleId, { message, line, job = null, step = null, fix }) {
    const rule = RULES.find((r) => r.id === ruleId);
    findings.push({
      ruleId: rule.id,
      severity: rule.severity,
      category: rule.category,
      message,
      line: line || 1,
      job,
      step,
      snippet: getSnippet(lines, line || 1),
      fix: fix || rule.remediation,
    });
  }

  // AL004 & AL005: Top-level permissions
  if (doc.permissions === undefined) {
    add('AL005', {
      message: 'Workflow is missing an explicit top-level `permissions:` block.',
      line: 1,
      fix: 'Add `permissions:\n  contents: read` at the top level of the workflow.',
    });
  } else if (doc.permissions === 'write-all') {
    const line = getLine(lineMap, 'permissions', 1);
    add('AL004', {
      message: 'Top-level `permissions: write-all` grants full write access to all jobs.',
      line,
      fix: 'Replace `permissions: write-all` with `permissions: { contents: read }` and scope write access per job.',
    });
  } else if (doc.permissions && typeof doc.permissions === 'object') {
    for (const [scope, level] of Object.entries(doc.permissions)) {
      if (level === 'write' && WRITE_SCOPES.has(scope)) {
        const line = getLine(lineMap, `permissions.${scope}`, getLine(lineMap, 'permissions', 1));
        add('AL004', {
          message: `Workflow-level permission \`${scope}: write\` is overly broad.`,
          line,
          fix: `Move \`${scope}: write\` down to only the specific job that requires it.`,
        });
      }
    }
  }

  // AL006: Secrets in workflow-level env
  if (doc.env && typeof doc.env === 'object') {
    for (const [k, v] of Object.entries(doc.env)) {
      if (typeof v === 'string' && v.includes('secrets.')) {
        const line = getLine(lineMap, `env.${k}`, getLine(lineMap, 'env', 1));
        add('AL006', {
          message: `Secret referenced in workflow-level \`env.${k}\` is exposed to every job and step.`,
          line,
          fix: `Move \`${k}\` into the \`env:\` block of only the specific step that uses it.`,
        });
      }
    }
  }

  // AL008: Concurrency cancellation on push/pull_request
  if ((triggers.includes('push') || triggers.includes('pull_request')) && !doc.concurrency) {
    add('AL008', {
      message: 'Workflow lacks a `concurrency:` block with `cancel-in-progress: true`.',
      line: getLine(lineMap, 'on', 1),
      fix: 'Add `concurrency: { group: ${{ github.workflow }}-${{ github.ref }}, cancel-in-progress: true }`.',
    });
  } else if (doc.concurrency && typeof doc.concurrency === 'object' && doc.concurrency['cancel-in-progress'] !== true) {
    if (triggers.includes('pull_request')) {
      add('AL008', {
        message: 'Concurrency block does not set `cancel-in-progress: true` for pull_request runs.',
        line: getLine(lineMap, 'concurrency', 1),
        fix: 'Set `cancel-in-progress: true` inside your `concurrency:` block.',
      });
    }
  }

  const jobs = doc.jobs && typeof doc.jobs === 'object' ? doc.jobs : {};
  let jobsCount = 0;
  let stepsCount = 0;

  for (const [jobId, job] of Object.entries(jobs)) {
    if (!job || typeof job !== 'object') continue;
    jobsCount++;
    const jobPath = `jobs.${jobId}`;
    const jobLine = getLine(lineMap, jobPath, 1);

    // AL007: Missing timeout-minutes
    if (job['timeout-minutes'] === undefined || job['timeout-minutes'] === null) {
      add('AL007', {
        message: `Job \`${jobId}\` has no \`timeout-minutes\` set (defaults to 360 minutes).`,
        line: jobLine,
        job: jobId,
        fix: `Add \`timeout-minutes: 15\` under \`jobs.${jobId}\`.`,
      });
    }

    // AL009: Unpinned job container image
    const containerImg = typeof job.container === 'string' ? job.container : job.container?.image;
    if (typeof containerImg === 'string') {
      const hasDigest = containerImg.includes('@sha256:');
      const isLatest = containerImg.endsWith(':latest') || (!containerImg.includes(':') && !hasDigest);
      if (isLatest) {
        add('AL009', {
          message: `Job \`${jobId}\` container image \`${containerImg}\` is unpinned.`,
          line: getLine(lineMap, `${jobPath}.container`, jobLine),
          job: jobId,
          fix: `Pin container image \`${containerImg}\` to an explicit @sha256: digest.`,
        });
      }
    }

    // AL011 & AL012: runs-on checks
    const runsOn = job['runs-on'];
    const labels = Array.isArray(runsOn) ? runsOn.map(String) : runsOn ? [String(runsOn)] : [];
    const runsOnLine = getLine(lineMap, `${jobPath}.runs-on`, jobLine);
    for (const label of labels) {
      if (hasUntrustedPr && label.toLowerCase().includes('self-hosted')) {
        add('AL011', {
          message: `Job \`${jobId}\` uses \`self-hosted\` runner on untrusted PR trigger.`,
          line: runsOnLine,
          job: jobId,
          fix: 'Use an ephemeral GitHub-hosted runner (e.g. `ubuntu-24.04`) for pull request workflows.',
        });
      }
      if (label === 'ubuntu-20.04' || label.endsWith('-latest')) {
        add('AL012', {
          message: `Job \`${jobId}\` uses ${label === 'ubuntu-20.04' ? 'deprecated' : 'floating'} runner label \`${label}\`.`,
          line: runsOnLine,
          job: jobId,
          fix: `Pin \`runs-on\` to an explicit versioned runner such as \`ubuntu-24.04\`.`,
        });
      }
    }

    // Steps inspection
    const steps = Array.isArray(job.steps) ? job.steps : [];
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (!step || typeof step !== 'object') continue;
      stepsCount++;
      const stepPath = `${jobPath}.steps[${i}]`;
      const stepLabel = step.name || step.id || `step-${i + 1}`;
      const stepLine = getLine(lineMap, stepPath, jobLine);

      // uses: checks (AL001, AL003, AL009, AL010)
      if (typeof step.uses === 'string') {
        const uses = step.uses.trim();
        const usesLine = getLine(lineMap, `${stepPath}.uses`, stepLine);

        if (uses.startsWith('docker://')) {
          const hasDigest = uses.includes('@sha256:');
          const img = uses.slice('docker://'.length);
          if (img.endsWith(':latest') || (!img.includes(':') && !hasDigest)) {
            add('AL009', {
              message: `Step \`${stepLabel}\` uses unpinned Docker action \`${uses}\`.`,
              line: usesLine,
              job: jobId,
              step: stepLabel,
              fix: `Pin \`${uses}\` to an explicit @sha256: digest.`,
            });
          }
        } else if (!uses.startsWith('./') && !uses.startsWith('../')) {
          const atIdx = uses.lastIndexOf('@');
          const ref = atIdx > 0 ? uses.slice(atIdx + 1) : '';
          if (!SHA40_RE.test(ref)) {
            add('AL001', {
              message: `Action \`${uses}\` is not pinned to a 40-character commit SHA.`,
              line: usesLine,
              job: jobId,
              step: stepLabel,
              fix: `Pin \`${uses}\` to a full 40-char commit SHA with a version comment.`,
            });
          }
        }

        const isCheckout = uses.startsWith('actions/checkout@');
        if (isCheckout) {
          const withObj = step.with && typeof step.with === 'object' ? step.with : {};
          if (withObj['persist-credentials'] !== false) {
            add('AL010', {
              message: `\`actions/checkout\` in \`${stepLabel}\` does not set \`persist-credentials: false\`.`,
              line: usesLine,
              job: jobId,
              step: stepLabel,
              fix: 'Add `with:\n  persist-credentials: false` to this checkout step.',
            });
          }
          if (hasPrTarget) {
            const refVal = String(withObj.ref || '');
            if (
              refVal.includes('github.event.pull_request.head') ||
              refVal.includes('github.head_ref') ||
              /refs\/pull\/[^/\n]+\/(?:head|merge)/i.test(refVal)
            ) {
              add('AL003', {
                message: `\`pull_request_target\` workflow checks out untrusted PR head (\`${refVal}\`) in \`${stepLabel}\`.`,
                line: getLine(lineMap, `${stepPath}.with.ref`, usesLine),
                job: jobId,
                step: stepLabel,
                fix: 'Switch trigger to `pull_request` or do not check out untrusted PR head refs.',
              });
            }
          }
        }
      }

      // run: checks (AL002, AL006, AL012)
      if (typeof step.run === 'string') {
        const runText = step.run;
        const runLine = getLine(lineMap, `${stepPath}.run`, stepLine);

        // AL002: Untrusted ${{ ... }} expression interpolation (linear scan, handles >200-char & format())
        let scanPos = 0;
        while (scanPos < runText.length) {
          const open = runText.indexOf('${{', scanPos);
          if (open === -1) break;
          const close = runText.indexOf('}}', open + 3);
          if (close === -1) break;
          const expr = runText.slice(open, close + 2);
          scanPos = close + 2;
          const hit = UNTRUSTED_EXPRESSIONS.find((u) => expr.includes(u));
          if (hit) {
            add('AL002', {
              message: `Potential script injection via \`${hit}\` directly inside \`run:\` in \`${stepLabel}\`.`,
              line: runLine,
              job: jobId,
              step: stepLabel,
              fix: `Pass \`${expr.slice(0, 80)}\` via step \`env:\` and reference it as a double-quoted shell variable.`,
            });
            break;
          }
        }

        // AL006: Echoing or curling secrets in run:
        if (
          /(?:echo|printf)\s+[^\n]*\$\{\{\s*secrets\./i.test(runText) ||
          /(?:curl|wget)\s+[^\n]*https?:\/\/[^\s]*\$\{\{\s*secrets\./i.test(runText)
        ) {
          add('AL006', {
            message: `Step \`${stepLabel}\` may leak a secret via echo/printf or URL interpolation.`,
            line: runLine,
            job: jobId,
            step: stepLabel,
            fix: 'Pass secrets via `env:` and HTTP Authorization headers rather than URLs or stdout.',
          });
        }

        // AL012: Deprecated ::set-output
        if (runText.includes('::set-output')) {
          add('AL012', {
            message: `Step \`${stepLabel}\` uses deprecated \`::set-output\` workflow command.`,
            line: runLine,
            job: jobId,
            step: stepLabel,
            fix: 'Replace `::set-output` with `echo "key=value" >> "$GITHUB_OUTPUT"`.',
          });
        }
      }
    }
  }

  return { findings, jobsCount, stepsCount };
}
