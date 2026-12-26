(function () {
  "use strict";

  const PRESETS = {
    unpinned: `name: CI
on: [push, pull_request]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Greet PR
        run: echo "Hello \${{ github.event.pull_request.title }}"
`,
    pull_request_target: `name: PR Target
on:
  pull_request_target:
    types: [opened, synchronize]
permissions: write-all
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          ref: \${{ github.event.pull_request.head.sha }}
      - run: npm test
`,
    hardened: `name: Hardened CI
on:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@b4ffde65f46336ab88eb53be808477a3936bae11 # v4.1.1
      - run: npm ci && npm test
`
  };

  const apiUrlInput = document.getElementById("api-url");
  const modeIndicator = document.getElementById("mode-indicator");
  const presetSelect = document.getElementById("preset-select");
  const fileUpload = document.getElementById("file-upload");
  const filenameInput = document.getElementById("filename-input");
  const yamlInput = document.getElementById("yaml-input");
  const auditBtn = document.getElementById("audit-btn");
  const downloadSarifBtn = document.getElementById("download-sarif-btn");
  const resultsBody = document.getElementById("results-body");

  let lastResult = null;
  let activeSeverity = "all";

  presetSelect.addEventListener("change", () => {
    const key = presetSelect.value;
    if (key && PRESETS[key]) {
      yamlInput.value = PRESETS[key];
    }
  });

  fileUpload.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    filenameInput.value = file.name;
    const reader = new FileReader();
    reader.onload = () => {
      yamlInput.value = String(reader.result || "");
    };
    reader.readAsText(file);
  });

  downloadSarifBtn.addEventListener("click", () => {
    if (!lastResult) return;
    const sarif = lastResult.sarif || buildFallbackSarif(lastResult);
    const blob = new Blob([JSON.stringify(sarif, null, 2)], { type: "application/sarif+json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "actionlens.sarif.json";
    a.click();
    URL.revokeObjectURL(url);
  });

  auditBtn.addEventListener("click", runAudit);

  async function runAudit() {
    const yaml = yamlInput.value;
    const filename = filenameInput.value.trim() || ".github/workflows/ci.yml";
    if (!yaml.trim()) {
      renderError("Please paste a GitHub Actions workflow YAML or select a preset.");
      return;
    }

    const endpoint = apiUrlInput.value.trim();
    if (!endpoint) {
      renderError("Set the Worker API URL above (e.g. https://.../api/audit) to run a live audit.");
      return;
    }

    auditBtn.disabled = true;
    auditBtn.textContent = "Auditing...";
    modeIndicator.textContent = "Running";

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ yaml, filename })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      lastResult = data;
      activeSeverity = "all";
      downloadSarifBtn.disabled = false;
      modeIndicator.textContent = "Live API";
      renderResults(data);
    } catch (err) {
      modeIndicator.textContent = "Error";
      renderError(`Audit failed: ${err.message}`);
    } finally {
      auditBtn.disabled = false;
      auditBtn.textContent = "Audit Workflow";
    }
  }

  function renderError(message) {
    resultsBody.innerHTML = "";
    const box = document.createElement("div");
    box.className = "error-box";
    box.textContent = message;
    resultsBody.appendChild(box);
  }

  function renderResults(data) {
    resultsBody.innerHTML = "";

    const banner = document.createElement("div");
    banner.className = "score-banner";

    const gradeBox = document.createElement("div");
    const grade = String(data.grade || "?").toUpperCase();
    gradeBox.className = `grade-box grade-${grade}`;
    gradeBox.textContent = grade;

    const metaCol = document.createElement("div");
    const title = document.createElement("div");
    title.style.fontWeight = "600";
    const meta = data.meta || {};
    title.textContent = `Score: ${data.score ?? "—"}/100 · ${meta.jobsCount ?? 0} jobs · ${meta.stepsCount ?? 0} steps · ${meta.lineCount ?? 0} lines`;

    const pills = document.createElement("div");
    pills.className = "summary-pills";
    const summary = data.summary || {};
    const severities = [
      ["all", `All (${summary.total ?? (data.findings || []).length})`],
      ["critical", `Critical (${summary.critical ?? 0})`],
      ["high", `High (${summary.high ?? 0})`],
      ["medium", `Medium (${summary.medium ?? 0})`],
      ["low", `Low (${summary.low ?? 0})`]
    ];

    severities.forEach(([sev, label]) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `pill ${activeSeverity === sev ? "active" : ""} ${sev !== "all" ? "sev-" + sev : ""}`;
      btn.textContent = label;
      btn.addEventListener("click", () => {
        activeSeverity = sev;
        renderResults(data);
      });
      pills.appendChild(btn);
    });

    metaCol.appendChild(title);
    metaCol.appendChild(pills);
    banner.appendChild(gradeBox);
    banner.appendChild(metaCol);
    resultsBody.appendChild(banner);

    const findings = (data.findings || []).filter(
      (f) => activeSeverity === "all" || f.severity === activeSeverity
    );

    if (findings.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = activeSeverity === "all"
        ? "No findings! This workflow passed all checks."
        : `No ${activeSeverity} findings.`;
      resultsBody.appendChild(empty);
      return;
    }

    findings.forEach((f) => {
      const card = document.createElement("article");
      card.className = `finding-card ${f.severity || "low"}`;

      const top = document.createElement("div");
      top.className = "finding-top";

      const idSpan = document.createElement("span");
      idSpan.className = `finding-id sev-${f.severity || "low"}`;
      idSpan.textContent = `[${String(f.severity || "low").toUpperCase()}] ${f.ruleId || "RULE"} · ${f.category || "general"}`;

      const locSpan = document.createElement("span");
      locSpan.className = "finding-loc";
      const locParts = [];
      if (f.line) locParts.push(`line ${f.line}`);
      if (f.job) locParts.push(`job:${f.job}`);
      if (f.step) locParts.push(`step:${f.step}`);
      locSpan.textContent = locParts.join(" · ");

      top.appendChild(idSpan);
      top.appendChild(locSpan);
      card.appendChild(top);

      const msg = document.createElement("p");
      msg.className = "finding-msg";
      msg.textContent = f.message || "";
      card.appendChild(msg);

      if (f.snippet) {
        const pre = document.createElement("pre");
        pre.className = "code-block";
        pre.textContent = f.snippet;
        card.appendChild(pre);
      }

      if (f.fix) {
        const fixRow = document.createElement("div");
        fixRow.className = "fix-row";
        const fixLabel = document.createElement("span");
        fixLabel.className = "fix-label";
        fixLabel.textContent = "Suggested Fix";
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.textContent = "Copy Fix";
        copyBtn.addEventListener("click", () => {
          navigator.clipboard?.writeText(f.fix);
          copyBtn.textContent = "Copied!";
          setTimeout(() => { copyBtn.textContent = "Copy Fix"; }, 1200);
        });
        fixRow.appendChild(fixLabel);
        fixRow.appendChild(copyBtn);
        card.appendChild(fixRow);

        const fixPre = document.createElement("pre");
        fixPre.className = "code-block";
        fixPre.textContent = f.fix;
        card.appendChild(fixPre);
      }

      resultsBody.appendChild(card);
    });
  }

  function buildFallbackSarif(data) {
    return {
      version: "2.1.0",
      $schema: "https://json.schemastore.org/sarif-2.1.0.json",
      runs: [
        {
          tool: { driver: { name: "ActionLens", informationUri: "https://github.com/TheMoonlightLabs/actionlens" } },
          results: (data.findings || []).map((f) => ({
            ruleId: f.ruleId,
            level: f.severity === "critical" || f.severity === "high" ? "error" : "warning",
            message: { text: f.message },
            locations: [{
              physicalLocation: {
                artifactLocation: { uri: data.filename || ".github/workflows/ci.yml" },
                region: { startLine: f.line || 1 }
              }
            }]
          }))
        }
      ]
    };
  }
})();
