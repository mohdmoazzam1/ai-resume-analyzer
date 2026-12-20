#!/usr/bin/env node
"use strict";

/*
 * Compare one resume against multiple job descriptions.
 * Each job uses the same single-job prompt, validation and scoring method.
 */

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const DEFAULT_MODEL = "qwen2.5:7b";
const DEFAULT_HOST = "http://localhost:11434";
const MIN_RESUME_CHARS = 20;
const MIN_JOB_CHARS = 20;
const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_CHARS = 500000;
const REQUEST_TIMEOUT_MS = 180000;
const DISCLAIMER = "The match score is an AI-generated estimate, not an official ATS score.";
const SUPPORTED = new Set([".txt", ".md", ".markdown", ".pdf", ".docx"]);

class SkillError extends Error {
    constructor(code, message, hint) { super(message); this.name = "SkillError"; this.code = code; this.hint = hint || ""; }
}
function exitCodeFor(code) {
    if (code === "OLLAMA_ERROR") return 4;
    if (code === "MODEL_NOT_FOUND" || code.startsWith("OLLAMA")) return 3;
    if (code.startsWith("AI_")) return 4;
    return 2;
}
function cleanText(s) {
    return String(s || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\u0000/g, "")
        .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/* ---------- Local PDF and DOCX extraction ---------- */

function decodeXml(s) {
    return s.replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d))
        .replace(/&(amp|lt|gt|quot|apos);/g, (m, n) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[n]));
}
function unzipEntries(buf) {
    if (buf.length < 22 || buf.toString("latin1", 0, 4) !== "PK\x03\x04") throw new Error("not a zip");
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i -= 1) {
        if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("missing zip directory");
    const total = buf.readUInt16LE(eocd + 10);
    let pos = buf.readUInt32LE(eocd + 16);
    const files = new Map();
    for (let i = 0; i < total; i += 1) {
        if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error("bad zip entry");
        const flags = buf.readUInt16LE(pos + 8);
        const method = buf.readUInt16LE(pos + 10);
        const size = buf.readUInt32LE(pos + 20);
        const nameLen = buf.readUInt16LE(pos + 28);
        const extraLen = buf.readUInt16LE(pos + 30);
        const commentLen = buf.readUInt16LE(pos + 32);
        const local = buf.readUInt32LE(pos + 42);
        const name = buf.toString("utf8", pos + 46, pos + 46 + nameLen);
        pos += 46 + nameLen + extraLen + commentLen;
        if (flags & 1) throw new SkillError("INPUT_DOCX_ENCRYPTED", "This DOCX is password-protected or encrypted.", "Remove the password and save a new copy.");
        if (!name.endsWith(".xml")) continue;
        if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error("bad local header");
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(start, start + size);
        if (method === 0) files.set(name, raw);
        else if (method === 8) files.set(name, zlib.inflateRawSync(raw));
    }
    return files;
}
function extractDocxText(buf) {
    if (buf.length >= 4 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) {
        throw new SkillError("INPUT_DOCX_ENCRYPTED", "Password-protected or legacy .doc file.", "Remove the password or save as .docx.");
    }
    let files;
    try { files = unzipEntries(buf); }
    catch (error) {
        if (error instanceof SkillError) throw error;
        throw new SkillError("INPUT_INVALID_DOCX", "Invalid or corrupted DOCX file.", "Open it in Word or LibreOffice and save a new .docx.");
    }
    const xml = files.get("word/document.xml");
    if (!xml) throw new SkillError("INPUT_INVALID_DOCX", "No main document text in this DOCX.", "Save the document as a new .docx file and try again.");
    const marked = xml.toString("utf8").replace(/<w:tab\/>/g, "\t").replace(/<w:br[^>]*\/>/g, "\n")
        .replace(/<\/w:p>/g, "\n").replace(/<\/w:tr>/g, "\n").replace(/<\/w:tc>/g, "\t");
    const text = cleanText(decodeXml(marked.replace(/<[^>]+>/g, "")));
    if (text.length < MIN_RESUME_CHARS) throw new SkillError("INPUT_DOCX_NO_TEXT", "No meaningful text in this DOCX.", "Check that the document has readable text, then try again.");
    return text;
}
function pdfDecode(token) {
    if (token[0] === "<") {
        let hex = token.slice(1, -1).replace(/\s+/g, "");
        if (hex.length % 2) hex += "0";
        const bytes = Buffer.from(hex, "hex");
        if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
            let out = "";
            for (let i = 2; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
            return out;
        }
        return bytes.toString("latin1");
    }
    return token.slice(1, -1).replace(/\\([nrtbf()\\]|[0-7]{1,3}|\r?\n)/g, (m, c) => {
        if (/^[0-7]+$/.test(c)) return String.fromCharCode(parseInt(c, 8));
        if (c === "\n" || c === "\r\n") return "";
        return { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" }[c] || c;
    });
}
function pdfArrayText(arr) {
    let out = "";
    const re = /\((?:\\[\s\S]|[^\\()])*\)|<[0-9A-Fa-f\s]+>|[-+]?\d*\.?\d+/g;
    let m;
    while ((m = re.exec(arr))) {
        if (m[0][0] === "(" || m[0][0] === "<") out += pdfDecode(m[0]);
        else if (parseFloat(m[0]) < -150) out += " ";
    }
    return out;
}
function extractPdfText(buf) {
    const raw = buf.toString("latin1");
    if (!raw.slice(0, 1024).includes("%PDF-")) throw new SkillError("INPUT_INVALID_PDF", "Not a valid PDF.", "Save as a new PDF and try again.");
    if (/\/Encrypt\b/.test(raw)) throw new SkillError("INPUT_PDF_ENCRYPTED", "PDF is password-protected.", "Remove the password and save a new PDF.");

    function ascii85(s) {
        s = String(s || "").replace(/\s/g, "");
        const stop = s.indexOf("~>");
        if (stop >= 0) s = s.slice(0, stop);
        const out = [];
        for (let i = 0; i < s.length; i += 5) {
            if (s[i] === "z") { out.push(0, 0, 0, 0); i -= 4; continue; }
            const g = s.slice(i, i + 5);
            let v = 0;
            for (let k = 0; k < 5; k += 1) v = v * 85 + ((g[k] || "u").charCodeAt(0) - 33);
            const b = Buffer.alloc(4);
            b.writeUInt32BE(v >>> 0, 0);
            for (let k = 0; k < (g.length === 5 ? 4 : g.length - 1); k += 1) out.push(b[k]);
        }
        return Buffer.from(out);
    }

    function decode(data, filters) {
        let cur = data;
        try {
            for (const f of filters) {
                if (f === "FlateDecode") {
                    try { cur = zlib.inflateSync(cur); }
                    catch (e) { cur = zlib.inflateRawSync(cur); }
                } else if (f === "ASCII85Decode") cur = ascii85(cur.toString("latin1"));
                else return null;
            }
        } catch (e) { return null; }
        return cur;
    }

    const chunks = [];
    let pos = 0;
    while (true) {
        const at = raw.indexOf("stream", pos);
        if (at < 0) break;
        if (at >= 3 && raw.slice(at - 3, at) === "end") { pos = at + 6; continue; }
        const after = raw.slice(at + 6, at + 8);
        if (!/^(?:\r\n|\n|\r)/.test(after)) { pos = at + 6; continue; }
        const ds = raw.lastIndexOf("<<", at);
        const de = raw.lastIndexOf(">>", at);
        if (ds < 0 || de < ds) { pos = at + 6; continue; }
        const dict = raw.slice(ds + 2, de);
        const start = at + 6 + (after.startsWith("\r\n") ? 2 : 1);
        let end = -1;
        const lm = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
        if (lm) { const n = start + Number(lm[1]); if (n <= buf.length) end = n; }
        if (end < 0) { const e = raw.indexOf("endstream", start); if (e < 0) break; end = e; }
        pos = Math.max(start + 1, end);
        const fm = /\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(dict);
        const filters = fm ? (fm[1].match(/\/\w+/g) || []).map((x) => x.slice(1)) : [];
        const data = decode(buf.subarray(start, end), filters);
        if (!data) continue;
        const content = data.toString("latin1");
        if (!/\bBT\b/.test(content) && !/T[jJ]/.test(content)) continue;
        let out = "";
        const showRe = /(\((?:\\[\s\S]|[^\\()])*\)|<[0-9A-Fa-f\s]+>)\s*(?:Tj|'|\")|\[((?:[^[\]\\]|\\.)*)\]\s*TJ|T\*/g;
        let tm;
        while ((tm = showRe.exec(content))) {
            if (tm[1] !== undefined) out += pdfDecode(tm[1]);
            else if (tm[2] !== undefined) out += pdfArrayText(tm[2]);
            else out += "\n";
        }
        if (out.trim()) chunks.push(out);
    }

    const text = cleanText(chunks.join("\n"));
    if (text.length < MIN_RESUME_CHARS) {
        const scanned = /\/Subtype\s*\/Image\b/.test(raw);
        throw new SkillError("INPUT_PDF_NO_TEXT",
            scanned ? "No selectable text. PDF looks scanned or image-only." : "No text could be extracted from this PDF.",
            "No OCR. OCR it or copy text into a .txt file.");
    }
    return text;
}










function readTextFile(filePath) {
    const fullPath = path.resolve(filePath);
    if (!fs.existsSync(fullPath)) throw new SkillError("INPUT_NOT_FOUND", `File not found: ${fullPath}`, "Check the path. Use an absolute path if needed.");
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) throw new SkillError("INPUT_NOT_FOUND", `Not a file: ${fullPath}`);
    if (stat.size > MAX_INPUT_BYTES) throw new SkillError("INPUT_TOO_LARGE", `File is larger than ${MAX_INPUT_BYTES / 1048576} MB: ${fullPath}`, "Use a shorter file.");
    const ext = path.extname(fullPath).toLowerCase();
    if (!SUPPORTED.has(ext) && !(ext === "" && !path.basename(fullPath).includes("."))) {
        throw new SkillError("INPUT_UNSUPPORTED", `Cannot read ${ext || "this file type"}. Supported resume formats: .txt, .md, .pdf, .docx.`, "Use PDF, DOCX, or plain text.");
    }
    const buf = fs.readFileSync(fullPath);
    let text;
    if (ext === ".pdf") text = extractPdfText(buf);
    else if (ext === ".docx") text = extractDocxText(buf);
    else text = cleanText(buf.toString("utf8"));
    if (!text) throw new SkillError("INPUT_EMPTY", `No text found in ${fullPath}.`, "Check that the file has readable text.");
    if (text.length > MAX_TEXT_CHARS) throw new SkillError("INPUT_TOO_LARGE", `Extracted text is larger than ${MAX_TEXT_CHARS} characters.`, "Use a shorter file.");
    return text;
}
function readStdin() {
    try { return fs.readFileSync(0, "utf8").replace(/^\uFEFF/, ""); }
    catch (error) { throw new SkillError("INPUT_EMPTY", "Could not read text from standard input."); }
}
function normalizeHost(host) {
    let value = String(host || DEFAULT_HOST).trim().replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
    if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(value)) {
        throw new SkillError("ARG_ERROR", `Ollama host must be local: ${value}`, "Use http://localhost:11434 or http://127.0.0.1:11434.");
    }
    return value;
}
async function ollamaJson(host, pathname, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response;
    let text;
    try {
        response = await fetch(`${host}${pathname}`, { ...(options || {}), signal: controller.signal, redirect: "error" });
        text = await response.text();
    } catch (error) {
        if (error && (error.name === "AbortError" || error.name === "TimeoutError")) {
            throw new SkillError("OLLAMA_TIMEOUT", `Ollama did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds.`, "The model may still be loading. Try again.");
        }
        throw new SkillError("OLLAMA_UNAVAILABLE", `Cannot connect to Ollama at ${host}.`, "Install Ollama from https://ollama.com/download, start it, then pull qwen2.5:7b");
    } finally { clearTimeout(timer); }
    let data = null;
    try { data = JSON.parse(text); } catch (error) { data = null; }
    return { ok: response.ok, status: response.status, data };
}
async function listModels(host) {
    const r = await ollamaJson(host, "/api/tags", { method: "GET" });
    if (!r.ok) throw new SkillError("OLLAMA_UNAVAILABLE", `Ollama answered with HTTP ${r.status} on /api/tags.`, "Check Ollama and the host.");
    const models = r.data && Array.isArray(r.data.models) ? r.data.models : [];
    return models.map((x) => (x && (x.name || x.model)) || "").filter((x) => typeof x === "string" && x);
}
function hasModel(names, wanted) {
    const want = String(wanted).toLowerCase();
    return names.some((name) => {
        const cur = String(name).toLowerCase();
        return cur === want || (!want.includes(":") && cur === `${want}:latest`) || (!cur.includes(":") && `${cur}:latest` === want);
    });
}
async function ensureModel(host, model) {
    const names = await listModels(host);
    if (!hasModel(names, model)) {
        throw new SkillError("MODEL_NOT_FOUND", `Model "${model}" is not available at ${host}. Installed: ${names.length ? names.join(", ") : "none"}.`, `Run: ollama pull ${model}`);
    }
    return names;
}

function buildPrompt(resumeContent, jobDescription) {
    return `
You are an AI Resume Analyzer.

Analyze the following resume against the provided job description.

RESUME:
${resumeContent}

JOB DESCRIPTION:
${jobDescription}

Return ONLY valid JSON.
Do not include markdown.
Do not include explanations outside the JSON.

Use exactly this structure:

{
    "matchScore": 0,
    "matchingSkills": [],
    "missingSkills": [],
    "recommendations": [],
    "improvedSummary": ""
}

Rules:
- matchScore must be an integer from 0 to 100.
- matchingSkills must contain skills found in both the resume and job description.
- missingSkills must contain important skills from the job description that are missing from the resume.
- recommendations must contain practical suggestions for improving the resume for this job.
- improvedSummary must be a concise professional resume summary that uses only skills, experience, and facts stated in the resume. Do not copy skills, duties, or requirements from the job description into improvedSummary unless the resume states them.
- Never invent or fabricate qualifications, experience, or skills that are not present in the resume.
`;
}
function parseModelResponse(raw) {
    if (typeof raw !== "string" || !raw.trim()) throw new SkillError("AI_INVALID_RESPONSE", "The model returned no text.", "Try again or use a larger model.");
    const text = raw.trim();
    try { return JSON.parse(text); }
    catch (error) {
        const a = text.indexOf("{");
        const b = text.lastIndexOf("}");
        if (a !== -1 && b > a) { try { return JSON.parse(text.slice(a, b + 1)); } catch (inner) { /* fall through */ } }
        throw new SkillError("AI_INVALID_RESPONSE", "The model did not return valid JSON.", "Try again or use a larger model.");
    }
}
function checkArray(value, field) {
    if (!Array.isArray(value)) throw new SkillError("AI_INVALID_RESPONSE", `Field "${field}" is not a list.`, "The model did not follow the JSON schema. Try again.");
    if (!value.every((x) => typeof x === "string")) throw new SkillError("AI_INVALID_RESPONSE", `Field "${field}" must contain only text items.`, "The model did not follow the JSON schema. Try again.");
    return value.map((x) => x.trim()).filter(Boolean);
}
function validateAnalysis(v) {
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new SkillError("AI_INVALID_RESPONSE", "The model response is not a JSON object.", "Try again or use a larger model.");
    if (typeof v.matchScore !== "number" || !Number.isFinite(v.matchScore)) throw new SkillError("AI_INVALID_RESPONSE", "Field \"matchScore\" is missing or not a number.");
    if (v.matchScore < 0 || v.matchScore > 100) throw new SkillError("AI_INVALID_RESPONSE", `Field "matchScore" is outside 0-100: ${v.matchScore}.`);
    if (typeof v.improvedSummary !== "string") throw new SkillError("AI_INVALID_RESPONSE", "Field \"improvedSummary\" is missing or not text.");
    return {
        matchScore: Math.round(v.matchScore),
        matchingSkills: checkArray(v.matchingSkills, "matchingSkills"),
        missingSkills: checkArray(v.missingSkills, "missingSkills"),
        recommendations: checkArray(v.recommendations, "recommendations"),
        improvedSummary: v.improvedSummary.trim()
    };
}
async function generateAnalysis(host, model, resume, job) {
    const r = await ollamaJson(host, "/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, prompt: buildPrompt(resume, job), stream: false, format: "json" })
    });
    if (!r.ok) {
        const detail = r.data && r.data.error ? `: ${r.data.error}` : "";
        throw new SkillError("OLLAMA_ERROR", `Ollama returned HTTP ${r.status}${detail}.`, "Check the model and Ollama memory.");
    }
    if (!r.data || typeof r.data.response !== "string") throw new SkillError("AI_INVALID_RESPONSE", "Ollama response did not contain the expected \"response\" text.");
    return validateAnalysis(parseModelResponse(r.data.response));
}

function makeLabel(text, fallback) {
    const first = (String(text || "").split(/\r?\n/).map((s) => s.trim()).find(Boolean) || "").replace(/\s+/g, " ");
    const label = first.length >= 2 && first.length <= 100 ? first : fallback;
    return String(label || fallback || "Job").slice(0, 120);
}
function labelFromFile(file, text) {
    return makeLabel(text, path.basename(file, path.extname(file)) || "Job");
}
function validateResume(content) {
    const resume = typeof content === "string" ? content.trim() : "";
    if (!resume) throw new SkillError("INPUT_EMPTY", "Resume is empty.", "Use --resume <file> or --resume-text \"...\".");
    if (resume.length < MIN_RESUME_CHARS) throw new SkillError("INPUT_TOO_SHORT", `Resume content must be at least ${MIN_RESUME_CHARS} characters long.`, "Give the full resume text.");
    return resume;
}

function collectJobs(args) {
    const jobs = [];
    for (const file of args.job || []) {
        try {
            const text = readTextFile(file);
            jobs.push({ label: labelFromFile(file, text), source: file, text });
        } catch (error) {
            jobs.push({ label: path.basename(file) || "Job", source: file, error });
        }
    }
    for (const dir of args.jobs || []) {
        const full = path.resolve(dir);
        if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new SkillError("INPUT_NOT_FOUND", `Jobs folder not found: ${full}`, "Pass --jobs <folder> or --job <file>.");
        const names = fs.readdirSync(full, { withFileTypes: true })
            .filter((x) => x.isFile() && /\.(txt|md|markdown)$/i.test(x.name))
            .map((x) => x.name)
            .sort((a, b) => a.localeCompare(b));
        if (!names.length) throw new SkillError("INPUT_EMPTY", `No .txt or .md job descriptions found in ${full}.`, "Add .txt or .md files.");
        for (const name of names) {
            const file = path.join(full, name);
            try {
                const text = readTextFile(file);
                jobs.push({ label: labelFromFile(file, text), source: file, text });
            } catch (error) {
                jobs.push({ label: name, source: file, error });
            }
        }
    }
    let count = 0;
    for (const raw of args["job-text"] || []) {
        count += 1;
        const cut = raw.indexOf("::");
        const label = (cut >= 0 ? raw.slice(0, cut) : `Job ${count}`).trim() || `Job ${count}`;
        const text = cut >= 0 ? raw.slice(cut + 2) : raw;
        jobs.push({ label: label.slice(0, 120), source: "text", text });
    }
    return jobs;
}

async function compareResume(options) {
    const resume = validateResume(options.resumeContent);
    const host = normalizeHost(options.host || process.env.OLLAMA_HOST);
    const model = options.model || process.env.OLLAMA_MODEL || DEFAULT_MODEL;
    const jobs = options.jobs || [];
    if (!jobs.length) throw new SkillError("ARG_ERROR", "No jobs found. Use --job, --jobs, or --job-text.");
    await ensureModel(host, model);
    const results = [];
    const failures = [];
    for (const job of jobs) {
        try {
            if (job.error) throw job.error;
            const text = typeof job.text === "string" ? job.text.trim() : "";
            if (!text) throw new SkillError("INPUT_EMPTY", "Job description is empty.", "Provide job description text.");
            if (text.length < MIN_JOB_CHARS) throw new SkillError("INPUT_TOO_SHORT", `Job description must be at least ${MIN_JOB_CHARS} characters long.`, "Paste the full job text.");
            const analysis = await generateAnalysis(host, model, resume, text);
            results.push({ label: job.label, source: job.source, analysis, _order: results.length });
        } catch (error) {
            failures.push({
                label: job.label || "Job",
                source: job.source || "text",
                error: { code: error.code || "JOB_FAILED", message: error.message || String(error), ...(error.hint ? { hint: error.hint } : {}) }
            });
        }
    }
    results.sort((a, b) => b.analysis.matchScore - a.analysis.matchScore || a._order - b._order);
    const top = results[0];
    results.forEach((r, i) => {
        delete r._order;
        r.rank = i + 1;
        r.relative = {
            scoreDeltaFromTop: top ? r.analysis.matchScore - top.analysis.matchScore : 0,
            matchingSkillsDelta: top ? r.analysis.matchingSkills.length - top.analysis.matchingSkills.length : 0,
            missingSkillsDelta: top ? r.analysis.missingSkills.length - top.analysis.missingSkills.length : 0
        };
    });
    return {
        success: results.length > 0,
        resumeChars: resume.length,
        results,
        failures,
        meta: {
            model, ollamaHost: host, generatedAt: new Date().toISOString(),
            jobCount: jobs.length, successCount: results.length, failureCount: failures.length, disclaimer: DISCLAIMER
        }
    };
}

function band(score) {
    if (score >= 85) return "Excellent match";
    if (score >= 70) return "Good match";
    if (score >= 50) return "Moderate match";
    return "Low match";
}
function renderCompareReport(data) {
    const L = [];
    const m = data.meta;
    L.push("# Resume Comparison Report", "");
    L.push("## Executive overview", "");
    if (data.results.length) {
        const top = data.results[0];
        L.push(`Compared with **${m.jobCount}** job description${m.jobCount === 1 ? "" : "s"}. Strongest match: **${top.label}** — **${top.analysis.matchScore}/100** (${band(top.analysis.matchScore)}).`, "");
    } else {
        L.push("No job analysis succeeded.", "");
    }
    L.push(`> ${DISCLAIMER}`, "");
    L.push("## Ranking summary", "");
    if (data.results.length) {
        L.push("| Rank | Job | Match score | Matching skills | Missing skills |", "| --- | --- | --- | --- | --- |");
        for (const r of data.results) {
            const label = String(r.label).replace(/\|/g, "\\|");
            L.push(`| ${r.rank} | ${label} | ${r.analysis.matchScore}/100 | ${r.analysis.matchingSkills.length} | ${r.analysis.missingSkills.length} |`);
        }
        L.push("");
    } else L.push("- None.", "");
    for (const r of data.results) {
        const a = r.analysis;
        L.push(`## ${r.rank}. ${r.label} — ${a.matchScore}/100`, "");
        L.push(`**Source:** ${r.source}`, "");
        L.push("### Matching skills", "");
        L.push(a.matchingSkills.length ? a.matchingSkills.map((s) => `- ${s}`).join("\n") : "- None reported.", "");
        L.push("### Missing skills", "");
        L.push(a.missingSkills.length ? a.missingSkills.map((s) => `- ${s}`).join("\n") : "- None reported.", "");
        L.push("### Key recommendations", "");
        L.push(a.recommendations.length ? a.recommendations.map((x, i) => `${i + 1}. ${x}`).join("\n") : "- None reported.", "");
        L.push("### Relative strengths and weaknesses", "");
        if (r.rank === 1) {
            L.push("- Top-ranked opportunity by match score.");
        } else {
            L.push(`- ${Math.abs(r.relative.scoreDeltaFromTop)} point${Math.abs(r.relative.scoreDeltaFromTop) === 1 ? "" : "s"} below the top match.`);
            if (r.relative.matchingSkillsDelta > 0) L.push(`- ${r.relative.matchingSkillsDelta} more matching skill${r.relative.matchingSkillsDelta === 1 ? "" : "s"} than the top match.`);
            else if (r.relative.matchingSkillsDelta < 0) L.push(`- ${-r.relative.matchingSkillsDelta} fewer matching skill${r.relative.matchingSkillsDelta === -1 ? "" : "s"} than the top match.`);
            if (r.relative.missingSkillsDelta < 0) L.push(`- ${-r.relative.missingSkillsDelta} fewer missing item${r.relative.missingSkillsDelta === -1 ? "" : "s"} than the top match.`);
            else if (r.relative.missingSkillsDelta > 0) L.push(`- ${r.relative.missingSkillsDelta} more missing item${r.relative.missingSkillsDelta === 1 ? "" : "s"} than the top match.`);
        }
        L.push("", "### Improved professional summary", "", `> ${a.improvedSummary || "No summary was returned."}`, "");
    }
    if (data.failures.length) {
        L.push("## Failed analyses", "");
        for (const f of data.failures) L.push(`- **${f.label}** (${f.source}): ${f.error.code} — ${f.error.message}`);
        L.push("");
    }
    L.push("## Notes", "");
    L.push("- Each job used a separate AI call; one job did not affect another score.");
    L.push("- Scores are AI estimates, not official ATS scores.");
    L.push("- The resume is not changed.");
    L.push("", `- Model: ${m.model}. Generated: ${m.generatedAt}.`);
    return `${L.join("\n")}\n`;
}

const USAGE = `Compare one resume with multiple job descriptions

Usage:
  node compare.js --resume <file|-> --job <file> [--job <file> ...] [options]
  node compare.js --resume <file> --jobs <folder> [options]
  node compare.js --resume-text "<text>" --job-text "Label::<text>" [options]

Options:
  --resume <file>        Resume (.txt, .md, .pdf, .docx); - reads stdin.
  --resume-text <text>   Resume text.
  --job <file>           Job description file. Repeatable.
  --jobs <folder>        Folder of .txt/.md job files.
  --job-text <label::text>  Job text. Repeatable.
  --model <name>         Ollama model (default: qwen2.5:7b).
  --host <url>           Local host (default: http://localhost:11434).
  --format <json|markdown>  Stdout format (default: json).
  --output <file>        Write stdout to a file.
  --output-json <file>   Save JSON from the same run.
  --output-markdown <file>  Save Markdown from the same run.
  --help                 Show this help.

Each job runs in its own AI call and is ranked by score.
Exit codes: 0 ok, 2 input error, 3 environment error, 4 AI response error.
`;

const SINGLE = new Set(["--resume", "--resume-text", "--model", "--host", "--format", "--output", "--output-json", "--output-markdown"]);
const MULTI = new Set(["--job", "--jobs", "--job-text"]);
function parseArgs(argv) {
    const args = { job: [], jobs: [], "job-text": [] };
    for (let i = 0; i < argv.length; i += 1) {
        const t = argv[i];
        if (t === "--help" || t === "-h") { args.help = true; continue; }
        if (SINGLE.has(t) || MULTI.has(t)) {
            const v = argv[i + 1];
            if (v === undefined || (v.startsWith("--") && (SINGLE.has(v) || MULTI.has(v) || v === "--help"))) {
                throw new SkillError("ARG_ERROR", `Option ${t} needs a value.`, "Run with --help to see usage.");
            }
            const key = t.slice(2);
            if (MULTI.has(t)) args[key].push(v);
            else args[key] = v;
            i += 1;
            continue;
        }
        throw new SkillError("ARG_ERROR", `Unknown option: ${t}`, "Run with --help to see usage.");
    }
    return args;
}

function writeOutput(filePath, text) {
    const out = path.resolve(filePath);
    try { fs.writeFileSync(out, text.endsWith("\n") ? text : `${text}\n`, "utf8"); }
    catch (error) { throw new SkillError("OUTPUT_ERROR", `Cannot write ${out}`, "Check the folder and write access."); }
    return out;
}

async function main(argv) {
    const args = parseArgs(argv);
    if (args.help) { console.log(USAGE); return 0; }
    if (args.resume && args["resume-text"]) throw new SkillError("ARG_ERROR", "Use only one of --resume or --resume-text.");
    if (!args.resume && !args["resume-text"]) throw new SkillError("ARG_ERROR", "Missing resume. Use --resume <file> or --resume-text \"...\".", "Run with --help to see usage.");
    const format = (args.format || "json").toLowerCase();
    if (!["json", "markdown"].includes(format)) throw new SkillError("ARG_ERROR", `Unknown format: ${args.format}. Use json or markdown.`);
    const jobs = collectJobs(args);
    const resumeContent = args.resume ? (args.resume === "-" ? readStdin() : readTextFile(args.resume)) : args["resume-text"];
    const data = await compareResume({ resumeContent, jobs, model: args.model, host: args.host });
    const jsonText = JSON.stringify(data, null, 2);
    const mdText = renderCompareReport(data);
    const jsonOut = args["output-json"];
    const mdOut = args["output-markdown"];
    if (args.output && (jsonOut || mdOut)) throw new SkillError("ARG_ERROR", "Use --output alone, or use --output-json and --output-markdown.");
    if (jsonOut) console.error(`Saved json result to ${writeOutput(jsonOut, jsonText)}`);
    if (mdOut) console.error(`Saved markdown result to ${writeOutput(mdOut, mdText)}`);
    const output = format === "markdown" ? mdText : jsonText;
    if (args.output) console.log(`Saved ${format} result to ${writeOutput(args.output, output)}`);
    else console.log(output);
    if (!data.results.length) { console.error("Error [AI_JOB_FAILED]: No job analysis succeeded."); return 4; }
    return 0;
}

if (require.main === module) {
    main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((error) => {
        if (error instanceof SkillError) {
            console.error(`Error [${error.code}]: ${error.message}`);
            if (error.hint) console.error(`Hint: ${error.hint}`);
            process.exitCode = exitCodeFor(error.code);
        } else {
            console.error(`Error [UNEXPECTED]: ${error && error.message ? error.message : String(error)}`);
            process.exitCode = 1;
        }
    });
}

module.exports = {
    DEFAULT_MODEL, DEFAULT_HOST, DISCLAIMER, SkillError, readTextFile, normalizeHost, hasModel, listModels,
    ensureModel, buildPrompt, parseModelResponse, validateAnalysis, generateAnalysis, collectJobs, makeLabel,
    compareResume, renderCompareReport, parseArgs, main
};
