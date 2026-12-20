"use strict";

const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const analyze = require("../scripts/analyze.js");
const helpers = require("./helpers.js");

const ROOT = path.resolve(__dirname, "..");
const SAMPLE_RESUME = path.join(ROOT, "examples", "sample-resume.txt");
const SAMPLE_JOB = path.join(ROOT, "examples", "sample-job-description.txt");

function startMockOllama(handler) {
    const server = http.createServer((req, res) => {
        let body = "";
        req.on("data", (chunk) => {
            body += chunk;
        });
        req.on("end", () => {
            handler(req, res, body);
        });
    });
    return new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address();
            resolve({
                url: `http://127.0.0.1:${port}`,
                close: () => new Promise((done) => server.close(done))
            });
        });
    });
}

function sendJson(res, status, value) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(value));
}

const VALID_MODEL_OUTPUT = {
    matchScore: 82,
    matchingSkills: ["Node.js", "PostgreSQL"],
    missingSkills: ["Docker"],
    recommendations: ["Add measurable results."],
    improvedSummary: "Backend developer focused on Node.js."
};

function happyHandler(req, res, body) {
    if (req.url === "/api/tags" && req.method === "GET") {
        sendJson(res, 200, { models: [{ name: "qwen2.5:7b" }, { name: "llama3:latest" }] });
        return;
    }
    if (req.url === "/api/generate" && req.method === "POST") {
        const request = JSON.parse(body || "{}");
        if (request.stream !== false || request.format !== "json") {
            sendJson(res, 400, { error: "unexpected request body" });
            return;
        }
        sendJson(res, 200, { response: JSON.stringify(VALID_MODEL_OUTPUT) });
        return;
    }
    sendJson(res, 404, { error: "not found" });
}

describe("analyze.js input validation", () => {
    test("rejects empty resume", () => {
        assert.throws(
            () => analyze.validateInputs("", "A job description that is long enough."),
            (error) => error.code === "INPUT_EMPTY"
        );
    });

    test("rejects short resume", () => {
        assert.throws(
            () => analyze.validateInputs("Too short", "A job description that is long enough."),
            (error) => error.code === "INPUT_TOO_SHORT"
        );
    });

    test("rejects short job description", () => {
        assert.throws(
            () =>
                analyze.validateInputs(
                    "A resume that is long enough to pass validation.",
                    "Too short"
                ),
            (error) => error.code === "INPUT_TOO_SHORT"
        );
    });

    test("trims and accepts valid input", () => {
        const result = analyze.validateInputs(
            "  A resume that is long enough to pass validation.  ",
            "  A job description that is long enough.  "
        );
        assert.equal(result.resume, "A resume that is long enough to pass validation.");
        assert.equal(result.job, "A job description that is long enough.");
    });
});

describe("analyze.js file input", () => {
    test("reads a text file", () => {
        const content = analyze.readTextFile(SAMPLE_RESUME);
        assert.match(content, /Maya Cortez/);
    });

    test("reports missing file", () => {
        assert.throws(
            () => analyze.readTextFile(path.join(ROOT, "examples", "missing.txt")),
            (error) => error.code === "INPUT_NOT_FOUND"
        );
    });

    test("extracts text from a PDF resume file", () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-skill-"));
        try {
            const file = path.join(dir, "resume.pdf");
            fs.writeFileSync(file, helpers.makePdf(["Maya Cortez", "Backend Developer with Node.js and PostgreSQL experience."]));
            const text = analyze.readTextFile(file);
            assert.match(text, /Maya Cortez/);
            assert.match(text, /Node\.js/);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("extracts text from a compressed PDF resume file", () => {
        const text = analyze.extractPdfText(helpers.makeCompressedPdf(["Maya Cortez", "Compressed PDF text with Express.js and Jest."]));
        assert.match(text, /Compressed PDF text/);
        assert.match(text, /Express\.js/);
    });

    test("extracts text from an ASCII85 and FlateDecode PDF resume file", () => {
        const text = analyze.extractPdfText(helpers.makeAscii85Pdf([
            "AARAV SHARMA",
            "Backend Developer",
            "Node.js",
            "PostgreSQL",
            "Jest"
        ]));
        assert.match(text, /AARAV SHARMA/);
        assert.match(text, /Backend Developer/);
        assert.match(text, /Node\.js/);
        assert.match(text, /PostgreSQL/);
        assert.match(text, /Jest/);
    });

    test("reports an empty PDF", () => {
        assert.throws(
            () => analyze.extractPdfText(Buffer.alloc(0)),
            (error) => error.code === "INPUT_INVALID_PDF"
        );
    });

    test("extracts text from a DOCX resume file and decodes XML entities", () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-skill-"));
        try {
            const file = path.join(dir, "resume.docx");
            fs.writeFileSync(file, helpers.makeDocx(["Maya Cortez", "Backend Developer with Node.js & PostgreSQL."]));
            const text = analyze.readTextFile(file);
            assert.match(text, /Maya Cortez/);
            assert.match(text, /Node\.js & PostgreSQL/);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("handles document paths with spaces", () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume skill "));
        try {
            const file = path.join(dir, "my resume.pdf");
            fs.writeFileSync(file, helpers.makePdf(["Maya Cortez", "Backend developer with Node.js and Express.js experience."]));
            assert.match(analyze.readTextFile(file), /Maya Cortez/);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("reports scanned or image-only PDFs with OCR guidance", () => {
        assert.throws(
            () => analyze.extractPdfText(helpers.makeScannedPdf()),
            (error) => error.code === "INPUT_PDF_NO_TEXT" && /scanned/i.test(error.message) && /OCR/.test(error.hint)
        );
    });

    test("reports encrypted PDF and DOCX files", () => {
        assert.throws(
            () => analyze.extractPdfText(helpers.makeEncryptedPdf()),
            (error) => error.code === "INPUT_PDF_ENCRYPTED" && /password/i.test(error.message)
        );
        assert.throws(
            () => analyze.extractDocxText(helpers.makeEncryptedDocx()),
            (error) => error.code === "INPUT_DOCX_ENCRYPTED" && /password|legacy/i.test(error.message)
        );
    });

    test("reports corrupted and empty documents", () => {
        assert.throws(
            () => analyze.extractPdfText(Buffer.from("not a pdf")),
            (error) => error.code === "INPUT_INVALID_PDF"
        );
        assert.throws(
            () => analyze.extractDocxText(helpers.makeCorruptDocx()),
            (error) => error.code === "INPUT_INVALID_DOCX"
        );
        assert.throws(
            () => analyze.extractDocxText(helpers.makeEmptyDocx()),
            (error) => error.code === "INPUT_DOCX_NO_TEXT"
        );
    });

    test("rejects unsupported file types", () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-skill-"));
        try {
            const file = path.join(dir, "resume.rtf");
            fs.writeFileSync(file, "plain text in rtf extension");
            assert.throws(
                () => analyze.readTextFile(file),
                (error) => error.code === "INPUT_UNSUPPORTED" && /Supported resume formats/.test(error.message)
            );
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("reports files that are too large", () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-skill-"));
        try {
            const file = path.join(dir, "big.txt");
            fs.writeFileSync(file, "a".repeat(10 * 1024 * 1024 + 1));
            assert.throws(
                () => analyze.readTextFile(file),
                (error) => error.code === "INPUT_TOO_LARGE"
            );
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("analyze.js prompt", () => {
    test("keeps the original prompt and schema text", () => {
        const prompt = analyze.buildPrompt("RESUME TEXT", "JOB TEXT");
        for (const expected of [
            "You are an AI Resume Analyzer.",
            "Analyze the following resume against the provided job description.",
            "RESUME:\nRESUME TEXT",
            "JOB DESCRIPTION:\nJOB TEXT",
            "Return ONLY valid JSON.",
            '"matchScore": 0',
            '"matchingSkills": []',
            '"missingSkills": []',
            '"recommendations": []',
            '"improvedSummary": ""',
            "matchScore must be an integer from 0 to 100.",
            "- improvedSummary must be a concise professional resume summary that uses only skills, experience, and facts stated in the resume. Do not copy skills, duties, or requirements from the job description into improvedSummary unless the resume states them.",
            "Never invent or fabricate qualifications, experience, or skills that are not present in the resume."
        ]) {
            assert.ok(prompt.includes(expected), `prompt is missing: ${expected}`);
        }
    });
});

describe("analyze.js response validation", () => {
    test("parses plain JSON", () => {
        const parsed = analyze.parseModelResponse(JSON.stringify(VALID_MODEL_OUTPUT));
        assert.equal(parsed.matchScore, 82);
    });

    test("extracts JSON from surrounding text", () => {
        const raw = `Here you go:\n\`\`\`json\n${JSON.stringify(VALID_MODEL_OUTPUT)}\n\`\`\``;
        const parsed = analyze.parseModelResponse(raw);
        assert.equal(parsed.matchScore, 82);
    });

    test("reports invalid JSON", () => {
        assert.throws(
            () => analyze.parseModelResponse("not json at all"),
            (error) => error.code === "AI_INVALID_RESPONSE"
        );
    });

    test("reports empty response", () => {
        assert.throws(
            () => analyze.parseModelResponse("   "),
            (error) => error.code === "AI_INVALID_RESPONSE"
        );
    });

    test("accepts valid analysis and rounds matchScore", () => {
        const result = analyze.validateAnalysis({ ...VALID_MODEL_OUTPUT, matchScore: 81.6 });
        assert.equal(result.matchScore, 82);
        assert.deepEqual(result.matchingSkills, ["Node.js", "PostgreSQL"]);
    });

    test("rejects score outside 0-100", () => {
        assert.throws(
            () => analyze.validateAnalysis({ ...VALID_MODEL_OUTPUT, matchScore: 120 }),
            (error) => error.code === "AI_INVALID_RESPONSE"
        );
    });

    test("rejects non-numeric score", () => {
        assert.throws(
            () => analyze.validateAnalysis({ ...VALID_MODEL_OUTPUT, matchScore: "85" }),
            (error) => error.code === "AI_INVALID_RESPONSE"
        );
    });

    test("rejects non-array skills", () => {
        assert.throws(
            () => analyze.validateAnalysis({ ...VALID_MODEL_OUTPUT, missingSkills: "Docker" }),
            (error) => error.code === "AI_INVALID_RESPONSE"
        );
    });

    test("rejects missing summary", () => {
        const value = { ...VALID_MODEL_OUTPUT };
        delete value.improvedSummary;
        assert.throws(
            () => analyze.validateAnalysis(value),
            (error) => error.code === "AI_INVALID_RESPONSE"
        );
    });
});

describe("analyze.js with a mock Ollama server", () => {
    let mock;

    before(async () => {
        mock = await startMockOllama(happyHandler);
    });

    after(async () => {
        await mock.close();
    });

    test("analyzes a resume and returns JSON with disclaimer", async () => {
        const result = await analyze.analyzeResume({
            resumeContent: analyze.readTextFile(SAMPLE_RESUME),
            jobDescription: analyze.readTextFile(SAMPLE_JOB),
            host: mock.url
        });

        assert.equal(result.success, true);
        assert.equal(result.analysis.matchScore, 82);
        assert.deepEqual(result.analysis.missingSkills, ["Docker"]);
        assert.equal(result.meta.model, "qwen2.5:7b");
        assert.equal(result.meta.ollamaHost, mock.url);
        assert.match(result.meta.disclaimer, /not an official ATS score/);
    });

    test("reports a missing model with a pull hint", async () => {
        await assert.rejects(
            () =>
                analyze.analyzeResume({
                    resumeContent: analyze.readTextFile(SAMPLE_RESUME),
                    jobDescription: analyze.readTextFile(SAMPLE_JOB),
                    host: mock.url,
                    model: "qwen9:99b"
                }),
            (error) =>
                error.code === "MODEL_NOT_FOUND" &&
                /ollama pull qwen9:99b/.test(error.hint)
        );
    });

    test("renders a readable markdown report", () => {
        const report = analyze.renderReport({
            analysis: VALID_MODEL_OUTPUT,
            meta: {
                model: "qwen2.5:7b",
                ollamaHost: mock.url,
                generatedAt: "2026-01-01T00:00:00.000Z"
            }
        });
        assert.match(report, /# Resume Analysis Report/);
        assert.match(report, /## Executive overview/);
        assert.match(report, /## Match score/);
        assert.match(report, /Overall match score:\*\* 82\/100/);
        assert.match(report, /not an official ATS score/);
        assert.match(report, /## Matching skills/);
        assert.match(report, /## Missing skills and keywords/);
        assert.match(report, /## Resume strengths/);
        assert.match(report, /## Actionable recommendations/);
        assert.match(report, /## Improved professional summary/);
        assert.match(report, /## Final assessment/);
        assert.match(report, /[█░]{10}/);
        assert.match(report, /Why it matters/);
        assert.match(report, /Node\.js/);
        assert.match(report, /PostgreSQL/);
        assert.match(report, /Docker/);
    });

    test("renders score bands and empty sections", () => {
        const low = analyze.renderReport({
            analysis: { matchScore: 37, matchingSkills: [], missingSkills: [], recommendations: [], improvedSummary: "" },
            meta: { model: "qwen2.5:7b", generatedAt: "2026-01-01T00:00:00.000Z" }
        });
        assert.match(low, /Low match/);
        assert.match(low, /## Missing skills and keywords\n\n- None reported\./);
        assert.match(low, /No recommendations were reported\./);
        assert.match(low, /_No summary was returned\._/);
        const high = analyze.renderReport({
            analysis: { matchScore: 95, matchingSkills: ["Node.js"], missingSkills: [], recommendations: ["Keep it clear."], improvedSummary: "Backend developer." },
            meta: { model: "qwen2.5:7b", generatedAt: "2026-01-01T00:00:00.000Z" }
        });
        assert.match(high, /Excellent match/);
        assert.match(high, /95\/100/);
    });
});

describe("analyze.js AI error handling", () => {
    test("reports invalid JSON from the model", async () => {
        const mock = await startMockOllama((req, res) => {
            if (req.url === "/api/tags") {
                sendJson(res, 200, { models: [{ name: "qwen2.5:7b" }] });
                return;
            }
            sendJson(res, 200, { response: "not-json" });
        });
        try {
            await assert.rejects(
                () =>
                    analyze.analyzeResume({
                        resumeContent: analyze.readTextFile(SAMPLE_RESUME),
                        jobDescription: analyze.readTextFile(SAMPLE_JOB),
                        host: mock.url
                    }),
                (error) => error.code === "AI_INVALID_RESPONSE"
            );
        } finally {
            await mock.close();
        }
    });

    test("reports an Ollama HTTP error", async () => {
        const mock = await startMockOllama((req, res) => {
            if (req.url === "/api/tags") {
                sendJson(res, 200, { models: [{ name: "qwen2.5:7b" }] });
                return;
            }
            sendJson(res, 500, { error: "out of memory" });
        });
        try {
            await assert.rejects(
                () =>
                    analyze.analyzeResume({
                        resumeContent: analyze.readTextFile(SAMPLE_RESUME),
                        jobDescription: analyze.readTextFile(SAMPLE_JOB),
                        host: mock.url
                    }),
                (error) =>
                    error.code === "OLLAMA_ERROR" && /out of memory/.test(error.message)
            );
        } finally {
            await mock.close();
        }
    });

    test("reports connection failure when Ollama is down", async () => {
        const mock = await startMockOllama(happyHandler);
        const deadUrl = mock.url;
        await mock.close();

        await assert.rejects(
            () =>
                analyze.analyzeResume({
                    resumeContent: analyze.readTextFile(SAMPLE_RESUME),
                    jobDescription: analyze.readTextFile(SAMPLE_JOB),
                    host: deadUrl
                }),
            (error) =>
                error.code === "OLLAMA_UNAVAILABLE" && /ollama\.com\/download/.test(error.hint)
        );
    });
});

describe("analyze.js Ollama host", () => {
    test("accepts local hosts and adds http:// when missing", () => {
        assert.equal(analyze.normalizeHost("localhost:11434"), "http://localhost:11434");
        assert.equal(analyze.normalizeHost("http://127.0.0.1:11434/"), "http://127.0.0.1:11434");
        assert.equal(analyze.normalizeHost("http://[::1]:11434"), "http://[::1]:11434");
    });

    test("rejects non-local hosts to keep resume data local", () => {
        assert.throws(
            () => analyze.normalizeHost("http://example.com:11434"),
            (error) => error.code === "ARG_ERROR"
        );
        assert.throws(
            () => analyze.normalizeHost("http://127.0.0.1@example.com"),
            (error) => error.code === "ARG_ERROR"
        );
    });
});

describe("analyze.js CLI", () => {
    let mock;

    before(async () => {
        mock = await startMockOllama(happyHandler);
    });

    after(async () => {
        await mock.close();
    });

    function runCli(args, env) {
        return new Promise((resolve) => {
            const child = spawn(process.execPath, [path.join(ROOT, "scripts", "analyze.js"), ...args], {
                env: { ...process.env, OLLAMA_HOST: mock.url, OLLAMA_MODEL: "", ...env }
            });
            let stdout = "";
            let stderr = "";
            child.stdout.on("data", (chunk) => {
                stdout += chunk;
            });
            child.stderr.on("data", (chunk) => {
                stderr += chunk;
            });
            child.on("close", (status) => resolve({ status, stdout, stderr }));
        });
    }

    test("prints valid JSON for file inputs", async () => {
        const result = await runCli(["--resume", SAMPLE_RESUME, "--job", SAMPLE_JOB]);
        assert.equal(result.status, 0, result.stderr);
        const parsed = JSON.parse(result.stdout);
        assert.equal(parsed.success, true);
        assert.equal(parsed.analysis.matchScore, 82);
        assert.equal(parsed.meta.model, "qwen2.5:7b");
    });

    test("supports PDF resume file input", async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-skill-"));
        try {
            const file = path.join(dir, "resume.pdf");
            fs.writeFileSync(file, helpers.makePdf(["Maya Cortez", "Backend Developer with Node.js and PostgreSQL experience."]));
            const result = await runCli(["--resume", file, "--job", SAMPLE_JOB]);
            assert.equal(result.status, 0, result.stderr);
            const parsed = JSON.parse(result.stdout);
            assert.equal(parsed.success, true);
            assert.ok(parsed.meta.resumeChars > 20);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("supports text inputs and markdown output", async () => {
        const resume = fs.readFileSync(SAMPLE_RESUME, "utf8");
        const job = fs.readFileSync(SAMPLE_JOB, "utf8");
        const result = await runCli(["--resume-text", resume, "--job-text", job, "--format", "markdown"]);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /# Resume Analysis Report/);
        assert.match(result.stdout, /not an official ATS score/);
    });

    test("writes JSON and Markdown from a single AI call", async () => {
        let generateCalls = 0;
        const countingMock = await startMockOllama((req, res, body) => {
            if (req.url === "/api/generate" && req.method === "POST") generateCalls += 1;
            happyHandler(req, res, body);
        });
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-skill-"));
        try {
            const jsonFile = path.join(dir, "analysis.json");
            const reportFile = path.join(dir, "report.md");
            const result = await runCli(
                [
                    "--resume",
                    SAMPLE_RESUME,
                    "--job",
                    SAMPLE_JOB,
                    "--output-json",
                    jsonFile,
                    "--output-markdown",
                    reportFile
                ],
                { OLLAMA_HOST: countingMock.url }
            );
            assert.equal(result.status, 0, result.stderr);
            assert.equal(generateCalls, 1, "the model must be called only once");
            const stdoutJson = JSON.parse(result.stdout);
            const savedJson = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
            assert.deepEqual(savedJson, stdoutJson);
            const report = fs.readFileSync(reportFile, "utf8");
            assert.match(report, /Overall match score:\*\* 82\/100/);
            assert.ok(report.includes(savedJson.meta.generatedAt));
            assert.match(report, /## Executive overview/);
            assert.match(report, /## Matching skills/);
            assert.match(result.stderr, /Saved json result/);
            assert.match(result.stderr, /Saved markdown result/);
        } finally {
            await countingMock.close();
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("rejects mixing --output with --output-json", async () => {
        const result = await runCli([
            "--resume",
            SAMPLE_RESUME,
            "--job",
            SAMPLE_JOB,
            "--output",
            "result.json",
            "--output-json",
            "analysis.json"
        ]);
        assert.equal(result.status, 2);
        assert.match(result.stderr, /Error \[ARG_ERROR\]/);
    });

    test("writes output to a file", async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-skill-"));
        try {
            const outputFile = path.join(dir, "analysis.json");
            const result = await runCli([
                "--resume",
                SAMPLE_RESUME,
                "--job",
                SAMPLE_JOB,
                "--output",
                outputFile
            ]);
            assert.equal(result.status, 0, result.stderr);
            const parsed = JSON.parse(fs.readFileSync(outputFile, "utf8"));
            assert.equal(parsed.success, true);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("exits with code 2 for a missing file", async () => {
        const result = await runCli(["--resume", "does-not-exist.txt", "--job", SAMPLE_JOB]);
        assert.equal(result.status, 2);
        assert.match(result.stderr, /Error \[INPUT_NOT_FOUND\]/);
    });

    test("exits with code 2 for an unknown option", async () => {
        const result = await runCli(["--bogus"]);
        assert.equal(result.status, 2);
        assert.match(result.stderr, /Error \[ARG_ERROR\]/);
    });

    test("exits with code 3 when the model is missing", async () => {
        const result = await runCli([
            "--resume",
            SAMPLE_RESUME,
            "--job",
            SAMPLE_JOB,
            "--model",
            "qwen9:99b"
        ]);
        assert.equal(result.status, 3);
        assert.match(result.stderr, /Error \[MODEL_NOT_FOUND\]/);
        assert.match(result.stderr, /Hint: Run: ollama pull qwen9:99b/);
    });

    test("exits with code 3 when Ollama is unavailable", async () => {
        const result = await runCli(["--resume", SAMPLE_RESUME, "--job", SAMPLE_JOB], {
            OLLAMA_HOST: "http://127.0.0.1:1"
        });
        assert.equal(result.status, 3);
        assert.match(result.stderr, /Error \[OLLAMA_UNAVAILABLE\]/);
    });

    test("supports --check", async () => {
        const result = await runCli(["--check"]);
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.match(result.stdout, /OK   Model available: qwen2\.5:7b/);
    });

    test("supports --help", async () => {
        const result = await runCli(["--help"]);
        assert.equal(result.status, 0);
        assert.match(result.stdout, /Usage:/);
    });
});
