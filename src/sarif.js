import { RULES } from './rules.js';

const SARIF_LEVEL = {
  critical: 'error',
  high: 'error',
  medium: 'warning',
  low: 'note',
};

export function toSarif(resultsInput) {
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
