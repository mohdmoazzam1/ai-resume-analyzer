"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const improve = require("../scripts/improve.js");
const helpers = require("./helpers.js");

const ROOT = path.resolve(__dirname, "..");
const SAMPLE_RESUME = path.join(ROOT, "examples", "sample-resume.txt");
const SAMPLE_JOB = path.join(ROOT, "examples", "sample-job-description.txt");

const GOOD_RESPONSE = {
    suggestions: [
        {
            category: "Professional summary",
            originalText: "Backend developer with 3 years of experience building REST APIs with Node.js and Express.js.",
            improvedText: "Backend developer with 3 years of experience building REST APIs using Node.js and Express.js.",
            explanation: "Uses clearer wording while keeping the same facts.",
            verify: "Confirm the 3 years of experience and the technologies listed."
        },
        {
            category: "Achievement or responsibility bullet",
            originalText: "Worked on APIs using Node.js.",
            improvedText: "Developed and maintained REST APIs using Node.js to support backend application functionality.",
            explanation: "Uses stronger action verbs and describes the responsibility more clearly.",
            verify: "Confirm that you developed and maintained these APIs."
        }
    ],
    questionsForUser: ["Do you have measurable results for the API work?"],
    learningSuggestions: ["Learn Docker if you want to apply to roles that require it."],
    overallNotes: "Focus on action verbs and keep all claims factual."
};

function makeHandler(response, state) {
    return (req, res, body) => {
        if (req.url === "/api/tags" && req.method === "GET") {
            helpers.sendJson(res, 200, { models: [{ name: "qwen2.5:7b" }] });
            return;
        }
        if (req.url === "/api/generate" && req.method === "POST") {
            state.calls += 1;
            const request = JSON.parse(body || "{}");
            state.prompts.push(request.prompt);
            helpers.sendJson(res, 200, { response: typeof response === "string" ? response : JSON.stringify(response) });
            return;
        }
        helpers.sendJson(res, 404, { error: "not found" });
    };
}

function runImprove(args, env) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [path.join(ROOT, "scripts", "improve.js"), ...args], {
            env: { ...process.env, OLLAMA_HOST: env.OLLAMA_HOST, OLLAMA_MODEL: "" }
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => { stdout += chunk; });
        child.stderr.on("data", (chunk) => { stderr += chunk; });
        child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
}

describe("improve.js resume improvement assistant", () => {
    test("prompt requires supported facts and all improvement categories", () => {
        const prompt = improve.buildImprovePrompt("Maya Cortez resume text", "Job asks for Docker");
        for (const expected of [
            "Use ONLY skills, experience, facts, projects, qualifications, and achievements that are stated in the resume.",
            "Never invent:",
            "Work experience or job titles.",
            "Years of experience.",
            "Projects, qualifications, certifications, or education.",
            "Technologies or skills not shown in the resume.",
            "Numerical achievements, percentages, metrics, or business impact.",
            "If information is missing, ask the user in questionsForUser instead of guessing.",
            "For skills the resume does not show, add learning or practice suggestions in learningSuggestions. Do not add those skills to improvedText as if the candidate has them.",
            "Professional summary",
            "Work experience",
            "Project description",
            "Achievement or responsibility bullet",
            "Skills and keywords",
            "Clarity and wording",
            "originalText must quote the existing resume text.",
            "improvedText must keep the same facts and responsibilities. Do not add new claims.",
            "verify must be specific and must tell the user what to confirm.",
            "JOB DESCRIPTION (context only, not candidate experience):"
        ]) {
            assert.ok(prompt.includes(expected), `prompt is missing: ${expected}`);
        }
        assert.match(prompt, /Maya Cortez resume text/);
        assert.match(prompt, /Job asks for Docker/);
    });

    test("returns editable suggestions with original, improved, explanation, and verify fields from one call", async () => {
        const state = { calls: 0, prompts: [] };
        const mock = await helpers.startMockOllama(makeHandler(GOOD_RESPONSE, state));
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-improve-"));
        try {
            const before = fs.readFileSync(SAMPLE_RESUME, "utf8");
            const jsonFile = path.join(dir, "improvement.json");
            const mdFile = path.join(dir, "improvement.md");
            const result = await runImprove(
                ["--resume", SAMPLE_RESUME, "--job", SAMPLE_JOB, "--output-json", jsonFile, "--output-markdown", mdFile],
                { OLLAMA_HOST: mock.url }
            );
            assert.equal(result.status, 0, result.stderr);
            assert.equal(state.calls, 1, "one AI call");
            const data = JSON.parse(result.stdout);
            assert.equal(data.success, true);
            assert.equal(data.suggestions.length, 2);
            for (const suggestion of data.suggestions) {
                assert.ok(suggestion.category);
                assert.ok(suggestion.originalText);
                assert.ok(suggestion.improvedText);
                assert.ok(suggestion.explanation);
                assert.ok(suggestion.verify);
            }
            assert.deepEqual(data.questionsForUser, GOOD_RESPONSE.questionsForUser);
            assert.deepEqual(data.learningSuggestions, GOOD_RESPONSE.learningSuggestions);
            assert.equal(data.overallNotes, GOOD_RESPONSE.overallNotes);
            assert.match(data.meta.disclaimer, /Verify every fact/);
            assert.equal(fs.readFileSync(SAMPLE_RESUME, "utf8"), before, "resume file must not be overwritten");
            const saved = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
            assert.deepEqual(saved, data);
            const report = fs.readFileSync(mdFile, "utf8");
            assert.match(report, /# Resume Improvement Suggestions/);
            assert.match(report, /## Overview/);
            assert.match(report, /## Suggestions/);
            assert.match(report, /\*\*Original text\*\*/);
            assert.match(report, /\*\*Improved suggestion\*\*/);
            assert.match(report, /\*\*Why this helps\*\*/);
            assert.match(report, /\*\*Verify before use\*\*/);
            assert.match(report, /## Questions for you/);
            assert.match(report, /## Learning and skill-building ideas/);
            assert.match(report, /not claims to add to the resume/);
            assert.match(report, /Developed and maintained REST APIs/);
            assert.match(report, /Learn Docker/);
            assert.match(report, /Model: qwen2\.5:7b/);
            assert.ok(state.prompts[0].includes("JOB DESCRIPTION (context only, not candidate experience)"));
        } finally {
            await mock.close();
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("removes suggestions that invent numbers or achievements not in the resume", async () => {
        const response = {
            suggestions: [
                GOOD_RESPONSE.suggestions[1],
                {
                    category: "Work experience",
                    originalText: "Built REST endpoints for an inventory service with Express.js and PostgreSQL.",
                    improvedText: "Built REST endpoints and improved response time by 40% with Express.js and PostgreSQL.",
                    explanation: "Adds a strong metric.",
                    verify: "Confirm the metric."
                }
            ],
            questionsForUser: [],
            learningSuggestions: [],
            overallNotes: "Test."
        };
        const state = { calls: 0, prompts: [] };
        const mock = await helpers.startMockOllama(makeHandler(response, state));
        try {
            const result = await runImprove(["--resume", SAMPLE_RESUME], { OLLAMA_HOST: mock.url });
            assert.equal(result.status, 0, result.stderr);
            const data = JSON.parse(result.stdout);
            assert.equal(data.suggestions.length, 1);
            assert.equal(data.removedSuggestions, 1);
            assert.ok(!JSON.stringify(data).includes("40%"), "invented metric must not remain in output");
            assert.ok(data.questionsForUser.some((q) => /removed because they added a number/i.test(q)));
            const first = data.suggestions[0];
            assert.equal(first.originalText, "Worked on APIs using Node.js.");
            assert.equal(first.improvedText, "Developed and maintained REST APIs using Node.js to support backend application functionality.");
        } finally {
            await mock.close();
        }
    });

    test("adds a default verification instruction when the model omits verify", () => {
        const result = improve.validateImprovement(
            {
                suggestions: [{
                    category: "Clarity and wording",
                    originalText: "Worked on APIs using Node.js.",
                    improvedText: "Developed REST APIs using Node.js.",
                    explanation: "Uses a stronger verb."
                }]
            },
            "Maya Cortez. Worked on APIs using Node.js."
        );
        assert.equal(result.suggestions.length, 1);
        assert.match(result.suggestions[0].verify, /Verify this suggestion against your resume/);
        assert.deepEqual(result.questionsForUser, []);
        assert.equal(result.overallNotes, "");
    });

    test("accepts a DOCX resume input and extracts its text locally", async () => {
        const state = { calls: 0, prompts: [] };
        const mock = await helpers.startMockOllama(makeHandler(GOOD_RESPONSE, state));
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-improve-docx-"));
        try {
            const docx = path.join(dir, "resume.docx");
            fs.writeFileSync(docx, helpers.makeDocx([
                "MAYA-DOCX-MARKER",
                "Backend Developer with Node.js, Express.js, and PostgreSQL experience."
            ]));
            const result = await runImprove(["--resume", docx], { OLLAMA_HOST: mock.url });
            assert.equal(result.status, 0, result.stderr);
            assert.equal(state.calls, 1);
            assert.match(state.prompts[0], /MAYA-DOCX-MARKER/);
            assert.match(state.prompts[0], /PostgreSQL/);
        } finally {
            await mock.close();
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("reports malformed AI JSON with exit code 4", async () => {
        const state = { calls: 0, prompts: [] };
        const mock = await helpers.startMockOllama(makeHandler("not-json", state));
        try {
            const result = await runImprove(["--resume", SAMPLE_RESUME], { OLLAMA_HOST: mock.url });
            assert.equal(result.status, 4);
            assert.match(result.stderr, /Error \[AI_INVALID_RESPONSE\]/);
        } finally {
            await mock.close();
        }
    });

    test("requires a resume", async () => {
        const result = await runImprove([], { OLLAMA_HOST: "http://127.0.0.1:1" });
        assert.equal(result.status, 2);
        assert.match(result.stderr, /Error \[ARG_ERROR\]/);
    });
});
