#!/usr/bin/env node
"use strict";

/*
 * AI Resume Analyzer - standalone analysis engine.
 * Node.js built-ins only. Sends text only to a local Ollama instance.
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

/* ---------- Local PDF and DOCX extraction (no npm packages, no OCR) ---------- */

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
        if (flags & 1) throw new SkillError("INPUT_DOCX_ENCRYPTED", "This DOCX file is password-protected or encrypted.", "Remove the password, save a new copy, and try again.");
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
        throw new SkillError("INPUT_DOCX_ENCRYPTED", "This file is password-protected or is a legacy .doc file.", "Remove the password or save the document as .docx, then try again.");
    }
    let files;
    try { files = unzipEntries(buf); }
    catch (error) {
        if (error instanceof SkillError) throw error;
        throw new SkillError("INPUT_INVALID_DOCX", "The DOCX file is corrupted or not a valid Word document.", "Open it in Word or LibreOffice, save a new .docx copy, then try again.");
    }
    const xml = files.get("word/document.xml");
    if (!xml) throw new SkillError("INPUT_INVALID_DOCX", "The DOCX file has no main document text.", "Save the document as a new .docx file and try again.");
    const marked = xml.toString("utf8").replace(/<w:tab\/>/g, "\t").replace(/<w:br[^>]*\/>/g, "\n")
        .replace(/<\/w:p>/g, "\n").replace(/<\/w:tr>/g, "\n").replace(/<\/w:tc>/g, "\t");
    const text = cleanText(decodeXml(marked.replace(/<[^>]+>/g, "")));
    if (text.length < MIN_RESUME_CHARS) throw new SkillError("INPUT_DOCX_NO_TEXT", "No meaningful text could be extracted from this DOCX file.", "Check that the document has readable text, then try again.");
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










/* ---------- Inputs, Ollama client, validation ---------- */

function validateInputs(resumeContent, jobDescription) {
    const resume = typeof resumeContent === "string" ? resumeContent.trim() : "";
    const job = typeof jobDescription === "string" ? jobDescription.trim() : "";
    if (!resume) throw new SkillError("INPUT_EMPTY", "Resume content is empty.", "Use --resume <file> or --resume-text \"...\".");
    if (resume.length < MIN_RESUME_CHARS) throw new SkillError("INPUT_TOO_SHORT", `Resume content must be at least ${MIN_RESUME_CHARS} characters long.`, "Give the full resume text, not only a title.");
    if (!job) throw new SkillError("INPUT_EMPTY", "Job description is empty.", "Use --job <file> or --job-text \"...\".");
    if (job.length < MIN_JOB_CHARS) throw new SkillError("INPUT_TOO_SHORT", `Job description must be at least ${MIN_JOB_CHARS} characters long.`, "Paste the full job description text.");
    return { resume, job };
}

function readTextFile(filePath) {
    const fullPath = path.resolve(filePath);
    if (!fs.existsSync(fullPath)) throw new SkillError("INPUT_NOT_FOUND", `File not found: ${fullPath}`, "Check the path. Use an absolute path if the file is outside the current folder.");
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) throw new SkillError("INPUT_NOT_FOUND", `Not a file: ${fullPath}`);
    if (stat.size > MAX_INPUT_BYTES) throw new SkillError("INPUT_TOO_LARGE", `File is larger than ${MAX_INPUT_BYTES / 1048576} MB: ${fullPath}`, "Use a shorter resume or job description.");
    const ext = path.extname(fullPath).toLowerCase();
    if (!SUPPORTED.has(ext) && !(ext === "" && !path.basename(fullPath).includes("."))) {
        throw new SkillError("INPUT_UNSUPPORTED", `Cannot read ${ext || "this file type"}. Supported resume formats: .txt, .md, .pdf, .docx.`, "Save the file as PDF, DOCX, or plain text and try again.");
    }
    const buf = fs.readFileSync(fullPath);
    let text;
    if (ext === ".pdf") text = extractPdfText(buf);
    else if (ext === ".docx") text = extractDocxText(buf);
    else text = cleanText(buf.toString("utf8"));
    if (!text) throw new SkillError("INPUT_EMPTY", `No text found in ${fullPath}.`, "Check that the file has readable text.");
    if (text.length > MAX_TEXT_CHARS) throw new SkillError("INPUT_TOO_LARGE", `Extracted text is larger than ${MAX_TEXT_CHARS} characters.`, "Use a shorter resume or job description.");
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
            throw new SkillError("OLLAMA_TIMEOUT", `Ollama did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds.`, "The model may still be loading. Try again, or use a smaller model.");
        }
        throw new SkillError("OLLAMA_UNAVAILABLE", `Cannot connect to Ollama at ${host}.`, "Install Ollama from https://ollama.com/download, start it, then run ollama pull qwen2.5:7b");
    } finally { clearTimeout(timer); }
    let data = null;
    try { data = JSON.parse(text); } catch (error) { data = null; }
    return { ok: response.ok, status: response.status, data };
}

async function listModels(host) {
    const r = await ollamaJson(host, "/api/tags", { method: "GET" });
    if (!r.ok) throw new SkillError("OLLAMA_UNAVAILABLE", `Ollama answered with HTTP ${r.status} on /api/tags.`, "Make sure the Ollama server is running and the host is correct.");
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
        throw new SkillError("MODEL_NOT_FOUND", `Model "${model}" is not available in Ollama at ${host}. Installed models: ${names.length ? names.join(", ") : "none"}.`, `Run: ollama pull ${model}`);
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
    if (!Array.isArray(value)) throw new SkillError("AI_INVALID_RESPONSE", `Field "${field}" is not a list.`, "Try again. The model output did not follow the required JSON schema.");
    if (!value.every((x) => typeof x === "string")) throw new SkillError("AI_INVALID_RESPONSE", `Field "${field}" must contain only text items.`, "Try again. The model output did not follow the required JSON schema.");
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
        throw new SkillError("OLLAMA_ERROR", `Ollama returned HTTP ${r.status}${detail}.`, "Check that the model is installed and Ollama has enough memory.");
    }
    if (!r.data || typeof r.data.response !== "string") throw new SkillError("AI_INVALID_RESPONSE", "Ollama response did not contain the expected \"response\" text.");
    return validateAnalysis(parseModelResponse(r.data.response));
}

async function analyzeResume(options) {
    const { resume, job } = validateInputs(options.resumeContent, options.jobDescription);
    const host = normalizeHost(options.host || process.env.OLLAMA_HOST);
    const model = options.model || process.env.OLLAMA_MODEL || DEFAULT_MODEL;
    await ensureModel(host, model);
    const analysis = await generateAnalysis(host, model, resume, job);
    return {
        success: true,
        analysis,
        meta: { model, ollamaHost: host, resumeChars: resume.length, jobDescriptionChars: job.length, generatedAt: new Date().toISOString(), disclaimer: DISCLAIMER }
    };
}

/* ---------- Professional Markdown report ---------- */

function scoreBand(score) {
    if (score >= 85) return { label: "Excellent match", line: "The resume is a strong fit for this job description." };
    if (score >= 70) return { label: "Good match", line: "The resume is a good fit, with some areas to improve." };
    if (score >= 50) return { label: "Moderate match", line: "The resume has useful overlap, but important gaps remain." };
    return { label: "Low match", line: "The resume has limited overlap with this job description." };
}
function scoreBar(score) {
    const n = Math.max(0, Math.min(10, Math.round(score / 10)));
    return `${"█".repeat(n)}${"░".repeat(10 - n)}`;
}

function renderReport(result) {
    const a = result.analysis;
    const m = result.meta;
    const b = scoreBand(a.matchScore);
    const ms = a.matchingSkills || [];
    const xs = a.missingSkills || [];
    const rs = a.recommendations || [];
    const L = [];
    L.push("# Resume Analysis Report", "");
    L.push("## Executive overview", "");
    L.push(`**Overall match score:** ${a.matchScore}/100 — **${b.label}**`, "");
    L.push(`${b.line} The resume shows **${ms.length}** matching skill${ms.length === 1 ? "" : "s"} and **${xs.length}** missing item${xs.length === 1 ? "" : "s"} for this role.`, "");
    L.push(`> ${DISCLAIMER}`, "");
    L.push("## Match score", "");
    L.push(`**${a.matchScore} / 100**`, "");
    L.push(`\`[${scoreBar(a.matchScore)}]\``, "");
    L.push("This score estimates how well the resume matches the job description on a 0–100 scale. It is generated by the local AI model and is not an official ATS score.", "");
    L.push("## Matching skills", "");
    if (ms.length) {
        L.push("Skills found in both the resume and the job description:", "");
        for (const s of ms) L.push(`- **${s}** — Present in the resume and requested by the job description.`);
    } else L.push("- None reported.");
    L.push("", "## Missing skills and keywords", "");
    if (xs.length) {
        L.push("These items appear in the job description but were not found in the resume text:", "");
        for (const s of xs) L.push(`- **${s}** — Possible wording difference or genuine gap. Check the resume for the same skill with other words first.`);
        L.push("", "> **How to read this list:** The local model does not verify synonyms. Confirm each item. If it is already in the resume with different wording, use clearer wording. If it is absent, treat it as a genuine gap.");
    } else L.push("- None reported.");
    L.push("", "## Resume strengths", "");
    if (ms.length) {
        L.push(`- Job-relevant skills supported by the resume: ${ms.join(", ")}.`);
        if (a.improvedSummary) L.push(`- Resume focus from the improved summary: ${a.improvedSummary}`);
    } else L.push("- No job-relevant strengths were reported.");
    L.push("", "## Actionable recommendations", "");
    if (rs.length) {
        rs.forEach((r, i) => {
            L.push(`${i + 1}. **Priority ${i + 1}:** ${r}`);
            L.push("   - *Why it matters:* It addresses a gap between the resume and the job requirements.");
        });
    } else L.push("- No recommendations were reported.");
    L.push("", "## Improved professional summary", "");
    L.push(a.improvedSummary ? `> ${a.improvedSummary}` : "_No summary was returned._", "");
    L.push("> This is a suggestion. Use it only if it is accurate, and edit it in your own words.", "");
    L.push("## Final assessment", "");
    L.push(`**${b.label} (${a.matchScore}/100).** ${b.line}`, "");
    L.push("**Next steps:**", "");
    L.push("1. Review the missing skills and keywords. Add only skills you truly have and can explain in an interview.");
    L.push("2. Apply the recommendations above. Keep every claim supported by real experience.");
    L.push("3. Review the improved summary and make it sound like you.");
    L.push("", "## Notes", "");
    L.push("- The improved summary is a suggestion. It must not add qualifications that the resume does not contain.");
    L.push("- Review the report before you use it on a real application.");
    L.push(`- Model: ${m.model}. Generated: ${m.generatedAt}.`);
    return `${L.join("\n")}\n`;
}

/* ---------- CLI ---------- */

const USAGE = `AI Resume Analyzer - standalone engine

Usage:
  node analyze.js --resume <file|-> --job <file|-> [options]
  node analyze.js --resume <file|-> --job-text "<text>" [options]
  node analyze.js --resume-text "<text>" --job <file|-> [options]
  node analyze.js --check [options]

Options:
  --resume <file>        Resume file (.txt, .md, .pdf, .docx); - reads stdin.
  --resume-text <text>   Resume content as text.
  --job <file>           Job description file; - reads stdin.
  --job-text <text>      Job description as text.
  --model <name>         Ollama model (default: qwen2.5:7b, env: OLLAMA_MODEL).
  --host <url>           Local Ollama host (default: http://localhost:11434).
  --format <json|markdown>  Stdout format (default: json).
  --output <file>        Write stdout to a file.
  --output-json <file>   Save JSON from the same call.
  --output-markdown <file>  Save Markdown from the same call.
  --check                Check Node, Ollama and model, then exit.
  --help                 Show this help.

Exit codes: 0 ok, 2 input error, 3 environment error, 4 AI response error.
`;

const VALUES = new Set(["--resume", "--resume-text", "--job", "--job-text", "--model", "--host", "--format", "--output", "--output-json", "--output-markdown"]);
const FLAGS = new Set(["--check", "--help", "-h"]);

function parseArgs(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i += 1) {
        const t = argv[i];
        if (FLAGS.has(t)) { args[t === "-h" ? "--help" : t.slice(2)] = true; continue; }
        if (VALUES.has(t)) {
            const v = argv[i + 1];
            if (v === undefined || (v.startsWith("--") && VALUES.has(v))) throw new SkillError("ARG_ERROR", `Option ${t} needs a value.`, "Run with --help to see usage.");
            args[t.slice(2)] = v;
            i += 1;
            continue;
        }
        throw new SkillError("ARG_ERROR", `Unknown option: ${t}`, "Run with --help to see usage.");
    }
    return args;
}

function loadInput(args, fileKey, textKey, label) {
    if (args[fileKey] && args[textKey]) throw new SkillError("ARG_ERROR", `Use only one of --${fileKey} or --${textKey} for the ${label}.`);
    if (args[fileKey]) return args[fileKey] === "-" ? readStdin() : readTextFile(args[fileKey]);
    if (args[textKey]) return args[textKey];
    throw new SkillError("ARG_ERROR", `Missing ${label}. Use --${fileKey} <file> or --${textKey} "<text>".`, "Run with --help to see usage.");
}

async function runCheck(args) {
    const host = normalizeHost(args.host || process.env.OLLAMA_HOST);
    const model = args.model || process.env.OLLAMA_MODEL || DEFAULT_MODEL;
    const lines = [];
    if (typeof fetch !== "function") { console.log("FAIL Node.js: fetch is not available. Install Node.js 18 or newer."); return 1; }
    lines.push(`OK   Node.js ${process.version}`);
    lines.push("OK   Document extraction: built-in PDF/DOCX text extraction (no OCR)");
    lines.push("OK   npm dependencies: none needed");
    try {
        await ensureModel(host, model);
        lines.push(`OK   Ollama reachable at ${host}`);
        lines.push(`OK   Model available: ${model}`);
        console.log(lines.join("\n"));
        return 0;
    } catch (error) {
        if (error.code === "MODEL_NOT_FOUND") { lines.push(`OK   Ollama reachable at ${host}`); lines.push(`FAIL ${error.message}`); lines.push(`FIX  ${error.hint}`); }
        else { lines.push(`FAIL ${error.message}`); lines.push(`FIX  ${error.hint || "Start Ollama and try again."}`); }
        console.log(lines.join("\n"));
        return 1;
    }
}

function writeOutput(filePath, text) {
    const out = path.resolve(filePath);
    try { fs.writeFileSync(out, text.endsWith("\n") ? text : `${text}\n`, "utf8"); }
    catch (error) { throw new SkillError("OUTPUT_ERROR", `Cannot write ${out}`, "Check the folder exists and is writable."); }
    return out;
}

async function main(argv) {
    const args = parseArgs(argv);
    if (args.help) { console.log(USAGE); return 0; }
    if (args.check) return runCheck(args);
    const format = (args.format || "json").toLowerCase();
    if (!["json", "markdown"].includes(format)) throw new SkillError("ARG_ERROR", `Unknown format: ${args.format}. Use json or markdown.`);
    const jsonOut = args["output-json"];
    const mdOut = args["output-markdown"];
    if (args.output && (jsonOut || mdOut)) throw new SkillError("ARG_ERROR", "Use --output alone, or use --output-json and --output-markdown.");
    const resumeContent = loadInput(args, "resume", "resume-text", "resume");
    const jobDescription = loadInput(args, "job", "job-text", "job description");
    const result = await analyzeResume({ resumeContent, jobDescription, model: args.model, host: args.host });
    const jsonText = JSON.stringify(result, null, 2);
    const mdText = renderReport(result);
    if (jsonOut) console.error(`Saved json result to ${writeOutput(jsonOut, jsonText)}`);
    if (mdOut) console.error(`Saved markdown result to ${writeOutput(mdOut, mdText)}`);
    const output = format === "markdown" ? mdText : jsonText;
    if (args.output) console.log(`Saved ${format} result to ${writeOutput(args.output, output)}`);
    else console.log(output);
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
    DEFAULT_MODEL, DEFAULT_HOST, DISCLAIMER, SkillError, buildPrompt, validateInputs, readTextFile,
    normalizeHost, hasModel, listModels, ensureModel, parseModelResponse, validateAnalysis,
    analyzeResume, generateAnalysis, renderReport, scoreBand, extractPdfText, extractDocxText, cleanText, parseArgs, main
};
