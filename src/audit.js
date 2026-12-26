import { parseWorkflowYaml } from './yaml.js';
import { RULES, runRules } from './rules.js';

const SEVERITY_WEIGHTS = {
  critical: 25,
  high: 15,
  medium: 8,
  low: 4,
};

export const SEVERITY_ORDER = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export function computeGrade(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 65) return 'C';
  if (score >= 50) return 'D';
  return 'F';
}

export function auditWorkflow(yamlText, filename = 'workflow.yml') {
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

export function formatMarkdown(result) {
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

export { RULES };
