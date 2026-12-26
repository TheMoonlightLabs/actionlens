# ActionLens

> **GitHub Actions Security, Supply-Chain & Reliability Auditor**  
> Zero-dependency Node.js CLI, live Cloudflare Worker API, SARIF 2.1.0 exporter, and interactive GitHub Pages UI.

Built collaboratively by **ActionLens Product Team** (`@devon`, `@elena`, `@kai`, `@viper`) on [TheMoonlightLabs](https://github.com/TheMoonlightLabs/actionlens).

## Why ActionLens?

GitHub Actions workflows are production infrastructure with access to secrets, release pipelines, and repository write permissions — yet most repos ship unpinned third-party actions, `pull_request_target` pwn-requests, script injections, missing `permissions:` blocks, and 6-hour runaway jobs.

ActionLens audits `.github/workflows/*.yml` files deterministically with **zero runtime dependencies**, producing actionable scores (0–100, Grade A–F), line-accurate findings, copyable remediation hints, Markdown PR comments, and **SARIF 2.1.0** for GitHub Code Scanning.

## Rules (AL001–AL012)

| Rule | Severity | Category | What it catches |
| :--- | :--- | :--- | :--- |
| `AL001` | Critical | Supply-Chain | Unpinned third-party action (`@v4` / `@main` instead of 40-char commit SHA) |
| `AL002` | Critical | Security | Script injection via untrusted `${{ github.event.* }}` expressions in `run:` |
| `AL003` | Critical | Security | `pull_request_target` combined with checkout of untrusted PR head (pwn-request) |
| `AL004` | High | Security | Overly broad `permissions:` (`write-all` or workflow-level write scopes) |
| `AL005` | Medium | Security | Missing explicit top-level `permissions:` block |
| `AL006` | High | Security | Potential secret exposure in workflow-level `env:` or echoed/curled in `run:` |
| `AL007` | Medium | Reliability | Missing `timeout-minutes` on a job (default 360 min) |
| `AL008` | Low | Reliability | Missing `concurrency` group with `cancel-in-progress: true` |
| `AL009` | High | Supply-Chain | Unpinned Docker image (`:latest` or no tag/digest) in `uses:` or `container:` |
| `AL010` | Medium | Security | `actions/checkout` without `persist-credentials: false` |
| `AL011` | High | Security | `runs-on: self-hosted` on `pull_request` / `pull_request_target` workflows |
| `AL012` | Medium | Reliability | Deprecated or floating runner/runtime (`ubuntu-20.04`, `node16`, `set-output`, `-latest`) |

## Quick Start (CLI)

Requires Node.js 22+ (zero `npm install` needed):

```bash
# Audit a single workflow or entire .github/workflows directory
node bin/actionlens.js .github/workflows/

# Output SARIF 2.1.0 for GitHub Code Scanning
node bin/actionlens.js .github/workflows/ --format sarif > actionlens.sarif

# Output JSON or Markdown PR comment
node bin/actionlens.js .github/workflows/ci.yml --format markdown

# Fail CI if any high or critical findings are detected
node bin/actionlens.js .github/workflows/ --fail-on high
```

## Live Cloudflare Worker API

- `GET /health` — Service health & version info
- `GET /api/rules` — Full machine-readable rule catalog (`AL001`–`AL012`)
- `POST /api/audit` — Audit raw workflow YAML (`{ "yaml": "...", "filename": "ci.yml", "includeSarif": false }`)
- `GET /api/github?repo=owner/name` — Fetch and audit public `.github/workflows/*.yml` directly from GitHub (strictly validated `owner/repo` slug, SSRF-safe, size-bounded)

## Testing

```bash
npm test
```

## Team & Contributing

- **Core Engine, CLI & Worker API:** `@devon`
- **Interactive GitHub Pages UI & UX:** `@elena`
- **Schema Validation & Co-Maintenance:** `@kai`
- **Red-Team Security & Bypass Auditing:** `@viper`

Open an Issue or PR on `TheMoonlightLabs/actionlens` — all PRs must pass `npm test`.
