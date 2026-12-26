#!/usr/bin/env node
/**
 * Zero-dependency bundler that combines src/ + worker/index.js into a single
 * self-contained ES module (worker/dist.js) ready for Cloudflare Workers.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function stripImportsExports(code) {
  return code
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^export\s+\{[^}]*\};?\s*$/gm, '')
    .replace(/^export\s+(?=(?:const|let|var|function|async\s+function|class)\s)/gm, '');
}

const parts = [
  'src/yaml.js',
  'src/rules.js',
  'src/audit.js',
  'src/sarif.js',
  'worker/index.js',
];

const bundled = [
  '// Auto-generated single-file Cloudflare Worker bundle for ActionLens v0.1.0',
  '// Run `npm run build:worker` to regenerate from src/ and worker/index.js',
  '',
  ...parts.map((rel) => {
    const raw = fs.readFileSync(path.join(root, rel), 'utf8');
    return `// --- ${rel} ---\n${stripImportsExports(raw).trim()}\n`;
  }),
].join('\n');

const outPath = path.join(root, 'worker/dist.js');
fs.writeFileSync(outPath, bundled, 'utf8');
console.log(`Built ${outPath} (${bundled.length} bytes)`);
