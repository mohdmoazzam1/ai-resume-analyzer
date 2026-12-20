#!/usr/bin/env node
"use strict";

/*
 * Resume Improvement Assistant.
 * Suggests optional rewrites using only facts stated in the resume.
 * Never modifies the original resume file and never invents achievements.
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
const DISCLAIMER = "Suggestions are AI-generated. Verify every fact before use. The original resume is not changed.";
const SUPPORTED = new Set([".txt", ".md", ".markdown", ".pdf", ".docx"]);
const CATEGORIES = [
    "Professional summary",
    "Work experience",
    "Project description",
    "Achievement or responsibility bullet",
    "Skills and keywords",
    "Clarity and wording"
];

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

function buildImprovePrompt(resumeContent, jobDescription) {
    return `
You are an AI Resume Improvement Assistant.

Improve the existing resume content. Use ONLY skills, experience, facts, projects, qualifications, and achievements that are stated in the resume.
If a job description is provided, you may tailor wording to it, but never turn job requirements into candidate experience.

Never invent:
- Work experience or job titles.
- Years of experience.
- Projects, qualifications, certifications, or education.
- Technologies or skills not shown in the resume.
- Numerical achievements, percentages, metrics, or business impact.

If information is missing, ask the user in questionsForUser instead of guessing.
For skills the resume does not show, add learning or practice suggestions in learningSuggestions. Do not add those skills to improvedText as if the candidate has them.

Cover these areas where the resume supports changes:
1. Professional summary
2. Work experience descriptions
3. Project descriptions
4. Achievement and responsibility bullet points
5. Relevant skills and keywords
6. Clarity, wording, and professional presentation

Return ONLY valid JSON. Do not include markdown or text outside the JSON.

Use exactly this structure:
{
  "suggestions": [
    {
      "category": "Professional summary",
      "originalText": "exact text from the resume",
      "improvedText": "improved wording that preserves the same facts",
      "explanation": "why this wording is better",
      "verify": "what the user must check before using it"
    }
  ],
  "questionsForUser": ["question when more information is needed"],
  "learningSuggestions": ["skill to learn or practice; not a claim for the resume"],
  "overallNotes": "short summary of the main improvements"
}

Rules:
- originalText must quote the existing resume text. If no exact quote is possible, leave it empty and put the suggestion in questionsForUser.
- improvedText must keep the same facts and responsibilities. Do not add new claims.
- explanation must say what improved (clarity, structure, action verbs, keywords from the resume).
- verify must be specific and must tell the user what to confirm.
- Give each suggestion a category from this list: ${CATEGORIES.join("; ")}.
- If the resume does not support a change, do not create a suggestion for it.

RESUME:
${resumeContent}
${jobDescription ? `\nJOB DESCRIPTION (context only, not candidate experience):\n${jobDescription}\n` : ""}`;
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
function numberTokens(text) {
    const out = new Set();
    const re = /\d+(?:[.,]\d+)?%?/g;
    let m;
    while ((m = re.exec(String(text || "")))) out.add(m[0].replace(/,/g, "").toLowerCase());
    return out;
}
function hasNewNumbers(improved, sourceText) {
    const known = numberTokens(sourceText);
    for (const token of numberTokens(improved)) if (!known.has(token)) return true;
    return false;
}
function validateImprovement(value, resumeText) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new SkillError("AI_INVALID_RESPONSE", "The model response is not a JSON object.", "Try again or use a larger model.");
    if (!Array.isArray(value.suggestions)) throw new SkillError("AI_INVALID_RESPONSE", "Field \"suggestions\" is missing or not a list.");
    const suggestions = [];
    let removed = 0;
    for (const raw of value.suggestions) {
        if (!raw || typeof raw !== "object") { removed += 1; continue; }
        const category = String(raw.category || "").trim();
        const originalText = String(raw.originalText || "").trim();
        const improvedText = String(raw.improvedText || "").trim();
        const explanation = String(raw.explanation || "").trim();
        let verify = String(raw.verify || "").trim();
        if (!category || !improvedText || !explanation) { removed += 1; continue; }
        if (originalText && hasNewNumbers(improvedText, `${resumeText}\n${originalText}`)) { removed += 1; continue; }
        if (originalText && hasNewNumbers(improvedText, resumeText)) { removed += 1; continue; }
        if (!verify) verify = "Verify this suggestion against your resume before use.";
        suggestions.push({ category, originalText, improvedText, explanation, verify });
    }
    const questions = Array.isArray(value.questionsForUser)
        ? value.questionsForUser.filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean)
        : [];
    if (removed > 0) questions.push("One or more suggestions were removed because they added a number or metric not found in your resume. Add real figures yourself only if accurate.");
    return {
        suggestions,
        questionsForUser: questions,
        learningSuggestions: Array.isArray(value.learningSuggestions)
            ? value.learningSuggestions.filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean)
            : [],
        overallNotes: typeof value.overallNotes === "string" ? value.overallNotes.trim() : "",
        removedSuggestions: removed
    };
}

async function generateImprovement(host, model, resume, job) {
    const r = await ollamaJson(host, "/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, prompt: buildImprovePrompt(resume, job), stream: false, format: "json" })
    });
    if (!r.ok) {
        const detail = r.data && r.data.error ? `: ${r.data.error}` : "";
        throw new SkillError("OLLAMA_ERROR", `Ollama returned HTTP ${r.status}${detail}.`, "Check that the model is installed and Ollama has enough memory.");
    }
    if (!r.data || typeof r.data.response !== "string") throw new SkillError("AI_INVALID_RESPONSE", "Ollama response did not contain the expected \"response\" text.");
    return validateImprovement(parseModelResponse(r.data.response), resume);
}

async function improveResume(options) {
    const resume = typeof options.resumeContent === "string" ? options.resumeContent.trim() : "";
    if (!resume) throw new SkillError("INPUT_EMPTY", "Resume content is empty.", "Use --resume <file> or --resume-text \"...\".");
    if (resume.length < MIN_RESUME_CHARS) throw new SkillError("INPUT_TOO_SHORT", `Resume content must be at least ${MIN_RESUME_CHARS} characters long.`, "Give the full resume text, not only a title.");
    const job = typeof options.jobDescription === "string" ? options.jobDescription.trim() : "";
    if (options.jobDescription && job.length < MIN_JOB_CHARS) throw new SkillError("INPUT_TOO_SHORT", `Job description must be at least ${MIN_JOB_CHARS} characters long.`, "Paste the full job description text.");
    const host = normalizeHost(options.host || process.env.OLLAMA_HOST);
    const model = options.model || process.env.OLLAMA_MODEL || DEFAULT_MODEL;
    await ensureModel(host, model);
    const data = await generateImprovement(host, model, resume, job);
    return {
        success: true,
        suggestions: data.suggestions,
        questionsForUser: data.questionsForUser,
        learningSuggestions: data.learningSuggestions,
        overallNotes: data.overallNotes,
        removedSuggestions: data.removedSuggestions,
        meta: {
            model, ollamaHost: host, resumeChars: resume.length,
            jobDescriptionChars: job.length, generatedAt: new Date().toISOString(), disclaimer: DISCLAIMER
        }
    };
}

function renderImprovementReport(data) {
    const L = [];
    const m = data.meta;
    L.push("# Resume Improvement Suggestions", "");
    L.push("## Overview", "");
    L.push(`This report suggests optional edits for your resume${m.jobDescriptionChars ? " for the provided job description" : ""}. The original resume is not changed.`, "");
    L.push(`> ${DISCLAIMER}`, "");
    if (data.overallNotes) L.push(data.overallNotes, "");
    L.push("## Suggestions", "");
    if (!data.suggestions.length) L.push("- No safe rewrite suggestions were returned. Review the questions below.", "");
    data.suggestions.forEach((s, i) => {
        L.push(`### ${i + 1}. ${s.category}`, "");
        L.push("**Original text**", "");
        L.push(s.originalText ? `> ${s.originalText}` : "_No exact original text was quoted._", "");
        L.push("**Improved suggestion**", "");
        L.push(`> ${s.improvedText}`, "");
        L.push("**Why this helps**", "");
        L.push(s.explanation, "");
        L.push("**Verify before use**", "");
        L.push(s.verify, "");
    });
    L.push("## Questions for you", "");
    if (data.questionsForUser.length) for (const q of data.questionsForUser) L.push(`- ${q}`);
    else L.push("- No questions were returned.");
    L.push("", "## Learning and skill-building ideas", "");
    L.push("These are not claims to add to the resume. Add a skill only after you learn it and can support it.", "");
    if (data.learningSuggestions.length) for (const s of data.learningSuggestions) L.push(`- ${s}`);
    else L.push("- No learning suggestions were returned.");
    L.push("", "## Notes", "");
    L.push("- Suggestions are editable and optional. Do not overwrite your resume without review.");
    L.push("- Keep only changes that are true and that you can explain in an interview.");
    if (data.removedSuggestions) L.push(`- ${data.removedSuggestions} suggestion${data.removedSuggestions === 1 ? "" : "s"} were removed because they added numbers not found in the resume.`);
    L.push(`- Model: ${m.model}. Generated: ${m.generatedAt}.`);
    return `${L.join("\n")}\n`;
}

const USAGE = `Resume Improvement Assistant

Usage:
  node improve.js --resume <file|-> [--job <file|->] [options]
  node improve.js --resume-text "<text>" [options]

Options:
  --resume <file>        Resume file (.txt, .md, .pdf, .docx); - reads stdin.
  --resume-text <text>   Resume content as text.
  --job <file>           Optional job description file; - reads stdin.
  --job-text <text>      Optional job description text.
  --model <name>         Ollama model (default: qwen2.5:7b, env: OLLAMA_MODEL).
  --host <url>           Local Ollama host (default: http://localhost:11434).
  --format <json|markdown>  Stdout format (default: json).
  --output <file>        Write stdout to a file.
  --output-json <file>   Save JSON from the same call.
  --output-markdown <file>  Save Markdown from the same call.
  --help                 Show this help.

The script never writes to the resume file. Review every suggestion before use.
Exit codes: 0 ok, 2 input error, 3 environment error, 4 AI response error.
`;

const VALUES = new Set(["--resume", "--resume-text", "--job", "--job-text", "--model", "--host", "--format", "--output", "--output-json", "--output-markdown"]);
const FLAGS = new Set(["--help", "-h"]);
function parseArgs(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i += 1) {
        const t = argv[i];
        if (FLAGS.has(t)) { args[t === "-h" ? "--help" : t.slice(2)] = true; continue; }
        if (VALUES.has(t)) {
            const v = argv[i + 1];
            if (v === undefined || (v.startsWith("--") && (VALUES.has(v) || FLAGS.has(v)))) throw new SkillError("ARG_ERROR", `Option ${t} needs a value.`, "Run with --help to see usage.");
            args[t.slice(2)] = v;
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
    catch (error) { throw new SkillError("OUTPUT_ERROR", `Cannot write ${out}`, "Check the folder exists and is writable."); }
    return out;
}

async function main(argv) {
    const args = parseArgs(argv);
    if (args.help) { console.log(USAGE); return 0; }
    if (args.resume && args["resume-text"]) throw new SkillError("ARG_ERROR", "Use only one of --resume or --resume-text.");
    if (!args.resume && !args["resume-text"]) throw new SkillError("ARG_ERROR", "Missing resume. Use --resume <file> or --resume-text \"...\".", "Run with --help to see usage.");
    const format = (args.format || "json").toLowerCase();
    if (!["json", "markdown"].includes(format)) throw new SkillError("ARG_ERROR", `Unknown format: ${args.format}. Use json or markdown.`);
    const resumeContent = args.resume ? (args.resume === "-" ? readStdin() : readTextFile(args.resume)) : args["resume-text"];
    let jobDescription = "";
    if (args.job && args["job-text"]) throw new SkillError("ARG_ERROR", "Use only one of --job or --job-text.");
    if (args.job) jobDescription = args.job === "-" ? readStdin() : readTextFile(args.job);
    else if (args["job-text"]) jobDescription = args["job-text"];
    const data = await improveResume({ resumeContent, jobDescription, model: args.model, host: args.host });
    const jsonText = JSON.stringify(data, null, 2);
    const mdText = renderImprovementReport(data);
    const jsonOut = args["output-json"];
    const mdOut = args["output-markdown"];
    if (args.output && (jsonOut || mdOut)) throw new SkillError("ARG_ERROR", "Use --output alone, or use --output-json and --output-markdown.");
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
    DEFAULT_MODEL, DEFAULT_HOST, DISCLAIMER, SkillError, CATEGORIES, readTextFile, normalizeHost,
    buildImprovePrompt, parseModelResponse, numberTokens, hasNewNumbers, validateImprovement,
    generateImprovement, improveResume, renderImprovementReport, parseArgs, main
};
