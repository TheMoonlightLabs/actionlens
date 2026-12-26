#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { auditWorkflow, formatMarkdown, SEVERITY_ORDER } from '../src/audit.js';
import { toSarif } from '../src/sarif.js';

const VERSION = '0.1.0';

function printHelp() {
  console.log(`ActionLens v${VERSION} — GitHub Actions Security, Supply-Chain & Reliability Auditor

Usage:
  actionlens <file-or-dir> [options]

Options:
  --format <text|json|sarif|markdown>  Output format (default: text)
  --fail-on <critical|high|medium|low> Exit with code 1 if any finding >= threshold
  --version                            Print version
  --help                               Show this help
`);
}

function collectFiles(targetPath) {
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) return [targetPath];
  if (stat.isDirectory()) {
    const out = [];
    for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
      if (entry.isFile() && /\.(ya?ml)$/i.test(entry.name)) {
        out.push(path.join(targetPath, entry.name));
      }
    }
    return out.sort();
  }
  return [];
}

function formatText(results) {
  const lines = [];
  for (const r of results) {
    if (!r.ok) {
      lines.push(`[ERROR] ${r.filename}: ${r.error}`);
      continue;
    }
    lines.push(
      `=== ${r.filename} | Score: ${r.score}/100 (Grade ${r.grade}) | Findings: ${r.summary.total} ===`,
    );
    if (r.findings.length === 0) {
      lines.push('  OK: No issues found.');
    } else {
      for (const f of r.findings) {
        lines.push(`  L${f.line} [${f.severity.toUpperCase()}] ${f.ruleId}: ${f.message}`);
        lines.push(`       Fix: ${f.fix.replace(/\n/g, ' ')}`);
      }
    }
  }
  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  let target = null;
  let format = 'text';
  let failOn = null;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') {
      printHelp();
      process.exit(0);
    } else if (a === '--version' || a === '-v') {
      console.log(VERSION);
      process.exit(0);
    } else if (a === '--format' || a === '-f') {
      format = args[++i] || 'text';
    } else if (a === '--fail-on') {
      failOn = (args[++i] || '').toLowerCase();
    } else if (!a.startsWith('-')) {
      target = a;
    }
  }

  if (!target) {
    printHelp();
    process.exit(2);
  }
  if (!['text', 'json', 'sarif', 'markdown'].includes(format)) {
    console.error(`Invalid --format: ${format}`);
    process.exit(2);
  }
  if (failOn && !SEVERITY_ORDER[failOn]) {
    console.error(`Invalid --fail-on threshold: ${failOn}`);
    process.exit(2);
  }
  if (!fs.existsSync(target)) {
    console.error(`Path not found: ${target}`);
    process.exit(2);
  }

  const files = collectFiles(target);
  if (files.length === 0) {
    console.error(`No .yml or .yaml files found at: ${target}`);
    process.exit(2);
  }

  const results = files.map((filePath) => {
    const content = fs.readFileSync(filePath, 'utf8');
    return auditWorkflow(content, path.relative(process.cwd(), filePath) || path.basename(filePath));
  });

  if (format === 'json') {
    console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 2));
  } else if (format === 'sarif') {
    console.log(JSON.stringify(toSarif(results), null, 2));
  } else if (format === 'markdown') {
    console.log(results.map(formatMarkdown).join('\n'));
  } else {
    console.log(formatText(results));
  }

  if (failOn) {
    const threshold = SEVERITY_ORDER[failOn];
    const shouldFail = results.some(
      (r) => !r.ok || r.findings.some((f) => (SEVERITY_ORDER[f.severity] || 0) >= threshold),
    );
    if (shouldFail) process.exit(1);
  }
}

main();
