"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");

const setup = require("../scripts/check-setup.js");

const ROOT = path.resolve(__dirname, "..");

function startMock(handler) {
    const server = http.createServer(handler);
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

function tagsHandler(names) {
    return (req, res) => {
        if (req.url === "/api/tags") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ models: names.map((name) => ({ name })) }));
            return;
        }
        res.writeHead(404);
        res.end();
    };
}

describe("check-setup.js", () => {
    test("passes when Ollama and the model are available", async () => {
        const mock = await startMock(tagsHandler(["qwen2.5:7b"]));
        try {
            const result = await setup.checkSetUp({ host: mock.url });
            assert.equal(result.ok, true);
            const modelCheck = result.checks.find((item) => item.name.startsWith("Model"));
            assert.equal(modelCheck.ok, true);
            const text = setup.formatChecks(result);
            assert.match(text, /OK   Model qwen2\.5:7b: Model qwen2\.5:7b is installed\./);
        } finally {
            await mock.close();
        }
    });

    test("fails when the model is missing and shows the pull command", async () => {
        const mock = await startMock(tagsHandler(["llama3:latest"]));
        try {
            const result = await setup.checkSetUp({ host: mock.url });
            assert.equal(result.ok, false);
            const modelCheck = result.checks.find((item) => item.name.startsWith("Model"));
            assert.equal(modelCheck.ok, false);
            assert.match(modelCheck.fix, /ollama pull qwen2\.5:7b/);
            assert.match(setup.formatChecks(result), /FIX: Run: ollama pull qwen2\.5:7b/);
        } finally {
            await mock.close();
        }
    });

    test("fails when Ollama is not reachable", async () => {
        const mock = await startMock(tagsHandler([]));
        const deadUrl = mock.url;
        await mock.close();

        const result = await setup.checkSetUp({ host: deadUrl });
        assert.equal(result.ok, false);
        const ollamaCheck = result.checks.find((item) => item.name === "Ollama server");
        assert.equal(ollamaCheck.ok, false);
        assert.match(ollamaCheck.fix, /ollama\.com\/download/);
    });

    test("rejects a non-local host without making a request", async () => {
        const result = await setup.checkSetUp({ host: "http://example.com:11434" });
        assert.equal(result.ok, false);
        const hostCheck = result.checks.find((item) => item.name === "Local host");
        assert.equal(hostCheck.ok, false);
        assert.match(hostCheck.detail, /must be local/);
    });

    test("normalizes a host without a scheme", () => {
        assert.equal(setup.normalizeHost("localhost:11434"), "http://localhost:11434");
    });

    test("reports that no npm dependencies are needed and PDF/DOCX extraction is built in", async () => {
        const mock = await startMock(tagsHandler(["qwen2.5:7b"]));
        try {
            const result = await setup.checkSetUp({ host: mock.url });
            const depCheck = result.checks.find((item) => item.name === "npm dependencies");
            assert.equal(depCheck.ok, true);
            const extractCheck = result.checks.find((item) => item.name === "Document extraction");
            assert.equal(extractCheck.ok, true);
            assert.match(extractCheck.detail, /PDF and DOCX/);
        } finally {
            await mock.close();
        }
    });

    function runCli(args) {
        return new Promise((resolve) => {
            const child = spawn(
                process.execPath,
                [path.join(ROOT, "scripts", "check-setup.js"), ...args],
                { env: { ...process.env, OLLAMA_HOST: "", OLLAMA_MODEL: "" } }
            );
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

    test("CLI exits 0 on success and 1 on failure", async () => {
        const mock = await startMock(tagsHandler(["qwen2.5:7b"]));
        try {
            const okRun = await runCli(["--host", mock.url]);
            assert.equal(okRun.status, 0, okRun.stdout + okRun.stderr);
            assert.match(okRun.stdout, /Setup is complete/);
        } finally {
            await mock.close();
        }

        const failRun = await runCli(["--host", "http://127.0.0.1:1"]);
        assert.equal(failRun.status, 1);
        assert.match(failRun.stdout, /Setup is not complete/);
    });
});
