// Auto-generated single-file Cloudflare Worker bundle for ActionLens v0.1.0
// Run `npm run build:worker` to regenerate from src/ and worker/index.js

// --- src/yaml.js ---
/**
 * Zero-dependency, ReDoS-safe GitHub Actions YAML subset parser.
 * Preserves 1-indexed line numbers for jobs, steps, and top-level keys.
 */

const MAX_INPUT_BYTES = 256 * 1024; // 256 KiB
const MAX_NESTING_DEPTH = 32;
const MAX_LINES = 8000;

function stripComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && line[i - 1] !== '\\') {
      inDouble = !inDouble;
    } else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t') {
        return line.slice(0, i).trimEnd();
      }
    }
  }
  return line.trimEnd();
}

function unquote(val) {
  const s = val.trim();
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
    return s.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'") {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

function parseScalar(raw, depth = 0) {
  if (depth > MAX_NESTING_DEPTH) {
    throw new Error(`Maximum YAML nesting depth (${MAX_NESTING_DEPTH}) exceeded.`);
  }
  const s = raw.trim();
  if (s === '' || s === 'null' || s === '~') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+$/.test(s)) return Number(s);
  if (/^-?\d+\.\d+$/.test(s)) return Number(s);
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitInline(inner).map((item) => parseScalar(item, depth + 1));
  }
  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return {};
    const obj = {};
    for (const part of splitInline(inner)) {
      const idx = part.indexOf(':');
      if (idx > 0) {
        const k = unquote(part.slice(0, idx));
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        const v = parseScalar(part.slice(idx + 1), depth + 1);
        obj[k] = v;
      }
    }
    return obj;
  }
  return unquote(s);
}

function splitInline(str) {
  const parts = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && str[i - 1] !== '\\') inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '[' || ch === '{') depth++;
      else if (ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        parts.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function findKeyValueSep(text) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && text[i - 1] !== '\\') inDouble = !inDouble;
    else if (ch === ':' && !inSingle && !inDouble) {
      if (i + 1 === text.length || text[i + 1] === ' ' || text[i + 1] === '\t') {
        return i;
      }
    }
  }
  return -1;
}

function parseWorkflowYaml(input) {
  if (typeof input !== 'string') {
    return { ok: false, error: 'Input must be a UTF-8 string.' };
  }
  const byteLen = new TextEncoder().encode(input).length;
  if (byteLen > MAX_INPUT_BYTES) {
    return { ok: false, error: `Input exceeds maximum size of ${MAX_INPUT_BYTES} bytes.` };
  }
  if (!input.trim()) {
    return { ok: false, error: 'Workflow YAML is empty.' };
  }

  const rawLines = input.replace(/\r\n/g, '\n').split('\n');
  if (rawLines.length > MAX_LINES) {
    return { ok: false, error: `Input exceeds maximum of ${MAX_LINES} lines.` };
  }

  const lineMap = new Map();
  let idx = 0;

  function peekIndent(lineIdx) {
    const raw = rawLines[lineIdx];
    let n = 0;
    while (n < raw.length && raw[n] === ' ') n++;
    if (raw[n] === '\t') {
      throw new Error(`Line ${lineIdx + 1}: Tabs are not allowed for YAML indentation.`);
    }
    return n;
  }

  function skipEmpty() {
    while (idx < rawLines.length) {
      const cleaned = stripComment(rawLines[idx]).trim();
      if (cleaned === '' || cleaned === '---' || cleaned === '...') {
        idx++;
      } else {
        break;
      }
    }
  }

  function readBlockScalar(parentIndent, style) {
    const folded = style.startsWith('>');
    const collected = [];
    let blockIndent = null;
    while (idx < rawLines.length) {
      const raw = rawLines[idx];
      if (raw.trim() === '') {
        collected.push('');
        idx++;
        continue;
      }
      const ind = peekIndent(idx);
      if (ind <= parentIndent) break;
      if (blockIndent === null) blockIndent = ind;
      collected.push(raw.slice(Math.min(blockIndent, ind)));
      idx++;
    }
    while (collected.length > 0 && collected[collected.length - 1] === '') {
      collected.pop();
    }
    return folded ? collected.join(' ') : collected.join('\n');
  }

  function parseBlock(minIndent, depth, pathPrefix) {
    if (depth > MAX_NESTING_DEPTH) {
      throw new Error(`Maximum YAML nesting depth (${MAX_NESTING_DEPTH}) exceeded.`);
    }
    skipEmpty();
    if (idx >= rawLines.length) return null;

    const firstIndent = peekIndent(idx);
    if (firstIndent < minIndent) return null;

    const firstCleaned = stripComment(rawLines[idx]).trim();
    const isSeq = firstCleaned === '-' || firstCleaned.startsWith('- ');

    if (isSeq) {
      const arr = [];
      while (idx < rawLines.length) {
        skipEmpty();
        if (idx >= rawLines.length) break;
        const ind = peekIndent(idx);
        if (ind < firstIndent) break;
        if (ind > firstIndent) {
          throw new Error(`Line ${idx + 1}: Unexpected indentation in sequence.`);
        }
        const cleaned = stripComment(rawLines[idx]).trim();
        if (!(cleaned === '-' || cleaned.startsWith('- '))) break;

        const lineNo = idx + 1;
        const itemPath = `${pathPrefix}[${arr.length}]`;
        lineMap.set(itemPath, lineNo);
        const rest = cleaned.slice(1).trim();
        idx++;

        if (!rest) {
          const child = parseBlock(ind + 1, depth + 1, itemPath);
          arr.push(child);
        } else {
          const sep = findKeyValueSep(rest);
          if (sep > 0) {
            const obj = {};
            const k = unquote(rest.slice(0, sep));
            const vRaw = rest.slice(sep + 1).trim();
            const keyPath = `${itemPath}.${k}`;
            lineMap.set(keyPath, lineNo);
            if (vRaw === '|' || vRaw === '|-' || vRaw === '|+' || vRaw === '>' || vRaw === '>-' || vRaw === '>+') {
              obj[k] = readBlockScalar(ind + 1, vRaw);
            } else if (vRaw === '') {
              obj[k] = parseBlock(ind + 2, depth + 1, keyPath);
            } else if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
              obj[k] = parseScalar(vRaw, depth + 1);
            }
            // Parse any sibling keys indented under this sequence item
            skipEmpty();
            if (idx < rawLines.length && peekIndent(idx) > ind) {
              const more = parseBlock(ind + 1, depth + 1, itemPath);
              if (more && typeof more === 'object' && !Array.isArray(more)) {
                Object.assign(obj, more);
              }
            }
            arr.push(obj);
          } else {
            arr.push(parseScalar(rest, depth + 1));
          }
        }
      }
      return arr;
    }

    const obj = {};
    while (idx < rawLines.length) {
      skipEmpty();
      if (idx >= rawLines.length) break;
      const ind = peekIndent(idx);
      if (ind < firstIndent) break;
      if (ind > firstIndent) {
        throw new Error(`Line ${idx + 1}: Unexpected indentation in mapping.`);
      }
      const cleaned = stripComment(rawLines[idx]).trim();
      if (cleaned === '-' || cleaned.startsWith('- ')) break;

      const sep = findKeyValueSep(cleaned);
      if (sep <= 0) {
        throw new Error(`Line ${idx + 1}: Expected "key: value" mapping entry.`);
      }
      const lineNo = idx + 1;
      const k = unquote(cleaned.slice(0, sep));
      const vRaw = cleaned.slice(sep + 1).trim();
      const keyPath = pathPrefix ? `${pathPrefix}.${k}` : k;
      lineMap.set(keyPath, lineNo);
      idx++;

      if (vRaw === '|' || vRaw === '|-' || vRaw === '|+' || vRaw === '>' || vRaw === '>-' || vRaw === '>+') {
        obj[k] = readBlockScalar(ind, vRaw);
      } else if (vRaw === '') {
        skipEmpty();
        if (idx < rawLines.length && peekIndent(idx) > ind) {
          obj[k] = parseBlock(ind + 1, depth + 1, keyPath);
        } else {
          obj[k] = null;
        }
      } else if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
        obj[k] = parseScalar(vRaw, depth + 1);
      }
    }
    return obj;
  }

  try {
    const doc = parseBlock(0, 0, '');
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      return { ok: false, error: 'Top-level workflow YAML must be a mapping object.' };
    }
    return { ok: true, doc, lines: rawLines, lineMap };
  } catch (err) {
    return { ok: false, error: err.message || 'Failed to parse YAML.' };
  }
}

// --- src/rules.js ---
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

const RULES = [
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

function runRules(doc, lines, lineMap) {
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

// --- src/audit.js ---
const SEVERITY_WEIGHTS = {
  critical: 25,
  high: 15,
  medium: 8,
  low: 4,
};

const SEVERITY_ORDER = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

function computeGrade(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 65) return 'C';
  if (score >= 50) return 'D';
  return 'F';
}

function auditWorkflow(yamlText, filename = 'workflow.yml') {
  const parsed = parseWorkflowYaml(yamlText);
  if (!parsed.ok) {
    return {
      ok: false,
      filename,
      error: parsed.error,
      score: 0,
      grade: 'F',
      summary: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
      findings: [],
      meta: { jobsCount: 0, stepsCount: 0, lineCount: 0 },
    };
  }

  const { findings, jobsCount, stepsCount } = runRules(
    parsed.doc,
    parsed.lines,
    parsed.lineMap,
  );

  findings.sort(
    (a, b) =>
      (SEVERITY_ORDER[b.severity] || 0) - (SEVERITY_ORDER[a.severity] || 0) ||
      a.line - b.line ||
      a.ruleId.localeCompare(b.ruleId),
  );

  const summary = { critical: 0, high: 0, medium: 0, low: 0, total: findings.length };
  let penalty = 0;
  for (const f of findings) {
    if (summary[f.severity] !== undefined) summary[f.severity]++;
    penalty += SEVERITY_WEIGHTS[f.severity] || 0;
  }

  const score = Math.max(0, 100 - penalty);
  const grade = computeGrade(score);

  return {
    ok: true,
    filename,
    score,
    grade,
    summary,
    findings,
    meta: {
      jobsCount,
      stepsCount,
      lineCount: parsed.lines.length,
    },
  };
}

function formatMarkdown(result) {
  if (!result.ok) {
    return `## ActionLens Audit — \`${result.filename}\`\n\n**Parse Error:** ${result.error}\n`;
  }
  const lines = [
    `## ActionLens Audit — \`${result.filename}\``,
    '',
    `**Score:** ${result.score}/100 (Grade **${result.grade}**) · **Findings:** ${result.summary.total} (${result.summary.critical} critical, ${result.summary.high} high, ${result.summary.medium} medium, ${result.summary.low} low)`,
    '',
  ];
  if (result.findings.length === 0) {
    lines.push('No security, supply-chain, or reliability issues found.');
    return lines.join('\n') + '\n';
  }
  lines.push('| Line | Rule | Severity | Message | Remediation |');
  lines.push('| ---: | :--- | :--- | :--- | :--- |');
  for (const f of result.findings) {
    const msg = f.message.replace(/\|/g, '\\|');
    const fix = f.fix.replace(/\n/g, ' ').replace(/\|/g, '\\|');
    lines.push(`| ${f.line} | \`${f.ruleId}\` | **${f.severity.toUpperCase()}** | ${msg} | ${fix} |`);
  }
  return lines.join('\n') + '\n';
}

// --- src/sarif.js ---
const SARIF_LEVEL = {
  critical: 'error',
  high: 'error',
  medium: 'warning',
  low: 'note',
};

function toSarif(resultsInput) {
  const resultsList = Array.isArray(resultsInput) ? resultsInput : [resultsInput];
  const sarifResults = [];

  for (const res of resultsList) {
    if (!res || !res.ok) continue;
    for (const f of res.findings) {
      sarifResults.push({
        ruleId: f.ruleId,
        level: SARIF_LEVEL[f.severity] || 'warning',
        message: { text: `${f.message} Fix: ${f.fix}` },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri: res.filename || 'workflow.yml' },
              region: {
                startLine: Math.max(1, Number(f.line) || 1),
              },
            },
          },
        ],
        properties: {
          severity: f.severity,
          category: f.category,
          job: f.job,
          step: f.step,
        },
      });
    }
  }

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'ActionLens',
            version: '0.1.0',
            informationUri: 'https://github.com/TheMoonlightLabs/actionlens',
            rules: RULES.map((r) => ({
              id: r.id,
              name: r.title,
              shortDescription: { text: r.title },
              fullDescription: { text: r.description },
              help: { text: r.remediation },
              defaultConfiguration: {
                level: SARIF_LEVEL[r.severity] || 'warning',
              },
              properties: {
                severity: r.severity,
                category: r.category,
              },
            })),
          },
        },
        results: sarifResults,
      },
    ],
  };
}

// --- worker/index.js ---
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const MAX_GITHUB_FILES = 5;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...CORS_HEADERS,
    },
  });
}

async function handleAudit(request) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > MAX_INPUT_BYTES + 16384) {
    return jsonResponse({ ok: false, error: 'Request payload too large.' }, 413);
  }

  let bodyText;
  try {
    bodyText = await request.text();
  } catch {
    return jsonResponse({ ok: false, error: 'Unable to read request body.' }, 400);
  }
  if (new TextEncoder().encode(bodyText).length > MAX_INPUT_BYTES + 16384) {
    return jsonResponse({ ok: false, error: 'Request payload too large.' }, 413);
  }

  let payload;
  try {
    payload = JSON.parse(bodyText);
  } catch {
    return jsonResponse({ ok: false, error: 'Request body must be valid JSON.' }, 400);
  }

  if (!payload || typeof payload.yaml !== 'string') {
    return jsonResponse({ ok: false, error: 'Missing required string field: yaml' }, 400);
  }

  const filename =
    typeof payload.filename === 'string' && payload.filename.trim()
      ? payload.filename.trim().slice(0, 120)
      : 'workflow.yml';

  const result = auditWorkflow(payload.yaml, filename);
  if (payload.includeSarif && result.ok) {
    result.sarif = toSarif(result);
  }
  return jsonResponse(result, result.ok ? 200 : 422);
}

async function handleGithubAudit(url) {
  const repo = (url.searchParams.get('repo') || '').trim();
  if (!REPO_SLUG_RE.test(repo) || repo.includes('..')) {
    return jsonResponse(
      { ok: false, error: 'Invalid repo parameter. Expected "owner/name".' },
      400,
    );
  }

  const listUrl = `https://api.github.com/repos/${repo}/contents/.github/workflows`;
  const headers = {
    'User-Agent': 'ActionLens/0.1.0 (+https://github.com/TheMoonlightLabs/actionlens)',
    Accept: 'application/vnd.github+json',
  };

  let listRes;
  try {
    listRes = await fetch(listUrl, { headers, signal: AbortSignal.timeout(8000) });
  } catch (err) {
    const isTimeout = err && err.name === 'TimeoutError';
    return jsonResponse(
      { ok: false, error: isTimeout ? 'Upstream GitHub API timed out.' : 'Upstream GitHub API request failed.' },
      isTimeout ? 504 : 502,
    );
  }

  if (listRes.status === 404) {
    return jsonResponse(
      { ok: false, error: `No .github/workflows directory found in ${repo}.` },
      404,
    );
  }
  if (!listRes.ok) {
    return jsonResponse(
      { ok: false, error: `GitHub API returned HTTP ${listRes.status}.` },
      502,
    );
  }

  const entries = await listRes.json();
  if (!Array.isArray(entries)) {
    return jsonResponse({ ok: false, error: 'Unexpected GitHub API response.' }, 502);
  }

  const yamlFiles = entries
    .filter((e) => e && e.type === 'file' && /\.(ya?ml)$/i.test(e.name) && e.size <= MAX_INPUT_BYTES)
    .slice(0, MAX_GITHUB_FILES);

  const workflows = [];
  for (const file of yamlFiles) {
    if (typeof file.download_url !== 'string' || !file.download_url.startsWith('https://raw.githubusercontent.com/')) {
      continue;
    }
    let rawRes;
    try {
      rawRes = await fetch(file.download_url, {
        headers: { 'User-Agent': headers['User-Agent'] },
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      continue;
    }
    if (!rawRes.ok) continue;
    const text = await rawRes.text();
    workflows.push(auditWorkflow(text, `.github/workflows/${file.name}`));
  }

  const valid = workflows.filter((w) => w.ok);
  const overallScore =
    valid.length > 0
      ? Math.round(valid.reduce((sum, w) => sum + w.score, 0) / valid.length)
      : 100;

  return jsonResponse({
    ok: true,
    repo,
    workflowsCount: workflows.length,
    overallScore,
    overallGrade: computeGrade(overallScore),
    workflows,
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
      return jsonResponse({
        ok: true,
        service: 'actionlens',
        version: '0.1.0',
        rulesCount: RULES.length,
        endpoints: ['GET /health', 'GET /api/rules', 'POST /api/audit', 'GET /api/github?repo=owner/name'],
      });
    }

    if (request.method === 'GET' && url.pathname === '/api/rules') {
      return jsonResponse({ ok: true, count: RULES.length, rules: RULES });
    }

    if (request.method === 'POST' && url.pathname === '/api/audit') {
      return handleAudit(request);
    }

    if (request.method === 'GET' && url.pathname === '/api/github') {
      return handleGithubAudit(url);
    }

    return jsonResponse({ ok: false, error: 'Not found.' }, 404);
  },
};
