"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const report = require("../scripts/report.js");
const analyze = require("../scripts/analyze.js");

const ROOT = path.resolve(__dirname, "..");

const SAMPLE = {
    success: true,
    analysis: {
        matchScore: 82,
        matchingSkills: ["Node.js", "PostgreSQL"],
        missingSkills: ["Docker"],
        recommendations: ["Add measurable results."],
        improvedSummary: "Backend developer focused on Node.js."
    },
    meta: {
        model: "qwen2.5:7b",
        ollamaHost: "http://localhost:11434",
        generatedAt: "2026-01-01T00:00:00.000Z",
        disclaimer: "The match score is an AI-generated estimate, not an official ATS score."
    }
};

function runReport(args) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [path.join(ROOT, "scripts", "report.js"), ...args]);
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => { stdout += chunk; });
        child.stderr.on("data", (chunk) => { stderr += chunk; });
        child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
}

describe("report.js HTML report", () => {
    test("renders all required sections and matches the analysis object", () => {
        const html = report.renderHtmlReport(SAMPLE);
        for (const expected of [
            "Executive overview",
            "Match score",
            "Matching skills",
            "Missing skills and keywords",
            "Resume strengths",
            "Actionable recommendations",
            "Improved professional summary",
            "Final assessment"
        ]) {
            assert.ok(html.includes(`<h2>${expected}</h2>`), `missing section: ${expected}`);
        }
        assert.match(html, /82/);
        assert.match(html, /Node\.js/);
        assert.match(html, /PostgreSQL/);
        assert.match(html, /Docker/);
        assert.match(html, /Add measurable results\./);
        assert.match(html, /Backend developer focused on Node\.js\./);
        assert.match(html, /not an official ATS score/);
        assert.match(html, /width:82%/);
        assert.match(html, /<!doctype html>/i);
        assert.match(html, /<style>/);
        assert.ok(!/https?:\/\//.test(html.replace(/http:\/\/localhost:11434/g, "")), "HTML must not load external URLs");
    });

    test("escapes unsafe HTML from model and resume-derived fields", () => {
        const hostile = {
            analysis: {
                matchScore: 50,
                matchingSkills: ["<script>alert('skill')</script>", "Node.js"],
                missingSkills: ['"><img src=x onerror=alert(1)>'],
                recommendations: ["Use <b>bold</b> & clear wording."],
                improvedSummary: "<script>alert('summary')</script> Backend developer."
            },
            meta: { model: "<img src=x onerror=alert(2)>", generatedAt: "2026-01-01T00:00:00.000Z" }
        };
        const html = report.renderHtmlReport(hostile);
        assert.ok(!html.includes("<script>alert"));
        assert.ok(!html.includes("<img src=x"));
        assert.ok(!html.includes("onerror=alert(1)>"));
        assert.match(html, /&lt;script&gt;alert\(&#39;skill&#39;\)&lt;\/script&gt;/);
        assert.match(html, /&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;/);
        assert.match(html, /&lt;b&gt;bold&lt;\/b&gt; &amp; clear wording\./);
        assert.match(html, /&lt;img src=x onerror=alert\(2\)&gt;/);
    });

    test("handles empty lists and empty summary", () => {
        const empty = {
            analysis: {
                matchScore: 0,
                matchingSkills: [],
                missingSkills: [],
                recommendations: [],
                improvedSummary: ""
            },
            meta: { model: "qwen2.5:7b", generatedAt: "2026-01-01T00:00:00.000Z" }
        };
        const html = report.renderHtmlReport(empty);
        assert.match(html, /None reported\./);
        assert.match(html, /No recommendations were reported\./);
        assert.match(html, /No summary was returned\./);
        assert.match(html, /Low match/);
    });

    test("Markdown and HTML reports stay consistent with the same JSON object", () => {
        const markdown = analyze.renderReport(SAMPLE);
        const html = report.renderHtmlReport(SAMPLE);
        for (const text of [String(SAMPLE.analysis.matchScore), "Node.js", "PostgreSQL", "Docker", "Add measurable results.", "Backend developer focused on Node.js."]) {
            assert.ok(markdown.includes(text), `Markdown missing: ${text}`);
            assert.ok(html.includes(text), `HTML missing: ${text}`);
        }
        assert.ok(markdown.includes("not an official ATS score"));
        assert.ok(html.includes("not an official ATS score"));
    });

    test("rejects invalid input data", () => {
        assert.throws(() => report.renderHtmlReport(null), (error) => error.code === "DATA_INVALID");
        assert.throws(
            () => report.renderHtmlReport({ analysis: { matchScore: 200 } }),
            (error) => error.code === "DATA_INVALID"
        );
    });

    test("CLI reads JSON and writes HTML without network code", async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-report-"));
        try {
            const input = path.join(dir, "analysis.json");
            const output = path.join(dir, "report.html");
            fs.writeFileSync(input, JSON.stringify(SAMPLE), "utf8");
            const result = await runReport(["--input", input, "--output", output]);
            assert.equal(result.status, 0, result.stderr);
            const html = fs.readFileSync(output, "utf8");
            assert.match(html, /Resume Analysis Report/);
            assert.match(html, /Match score/);
            const source = fs.readFileSync(path.join(ROOT, "scripts", "report.js"), "utf8");
            assert.ok(!/fetch\s*\(/.test(source), "report.js must not make network calls");
            assert.ok(!/node:https?|require\(["']https?["']\)/.test(source), "report.js must not use HTTP modules");
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("CLI rejects invalid JSON with exit code 4", async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-report-"));
        try {
            const input = path.join(dir, "bad.json");
            fs.writeFileSync(input, "{not json", "utf8");
            const result = await runReport(["--input", input]);
            assert.equal(result.status, 4);
            assert.match(result.stderr, /Error \[DATA_INVALID\]/);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
