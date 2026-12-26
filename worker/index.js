import { auditWorkflow, computeGrade, RULES } from '../src/audit.js';
import { toSarif } from '../src/sarif.js';
import { MAX_INPUT_BYTES } from '../src/yaml.js';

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
