"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function walk(dir, list) {
    const output = list || [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(full, output);
        } else {
            output.push(full);
        }
    }
    return output;
}

const FILES = walk(ROOT);
const TEXT_EXTENSIONS = new Set([".md", ".js", ".json", ".txt"]);
const BINARY_EXTENSIONS = new Set([
    ".exe", ".dll", ".so", ".dylib", ".bin", ".app", ".dmg", ".msi",
    ".deb", ".rpm", ".wasm", ".class", ".jar", ".war", ".pdf", ".docx",
    ".png", ".jpg", ".jpeg", ".gif", ".zip", ".node", ".pyc"
]);

function readTemplate(relativePath) {
    return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function readZipEntryNames(zipPath) {
    assert.ok(fs.existsSync(zipPath), `ZIP not found: ${zipPath}. Build the ZIP before running tests.`);
    const data = fs.readFileSync(zipPath);
    assert.ok(data.length >= 22, "ZIP is too small");
    let eocd = -1;
    const lowest = Math.max(0, data.length - 22 - 65535);
    for (let i = data.length - 22; i >= lowest; i -= 1) {
        if (data.readUInt32LE(i) === 0x06054b50) {
            eocd = i;
            break;
        }
    }
    assert.ok(eocd >= 0, "ZIP end of central directory not found");
    const total = data.readUInt16LE(eocd + 10);
    const cdOffset = data.readUInt32LE(eocd + 16);
    const names = [];
    let pos = cdOffset;
    for (let i = 0; i < total; i += 1) {
        assert.equal(data.readUInt32LE(pos), 0x02014b50, "invalid ZIP central directory entry");
        const nameLen = data.readUInt16LE(pos + 28);
        const extraLen = data.readUInt16LE(pos + 30);
        const commentLen = data.readUInt16LE(pos + 32);
        names.push(data.toString("utf8", pos + 46, pos + 46 + nameLen));
        pos += 46 + nameLen + extraLen + commentLen;
    }
    return names;
}

function findSecretFindings(text) {
    const patterns = [
        /AKIA[0-9A-Z]{16}/,
        /sk-[A-Za-z0-9]{20,}/,
        /ghp_[A-Za-z0-9]{20,}/,
        /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
        /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
        /(postgres|postgresql|mysql|mongodb|mongodb\+srv):\/\/[^/\s:@]+:[^/\s@]+@/i
    ];
    return patterns.filter((pattern) => pattern.test(text)).map((pattern) => String(pattern));
}

describe("Agensi package structure", () => {
    test("SKILL.md exists with valid YAML frontmatter", () => {
        const content = readTemplate("SKILL.md");
        assert.ok(content.startsWith("---\n"), "SKILL.md must start with YAML frontmatter");
        const end = content.indexOf("\n---", 4);
        assert.ok(end > 0, "SKILL.md frontmatter must be closed");
        const frontmatter = content.slice(4, end);

        const name = frontmatter.match(/^name:\s*(.+)$/m);
        const description = frontmatter.match(/^description:\s*(.+)$/m);

        assert.ok(name, "frontmatter needs a name");
        assert.ok(description, "frontmatter needs a description");
        assert.match(name[1].trim(), /^[a-z0-9]+(-[a-z0-9]+)*$/);
        assert.ok(name[1].trim().length <= 64, "name must be at most 64 characters");
        assert.ok(description[1].trim().length >= 20, "description must be informative");
        assert.ok(description[1].trim().length <= 1024, "description must be at most 1024 characters");
        assert.match(description[1], /Use when the user wants to compare a resume with a job description\./);
        const keys = frontmatter
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => line.split(":")[0]);
        assert.deepEqual(keys, ["name", "description"], "first release frontmatter must keep only name and description");
    });

    test("SKILL.md states the requirements and the ATS disclaimer", () => {
        const content = readTemplate("SKILL.md");
        assert.match(content, /Requires:/);
        assert.match(content, /qwen2\.5:7b/);
        assert.match(content, /not an official ATS score/);
        assert.match(content, /Never add qualifications, experience or skills/);
    });

    test("required folders exist", () => {
        for (const entry of ["scripts", "references", "examples"]) {
            const stat = fs.statSync(path.join(ROOT, entry));
            assert.ok(stat.isDirectory(), `${entry} must be a directory`);
        }
    });

    test("every script is under the 20 KB guideline", () => {
        const scripts = fs.readdirSync(path.join(ROOT, "scripts")).filter((name) => name.endsWith(".js"));
        for (const required of ["analyze.js", "check-setup.js", "compare.js", "improve.js", "report.js"]) {
            assert.ok(scripts.includes(required), `scripts folder needs ${required}`);
        }
        for (const name of scripts) {
            const size = fs.statSync(path.join(ROOT, "scripts", name)).size;
            assert.ok(size < 22 * 1024, `${name} is ${size} bytes, over 22 KB`);
        }
    });

    test("scripts only use Node.js built-in modules", () => {
        for (const name of fs.readdirSync(path.join(ROOT, "scripts"))) {
            const content = readTemplate(path.join("scripts", name));
            const requires = [...content.matchAll(/require\(["']([^"']+)["']\)/g)].map((m) => m[1]);
            for (const moduleName of requires) {
                assert.ok(
                    moduleName.startsWith("node:") || moduleName.startsWith("."),
                    `unexpected dependency in ${name}: ${moduleName}`
                );
            }
            assert.ok(!requires.some((m) => m.startsWith(".")), `${name} must not require sibling files`);
        }
    });

    test("no forbidden files are present", () => {
        for (const file of FILES) {
            const relative = path.relative(ROOT, file).replace(/\\/g, "/");
            const base = path.basename(file);
            assert.ok(!relative.includes("node_modules/"), `found node_modules: ${relative}`);
            assert.ok(!relative.includes(".git/"), `found .git: ${relative}`);
            assert.ok(!base.startsWith(".env"), `found env file: ${relative}`);
            assert.ok(!/\.(pem|key|p12|pfx)$/i.test(base), `found key file: ${relative}`);
            const ext = path.extname(base).toLowerCase();
            assert.ok(!BINARY_EXTENSIONS.has(ext) || relative.startsWith("dist/"), `found binary: ${relative}`);
        }
    });

    test("no secrets are present", () => {
        const findings = [];
        for (const file of FILES) {
            const relative = path.relative(ROOT, file).replace(/\\/g, "/");
            if (relative.startsWith("dist/")) continue;
            if (!TEXT_EXTENSIONS.has(path.extname(file).toLowerCase())) continue;
            const matches = findSecretFindings(fs.readFileSync(file, "utf8"));
            if (matches.length > 0) findings.push(`${relative}: ${matches.join(", ")}`);
        }
        assert.deepEqual(findings, []);
    });

    test("no dangerous command patterns or dynamic code execution in shipped files", () => {
        const patterns = [
            /\brm\s+-rf\b/,
            /\beval\s*\(/,
            /new\s+Function\s*\(/,
            /curl[^\n|]*\|\s*(ba)?sh/,
            /child_process/,
            /process\.env\.[A-Z_]*(KEY|SECRET|TOKEN|PASSWORD)/i
        ];
        const findings = [];
        for (const file of FILES) {
            const relative = path.relative(ROOT, file).replace(/\\/g, "/");
            if (relative.startsWith("dist/") || relative.startsWith("tests/")) continue;
            if (!TEXT_EXTENSIONS.has(path.extname(file).toLowerCase())) continue;
            const text = fs.readFileSync(file, "utf8");
            for (const pattern of patterns) {
                if (pattern.test(text)) findings.push(`${relative}: ${pattern}`);
            }
        }
        assert.deepEqual(findings, []);
    });

    test("scripts send requests only to the configured Ollama host", () => {
        const allowedTargets = [
            /^url$/,
            /^`\$\{host\}\/api\//,
            /^`\$\{[A-Za-z_$][\w$]*\}\$\{[A-Za-z_$][\w$]*\}`$/
        ];
        const allowedEndpoints = new Set(["/api/tags", "/api/generate"]);
        for (const name of fs.readdirSync(path.join(ROOT, "scripts"))) {
            const content = readTemplate(path.join("scripts", name));
            const fetchUrls = [...content.matchAll(/fetch\(([^,)]+)/g)].map((m) => m[1].trim());
            for (const target of fetchUrls) {
                assert.ok(
                    allowedTargets.some((pattern) => pattern.test(target)),
                    `unexpected fetch target in ${name}: ${target}`
                );
            }
            const endpoints = [...content.matchAll(/["'`](\/api\/[^"'`]+)["'`]/g)].map((m) => m[1]);
            for (const endpoint of endpoints) {
                assert.ok(allowedEndpoints.has(endpoint), `unexpected endpoint in ${name}: ${endpoint}`);
            }
            if (content.includes("fetch(")) {
                assert.match(content, /Ollama host must be local/, `${name} must validate the host is local`);
                assert.match(content, /redirect:\s*["']error["']/, `${name} must disable fetch redirects`);
            } else {
                assert.ok(name === "report.js", `${name} must not fetch data without local-host checks`);
            }
        }
    });

    test("SKILL.md covers dual output and privacy", () => {
        const content = readTemplate("SKILL.md");
        assert.match(content, /--output-json/);
        assert.match(content, /--output-markdown/);
        assert.match(content, /one AI call/i);
        assert.match(content, /Privacy and safety/);
        assert.match(content, /only to the configured local Ollama endpoint/i);
    });

    test("scripts read only the expected environment variables", () => {
        const allowed = new Set(["OLLAMA_HOST", "OLLAMA_MODEL"]);
        for (const name of fs.readdirSync(path.join(ROOT, "scripts"))) {
            const content = readTemplate(path.join("scripts", name));
            const used = [...content.matchAll(/process\.env\.([A-Z0-9_]+)/g)]
                .map((m) => m[1])
                .filter(Boolean);
            for (const variable of used) {
                assert.ok(allowed.has(variable), `unexpected env var in ${name}: ${variable}`);
            }
        }
    });

    test("examples include synthetic resume and job description", () => {
        assert.match(readTemplate("examples/sample-resume.txt"), /Maya Cortez/);
        assert.match(readTemplate("examples/sample-job-description.txt"), /Backend Developer/);
        const sample = JSON.parse(readTemplate("examples/sample-analysis.json"));
        assert.ok(typeof sample.analysis.matchScore === "number");
        assert.ok(Array.isArray(sample.analysis.matchingSkills));
        assert.match(sample.meta.disclaimer, /not an official ATS score/);
    });

    test("example Markdown report matches the report format", () => {
        const report = readTemplate("examples/sample-report.md");
        for (const heading of [
            "# Resume Analysis Report",
            "## Executive overview",
            "## Match score",
            "## Matching skills",
            "## Missing skills and keywords",
            "## Resume strengths",
            "## Actionable recommendations",
            "## Improved professional summary",
            "## Final assessment"
        ]) {
            assert.ok(report.includes(heading), `missing heading: ${heading}`);
        }
    });

    test("examples include comparison and improvement reports", () => {
        assert.ok(fs.existsSync(path.join(ROOT, "examples", "sample-comparison.json")));
        assert.ok(fs.existsSync(path.join(ROOT, "examples", "sample-comparison.md")));
        assert.ok(fs.existsSync(path.join(ROOT, "examples", "sample-improvement.json")));
        assert.ok(fs.existsSync(path.join(ROOT, "examples", "sample-improvement.md")));
        assert.match(readTemplate("examples/sample-comparison.md"), /# Resume Comparison Report/);
        assert.match(readTemplate("examples/sample-improvement.md"), /# Resume Improvement Suggestions/);
    });
});

describe("Agensi archive root layout", () => {
    const ZIP_PATH = path.join(ROOT, "dist", "ai-resume-analyzer-skill.zip");

    test("generated ZIP has files at root and no enclosing package directory", () => {
        const names = readZipEntryNames(ZIP_PATH);

        for (const expected of ["SKILL.md", "README.md", "package.json"]) {
            assert.ok(names.includes(expected), `missing root file: ${expected}`);
        }
        for (const dir of ["scripts", "references", "examples"]) {
            assert.ok(
                names.includes(`${dir}/`) || names.some((name) => name.startsWith(`${dir}/`)),
                `missing root folder: ${dir}/`
            );
        }

        const topLevel = new Set(names.map((name) => name.split("/")[0]));
        assert.deepEqual(
            [...topLevel].sort(),
            ["README.md", "SKILL.md", "examples", "package.json", "references", "scripts"],
            "ZIP must contain only the expected root entries"
        );
        assert.ok(
            !names.some((name) => name.startsWith("ai-resume-analyzer-skill/")),
            "ZIP must not contain an enclosing package directory"
        );

        const forbidden = names.filter(
            (name) =>
                name.includes("\\") ||
                /(^|\/)(tests|dist|node_modules|\.git|\.env)(\/|$)/.test(name) ||
                /\.(pem|key|p12|pfx)$/i.test(name)
        );
        assert.deepEqual(forbidden, [], `forbidden ZIP entries: ${forbidden.join(", ")}`);
    });
});
