/**
 * Zero-dependency, ReDoS-safe GitHub Actions YAML subset parser.
 * Preserves 1-indexed line numbers for jobs, steps, and top-level keys.
 */

export const MAX_INPUT_BYTES = 256 * 1024; // 256 KiB
export const MAX_NESTING_DEPTH = 32;
export const MAX_LINES = 8000;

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

export function parseWorkflowYaml(input) {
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
