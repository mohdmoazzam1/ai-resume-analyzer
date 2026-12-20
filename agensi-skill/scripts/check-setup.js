#!/usr/bin/env node
"use strict";

/*
 * Setup check for the AI Resume Analyzer skill.
 * Self-contained script: uses only Node.js built-in modules (Node 18+).
 * Checks Node.js, built-in PDF/DOCX extraction, Ollama connectivity and the model.
 * The skill has no npm dependencies, so no install step is needed.
 */

const DEFAULT_MODEL = "qwen2.5:7b";
const DEFAULT_HOST = "http://localhost:11434";
const REQUEST_TIMEOUT_MS = 15000;

function normalizeHost(host) {
    let value = String(host || DEFAULT_HOST).trim().replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
    if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(value)) {
        throw new Error(`Ollama host must be local: ${value}`);
    }
    return value;
}

function hasModel(availableNames, wanted) {
    const wantedName = String(wanted).toLowerCase();
    return availableNames.some((name) => {
        const current = String(name).toLowerCase();
        if (current === wantedName) return true;
        if (!wantedName.includes(":") && current === `${wantedName}:latest`) return true;
        if (!current.includes(":") && `${current}:latest` === wantedName) return true;
        return false;
    });
}

async function checkSetUp(options) {
    const opts = options || {};
    const model = opts.model || process.env.OLLAMA_MODEL || DEFAULT_MODEL;
    const checks = [];
    let host;
    try {
        host = normalizeHost(opts.host || process.env.OLLAMA_HOST);
    } catch (error) {
        checks.push({
            name: "Local host",
            ok: false,
            detail: error.message,
            fix: "Use http://localhost:11434 or http://127.0.0.1:11434."
        });
        return { ok: false, host: String(opts.host || process.env.OLLAMA_HOST || DEFAULT_HOST), model, checks };
    }

    const nodeOk =
        typeof fetch === "function" &&
        Number.parseInt(process.versions.node.split(".")[0], 10) >= 18;
    checks.push({
        name: "Node.js 18+",
        ok: nodeOk,
        detail: nodeOk
            ? `Node.js ${process.version}`
            : `Node.js ${process.version} is too old. Install Node.js 18 or newer from https://nodejs.org`
    });

    checks.push({
        name: "npm dependencies",
        ok: true,
        detail: "None needed. The skill uses only Node.js built-in modules."
    });

    checks.push({
        name: "Document extraction",
        ok: true,
        detail: "Built-in PDF and DOCX text extraction is available (no OCR)."
    });

    if (!nodeOk) {
        return { ok: false, host, model, checks };
    }

    let models = [];
    let ollamaOk = false;
    let ollamaDetail = "";

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        const response = await fetch(`${host}/api/tags`, { signal: controller.signal, redirect: "error" });
        const text = await response.text();
        if (!response.ok) {
            ollamaDetail = `Ollama answered with HTTP ${response.status} at ${host}`;
        } else {
            const data = JSON.parse(text);
            models = (data.models || [])
                .map((item) => (item && (item.name || item.model)) || "")
                .filter(Boolean);
            ollamaOk = true;
            ollamaDetail = `Ollama is running at ${host}`;
        }
    } catch (error) {
        if (error && (error.name === "AbortError" || error.name === "TimeoutError")) {
            ollamaDetail = `Ollama at ${host} did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds.`;
        } else {
            ollamaDetail = `Cannot connect to Ollama at ${host}.`;
        }
    } finally {
        clearTimeout(timer);
    }

    checks.push({
        name: "Ollama server",
        ok: ollamaOk,
        detail: ollamaDetail,
        fix: ollamaOk
            ? ""
            : "Install Ollama from https://ollama.com/download and start it (run: ollama serve)."
    });

    const modelOk = ollamaOk && hasModel(models, model);
    checks.push({
        name: `Model ${model}`,
        ok: modelOk,
        detail: modelOk
            ? `Model ${model} is installed.`
            : ollamaOk
              ? `Model ${model} is not installed. Installed: ${models.length ? models.join(", ") : "none"}.`
              : `Cannot check model ${model} until Ollama is reachable.`,
        fix: modelOk ? "" : `Run: ollama pull ${model}`
    });

    return { ok: checks.every((item) => item.ok), host, model, checks };
}

function formatChecks(result) {
    const lines = [`Ollama host: ${result.host}`, `Model: ${result.model}`, ""];
    for (const check of result.checks) {
        lines.push(`${check.ok ? "OK  " : "FAIL"} ${check.name}: ${check.detail}`);
        if (!check.ok && check.fix) lines.push(`     FIX: ${check.fix}`);
    }
    lines.push("");
    lines.push(result.ok ? "Setup is complete. You can analyze resumes now." : "Setup is not complete. Fix the items above.");
    return lines.join("\n");
}

function parseArgs(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i += 1) {
        const token = argv[i];
        if (token === "--help" || token === "-h") {
            args.help = true;
        } else if (token === "--model" || token === "--host") {
            const value = argv[i + 1];
            if (value === undefined || value.startsWith("--")) {
                throw new Error(`Option ${token} needs a value.`);
            }
            args[token.slice(2)] = value;
            i += 1;
        } else {
            throw new Error(`Unknown option: ${token}`);
        }
    }
    return args;
}

async function main(argv) {
    let args;
    try {
        args = parseArgs(argv);
    } catch (error) {
        console.error(`Error: ${error.message}`);
        console.error("Usage: node check-setup.js [--model qwen2.5:7b] [--host http://localhost:11434]");
        return 2;
    }
    if (args.help) {
        console.log("Usage: node check-setup.js [--model qwen2.5:7b] [--host http://localhost:11434]");
        return 0;
    }
    const result = await checkSetUp({ model: args.model, host: args.host });
    console.log(formatChecks(result));
    return result.ok ? 0 : 1;
}

if (require.main === module) {
    main(process.argv.slice(2))
        .then((code) => {
            process.exitCode = code;
        })
        .catch((error) => {
            console.error(`Error [UNEXPECTED]: ${error && error.message ? error.message : String(error)}`);
            process.exitCode = 1;
        });
}

module.exports = {
    DEFAULT_MODEL,
    DEFAULT_HOST,
    hasModel,
    normalizeHost,
    checkSetUp,
    formatChecks,
    parseArgs,
    main
};
