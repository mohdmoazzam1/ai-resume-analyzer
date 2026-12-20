"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const compare = require("../scripts/compare.js");
const helpers = require("./helpers.js");

const ROOT = path.resolve(__dirname, "..");
const SAMPLE_RESUME = path.join(ROOT, "examples", "sample-resume.txt");

const OUTPUTS = {
    "JOB-ALPHA": {
        matchScore: 65,
        matchingSkills: ["AlphaSkill"],
        missingSkills: ["AlphaGap"],
        recommendations: ["Alpha recommendation."],
        improvedSummary: "Alpha summary."
    },
    "JOB-BETA": {
        matchScore: 92,
        matchingSkills: ["BetaSkill", "SharedSkill"],
        missingSkills: [],
        recommendations: ["Beta recommendation."],
        improvedSummary: "Beta summary."
    },
    "JOB-GAMMA": {
        matchScore: 80,
        matchingSkills: ["GammaSkill"],
        missingSkills: ["GammaGap"],
        recommendations: ["Gamma recommendation."],
        improvedSummary: "Gamma summary."
    },
    "JOB-MANUAL": {
        matchScore: 75,
        matchingSkills: ["ManualSkill"],
        missingSkills: ["ManualGap"],
        recommendations: ["Manual recommendation."],
        improvedSummary: "Manual summary."
    }
};

function makeHandler() {
    const state = { tagsCalls: 0, generateCalls: 0, prompts: [] };
    const handler = (req, res, body) => {
        if (req.url === "/api/tags" && req.method === "GET") {
            state.tagsCalls += 1;
            helpers.sendJson(res, 200, { models: [{ name: "qwen2.5:7b" }] });
            return;
        }
        if (req.url === "/api/generate" && req.method === "POST") {
            state.generateCalls += 1;
            const request = JSON.parse(body || "{}");
            state.prompts.push(request.prompt);
            if (request.prompt.includes("JOB-BAD")) {
                helpers.sendJson(res, 200, { response: "not-json" });
                return;
            }
            for (const [marker, output] of Object.entries(OUTPUTS)) {
                if (request.prompt.includes(marker)) {
                    helpers.sendJson(res, 200, { response: JSON.stringify(output) });
                    return;
                }
            }
            helpers.sendJson(res, 400, { error: "missing marker" });
            return;
        }
        helpers.sendJson(res, 404, { error: "not found" });
    };
    return { state, handler };
}

function runCompare(args, env) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [path.join(ROOT, "scripts", "compare.js"), ...args], {
            env: { ...process.env, OLLAMA_HOST: env.OLLAMA_HOST, OLLAMA_MODEL: "" }
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => { stdout += chunk; });
        child.stderr.on("data", (chunk) => { stderr += chunk; });
        child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
}

describe("compare.js multiple job comparisons", () => {
    test("analyzes each job independently, ranks by score, and does not cross-contaminate prompts", async () => {
        const { state, handler } = makeHandler();
        const mock = await helpers.startMockOllama(handler);
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-jobs-"));
        try {
            fs.writeFileSync(path.join(dir, "01-backend.txt"), "Backend Developer\nJOB-ALPHA\nBuild REST APIs with Node.js and PostgreSQL.");
            fs.writeFileSync(path.join(dir, "02-node.txt"), "Node.js Developer\nJOB-BETA\nBuild Node.js services with Express.js.");
            fs.writeFileSync(path.join(dir, "03-fullstack.txt"), "Full Stack Developer\nJOB-GAMMA\nBuild web apps with JavaScript and PostgreSQL.");
            const result = await runCompare(["--resume", SAMPLE_RESUME, "--jobs", dir], { OLLAMA_HOST: mock.url });
            assert.equal(result.status, 0, result.stderr);
            const data = JSON.parse(result.stdout);
            assert.equal(data.success, true);
            assert.equal(data.meta.jobCount, 3);
            assert.equal(data.meta.successCount, 3);
            assert.equal(data.failures.length, 0);
            assert.deepEqual(data.results.map((r) => r.analysis.matchScore), [92, 80, 65]);
            assert.deepEqual(data.results.map((r) => r.rank), [1, 2, 3]);
            assert.deepEqual(data.results.map((r) => r.label), ["Node.js Developer", "Full Stack Developer", "Backend Developer"]);
            assert.deepEqual(data.results[0].analysis.matchingSkills, ["BetaSkill", "SharedSkill"]);
            assert.deepEqual(data.results[1].analysis.matchingSkills, ["GammaSkill"]);
            assert.deepEqual(data.results[2].analysis.matchingSkills, ["AlphaSkill"]);
            assert.equal(data.results[0].relative.scoreDeltaFromTop, 0);
            assert.equal(data.results[1].relative.scoreDeltaFromTop, -12);
            assert.equal(data.results[2].relative.scoreDeltaFromTop, -27);
            assert.equal(state.generateCalls, 3, "one AI call per job");
            assert.equal(state.tagsCalls, 1, "model check runs once");
            assert.equal(state.prompts.length, 3);
            for (const prompt of state.prompts) {
                const markers = Object.keys(OUTPUTS).concat(["JOB-BAD"]).filter((marker) => prompt.includes(marker));
                assert.equal(markers.length, 1, `prompt contains markers: ${markers.join(",")}`);
                assert.match(prompt, /Maya Cortez/);
            }
        } finally {
            await mock.close();
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("keeps successful results when one job fails and writes JSON and Markdown", async () => {
        const { state, handler } = makeHandler();
        const mock = await helpers.startMockOllama(handler);
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-compare-"));
        try {
            const good = path.join(dir, "good.txt");
            const bad = path.join(dir, "bad.txt");
            fs.writeFileSync(good, "Good Role\nJOB-BETA\nBuild Node.js services with Express.js.");
            fs.writeFileSync(bad, "Bad Role\nJOB-BAD\nThis job causes invalid JSON from the mock.");
            const jsonFile = path.join(dir, "comparison.json");
            const mdFile = path.join(dir, "comparison.md");
            const result = await runCompare(
                [
                    "--resume", SAMPLE_RESUME,
                    "--job", good,
                    "--job", bad,
                    "--job-text", "Manual Role::JOB-MANUAL Build backend APIs with Node.js and PostgreSQL.",
                    "--output-json", jsonFile,
                    "--output-markdown", mdFile
                ],
                { OLLAMA_HOST: mock.url }
            );
            assert.equal(result.status, 0, result.stderr);
            assert.equal(state.generateCalls, 3, "each job gets one call");
            const data = JSON.parse(result.stdout);
            assert.equal(data.success, true);
            assert.equal(data.results.length, 2);
            assert.equal(data.failures.length, 1);
            assert.equal(data.failures[0].label, "Bad Role");
            assert.equal(data.failures[0].error.code, "AI_INVALID_RESPONSE");
            assert.deepEqual(data.results.map((r) => r.analysis.matchScore), [92, 75]);
            assert.deepEqual(data.results.map((r) => r.label), ["Good Role", "Manual Role"]);
            const saved = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
            assert.deepEqual(saved, data);
            const report = fs.readFileSync(mdFile, "utf8");
            assert.match(report, /# Resume Comparison Report/);
            assert.match(report, /## Executive overview/);
            assert.match(report, /## Ranking summary/);
            assert.match(report, /\| 1 \| Good Role \| 92\/100 \|/);
            assert.match(report, /\| 2 \| Manual Role \| 75\/100 \|/);
            assert.match(report, /## Failed analyses/);
            assert.match(report, /Bad Role/);
            assert.match(report, /Relative strengths and weaknesses/);
            assert.match(report, /not an official ATS score/);
        } finally {
            await mock.close();
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("reports failure when every job fails", async () => {
        const { handler } = makeHandler();
        const mock = await helpers.startMockOllama(handler);
        try {
            const result = await runCompare(
                ["--resume", SAMPLE_RESUME, "--job-text", "Bad One::JOB-BAD This job description is long enough."],
                { OLLAMA_HOST: mock.url }
            );
            assert.equal(result.status, 4);
            const data = JSON.parse(result.stdout);
            assert.equal(data.success, false);
            assert.equal(data.results.length, 0);
            assert.equal(data.failures.length, 1);
            assert.match(result.stderr, /No job analysis succeeded/);
        } finally {
            await mock.close();
        }
    });

    test("accepts a PDF resume input and extracts its text locally", async () => {
        const { state, handler } = makeHandler();
        const mock = await helpers.startMockOllama(handler);
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-compare-pdf-"));
        try {
            const pdf = path.join(dir, "resume.pdf");
            const job = path.join(dir, "job.txt");
            fs.writeFileSync(pdf, helpers.makePdf(["RESUME-PDF-MAYA", "Backend developer with Node.js and PostgreSQL experience."]));
            fs.writeFileSync(job, "Backend Developer\nJOB-ALPHA\nBuild REST APIs with Node.js.");
            const result = await runCompare(["--resume", pdf, "--job", job], { OLLAMA_HOST: mock.url });
            assert.equal(result.status, 0, result.stderr);
            assert.equal(state.prompts.length, 1);
            assert.match(state.prompts[0], /RESUME-PDF-MAYA/);
            assert.match(state.prompts[0], /JOB-ALPHA/);
        } finally {
            await mock.close();
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("requires at least one job description", async () => {
        const result = await runCompare(["--resume", SAMPLE_RESUME], { OLLAMA_HOST: "http://127.0.0.1:1" });
        assert.equal(result.status, 2);
        assert.match(result.stderr, /Error \[ARG_ERROR\]/);
    });

    test("derives labels from real job text or file names without inventing titles", () => {
        assert.equal(compare.makeLabel("  Backend Developer  \nBody text", "fallback"), "Backend Developer");
        const longLine = "This is a very long first line that is clearly a sentence and not a short job title at all, so it should not become a title.";
        assert.equal(compare.makeLabel(longLine, "fallback-name"), "fallback-name");
    });
});
