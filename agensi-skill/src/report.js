#!/usr/bin/env node
"use strict";

/*
 * Standalone HTML report renderer for AI Resume Analyzer.
 * Reads an existing analysis JSON file. It makes no AI or network request.
 */

const fs = require("node:fs");
const path = require("node:path");

const DISCLAIMER = "The match score is an AI-generated estimate, not an official ATS score.";

class ReportError extends Error {
    constructor(code, message, hint) {
        super(message);
        this.name = "ReportError";
        this.code = code;
        this.hint = hint || "";
    }
}

function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function cleanStringArray(value, field) {
    if (!Array.isArray(value)) throw new ReportError("DATA_INVALID", `Field "${field}" is not a list.`, "Use a valid analysis JSON file from analyze.js.");
    if (!value.every((item) => typeof item === "string")) throw new ReportError("DATA_INVALID", `Field "${field}" must contain text items.`, "Use a valid analysis JSON file from analyze.js.");
    return value;
}

function validate(result) {
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new ReportError("DATA_INVALID", "The input is not a JSON object.", "Use the JSON output from analyze.js.");
    if (!result.analysis || typeof result.analysis !== "object") throw new ReportError("DATA_INVALID", "The input has no analysis object.", "Use the JSON output from analyze.js.");
    const a = result.analysis;
    if (typeof a.matchScore !== "number" || !Number.isFinite(a.matchScore) || a.matchScore < 0 || a.matchScore > 100) throw new ReportError("DATA_INVALID", "matchScore must be a number from 0 to 100.");
    if (typeof a.improvedSummary !== "string") throw new ReportError("DATA_INVALID", "improvedSummary must be text.");
    cleanStringArray(a.matchingSkills, "matchingSkills");
    cleanStringArray(a.missingSkills, "missingSkills");
    cleanStringArray(a.recommendations, "recommendations");
    if (!result.meta || typeof result.meta !== "object") result.meta = {};
    if (typeof result.meta.model !== "string") result.meta.model = "unknown";
    if (typeof result.meta.generatedAt !== "string") result.meta.generatedAt = "unknown";
    return result;
}

function band(score) {
    if (score >= 85) return { label: "Excellent match", line: "The resume is a strong fit for this job description." };
    if (score >= 70) return { label: "Good match", line: "The resume is a good fit, with some areas to improve." };
    if (score >= 50) return { label: "Moderate match", line: "The resume has useful overlap, but important gaps remain." };
    return { label: "Low match", line: "The resume has limited overlap with this job description." };
}

function renderHtmlReport(input) {
    const result = validate(input);
    const a = result.analysis;
    const meta = result.meta;
    const b = band(Math.round(a.matchScore));
    const score = Math.max(0, Math.min(100, Math.round(a.matchScore)));
    const matching = a.matchingSkills || [];
    const missing = a.missingSkills || [];
    const recs = a.recommendations || [];
    const skillsHtml = matching.length
        ? matching.map((s) => `<li><strong>${esc(s)}</strong> <span>Present in the resume and requested by the job description.</span></li>`).join("")
        : "<li>None reported.</li>";
    const missingHtml = missing.length
        ? missing.map((s) => `<li><strong>${esc(s)}</strong> <span>Possible wording difference or genuine gap. Check for other wording first.</span></li>`).join("")
        : "<li>None reported.</li>";
    const recsHtml = recs.length
        ? recs.map((r, i) => `<li><strong>Priority ${i + 1}:</strong> ${esc(r)}<br><em>Why it matters:</em> It addresses a gap between the resume and the job requirements.</li>`).join("")
        : "<li>No recommendations were reported.</li>";
    const strengthsHtml = matching.length
        ? `<li>Job-relevant skills supported by the resume: ${esc(matching.join(", "))}.</li>${a.improvedSummary ? `<li>Resume focus from the improved summary: ${esc(a.improvedSummary)}</li>` : ""}`
        : "<li>No job-relevant strengths were reported.</li>";
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Resume Analysis Report</title>
<style>
:root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--ink:#17202a;--muted:#5b6775;--line:#dde2e8;--accent:#1f6feb;--soft:#eaf2ff;--warn:#fff7e6}
@media(prefers-color-scheme:dark){:root{--bg:#101418;--card:#171d24;--ink:#e8eef5;--muted:#a5b2c2;--line:#2a3542;--soft:#13233d;--warn:#2b2413}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
main{max-width:860px;margin:0 auto;padding:32px 20px 48px}h1{font-size:2rem;line-height:1.2;margin:0 0 20px}h2{font-size:1.25rem;margin:0 0 12px}
section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:22px 24px;margin:0 0 18px;break-inside:avoid}
.score{font-size:2.4rem;font-weight:700;color:var(--accent);line-height:1}.bar{height:14px;background:var(--line);border-radius:99px;overflow:hidden;margin:14px 0}
.bar span{display:block;height:100%;background:var(--accent);border-radius:99px}.badge{display:inline-block;background:var(--soft);color:var(--accent);border-radius:99px;padding:2px 12px;font-weight:600}
.muted{color:var(--muted)}.note{background:var(--warn);border-left:4px solid #d99a00;padding:12px 16px;border-radius:8px}
blockquote{margin:0;padding:14px 18px;background:var(--soft);border-left:4px solid var(--accent);border-radius:8px}
ul,ol{padding-left:22px}li{margin:8px 0}footer{color:var(--muted);font-size:.9rem;margin-top:18px}
@media print{body{background:#fff}main{padding:0}.note,blockquote{break-inside:avoid}}
</style>
</head>
<body>
<main>
<h1>Resume Analysis Report</h1>
<section>
<h2>Executive overview</h2>
<p><strong>Overall match score:</strong> ${score}/100 — <span class="badge">${esc(b.label)}</span></p>
<p>${esc(b.line)} The resume shows <strong>${matching.length}</strong> matching skill${matching.length === 1 ? "" : "s"} and <strong>${missing.length}</strong> missing item${missing.length === 1 ? "" : "s"} for this role.</p>
<p class="note">${esc(DISCLAIMER)}</p>
</section>
<section>
<h2>Match score</h2>
<p class="score">${score}<span class="muted" style="font-size:1rem"> / 100</span></p>
<div class="bar" role="img" aria-label="Match score ${score} out of 100"><span style="width:${score}%"></span></div>
<p class="muted">This score estimates how well the resume matches the job description on a 0–100 scale. It is generated by the local AI model and is not an official ATS score.</p>
</section>
<section>
<h2>Matching skills</h2>
<p class="muted">Skills found in both the resume and the job description.</p>
<ul>${skillsHtml}</ul>
</section>
<section>
<h2>Missing skills and keywords</h2>
<p class="muted">Items in the job description not found in the resume text. Each may be a wording difference or a genuine gap.</p>
<ul>${missingHtml}</ul>
<p class="note"><strong>How to read this list:</strong> The local model does not verify synonyms. Confirm each item before you treat it as missing.</p>
</section>
<section>
<h2>Resume strengths</h2>
<ul>${strengthsHtml}</ul>
</section>
<section>
<h2>Actionable recommendations</h2>
<ol>${recsHtml}</ol>
</section>
<section>
<h2>Improved professional summary</h2>
<blockquote>${esc(a.improvedSummary || "No summary was returned.")}</blockquote>
<p class="muted">This is a suggestion. Use it only if it is accurate, and edit it in your own words.</p>
</section>
<section>
<h2>Final assessment</h2>
<p><strong>${esc(b.label)} (${score}/100).</strong> ${esc(b.line)}</p>
<p><strong>Next steps:</strong></p>
<ol>
<li>Review the missing skills and keywords. Add only skills you truly have and can explain in an interview.</li>
<li>Apply the recommendations above. Keep every claim supported by real experience.</li>
<li>Review the improved summary and make it sound like you.</li>
</ol>
</section>
<footer>
<h2>Notes</h2>
<ul>
<li>The improved summary is a suggestion. It must not add qualifications that the resume does not contain.</li>
<li>Review the report before you use it on a real application.</li>
<li>Model: ${esc(meta.model)}. Generated: ${esc(meta.generatedAt)}.</li>
</ul>
</footer>
</main>
</body>
</html>
`;
}

function parseArgs(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i += 1) {
        const token = argv[i];
        if (token === "--help" || token === "-h") { args.help = true; continue; }
        if (token === "--input" || token === "--output") {
            const value = argv[i + 1];
            if (value === undefined || value.startsWith("--")) throw new ReportError("ARG_ERROR", `Option ${token} needs a value.`, "Run with --help to see usage.");
            args[token.slice(2)] = value;
            i += 1;
            continue;
        }
        throw new ReportError("ARG_ERROR", `Unknown option: ${token}`, "Run with --help to see usage.");
    }
    return args;
}

function main(argv) {
    const args = parseArgs(argv);
    if (args.help) {
        console.log("Usage: node report.js --input <analysis.json|-> [--output report.html]\n\nRender a standalone HTML report from a saved analysis JSON. No AI call is made.");
        return 0;
    }
    if (!args.input) throw new ReportError("ARG_ERROR", "Missing --input <analysis.json|->.", "Run with --help to see usage.");
    let raw;
    if (args.input === "-") raw = fs.readFileSync(0, "utf8");
    else {
        const inputPath = path.resolve(args.input);
        if (!fs.existsSync(inputPath)) throw new ReportError("INPUT_NOT_FOUND", `File not found: ${inputPath}`, "Check the path.");
        raw = fs.readFileSync(inputPath, "utf8");
    }
    let data;
    try { data = JSON.parse(raw); }
    catch (error) { throw new ReportError("DATA_INVALID", "The input file is not valid JSON.", "Use the JSON output from analyze.js."); }
    const html = renderHtmlReport(data);
    if (args.output) {
        const out = path.resolve(args.output);
        try { fs.writeFileSync(out, html, "utf8"); }
        catch (error) { throw new ReportError("OUTPUT_ERROR", `Cannot write ${out}`, "Check the folder exists and is writable."); }
        console.log(`Saved html report to ${out}`);
    } else {
        console.log(html);
    }
    return 0;
}

if (require.main === module) {
    try { process.exitCode = main(process.argv.slice(2)); }
    catch (error) {
        if (error instanceof ReportError) {
            console.error(`Error [${error.code}]: ${error.message}`);
            if (error.hint) console.error(`Hint: ${error.hint}`);
            process.exitCode = error.code === "DATA_INVALID" ? 4 : 2;
        } else {
            console.error(`Error [UNEXPECTED]: ${error && error.message ? error.message : String(error)}`);
            process.exitCode = 1;
        }
    }
}

module.exports = { DISCLAIMER, ReportError, esc, validate, renderHtmlReport, parseArgs, main };
