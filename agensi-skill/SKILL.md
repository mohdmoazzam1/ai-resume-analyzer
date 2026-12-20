---
name: ai-resume-analyzer
description: Compare a resume with one or more job descriptions on the user's machine using a local Ollama model (default Qwen 2.5 7B). Supports .txt, .md, .pdf, and .docx resumes. Returns a match score, matching skills, missing skills, recommendations, and an improved professional summary; ranks multiple jobs, suggests resume rewrites, and builds professional Markdown and self-contained HTML reports. Runs offline with no web server, database, account, API key, npm install, or hosted backend. The match score is an AI-generated estimate, not an official ATS score. Use when the user wants to compare a resume with a job description. Also use for multiple job comparisons and resume improvement suggestions.
---

# AI Resume Analyzer

This skill analyzes a resume against job descriptions on the user's machine. It uses a local Ollama model (default `qwen2.5:7b`). It can also suggest optional resume rewrites and render a standalone HTML report from a saved analysis JSON.

Choose one operation based on the user's request:

- Single job analysis: compare one resume with one job description.
- Multiple job comparison: compare one resume with several job descriptions and rank them.
- Resume improvement: suggest optional rewrites using only facts in the resume.
- HTML report: turn a saved analysis JSON into a self-contained HTML file. This step does not call AI.

Requires: Node.js 18 or newer, Ollama installed and running locally, and the model `qwen2.5:7b` (or another Ollama chat model the user has).
The skill has no npm dependencies. All scripts use only Node.js built-in modules. PDF and DOCX text extraction is built in and runs locally. OCR is not included.

## How to run the scripts

Agensi gives you each script as text. Write the script unchanged to a temporary file, run it with `node`, then delete the temporary file. Do not place the script in the user's project folder. Do not retype or shorten the script. Each script is self-contained. It does not read any other file from this skill.

## Step 1: Collect the inputs

Ask for what the selected operation needs:

- Resume: pasted text, or a `.txt`, `.md`, `.pdf`, or `.docx` file.
- Job description: pasted text, or a `.txt` or `.md` file.
- Multiple jobs: job files, a folder of `.txt`/`.md` job files, or text entries with a label like `Label::description`.

If an item is missing, ask for it. Do not guess or create a resume or job description. Do not ask for an account, database, API key, or `.env` file.

PDF and DOCX files are extracted locally. Scanned or image-only PDFs need OCR before use. The skill does not use OCR and does not upload documents. Encrypted files must be unlocked first. If extraction fails, ask the user to copy the text into a `.txt` file.

## Step 2: Check the prerequisites

Write `scripts/check-setup.js` to a temporary file and run:

```bash
node check-setup.js
```

Options: `--model <name>` and `--host <url>` (local address only).
The check verifies Node.js 18+, built-in PDF/DOCX extraction, Ollama connectivity, and the model. It prints `OK`, `FAIL`, or `FIX` lines. Exit code 0 means the setup is complete. Exit code 1 means a check failed. Exit code 2 means a bad option.

If a check fails, follow the `FIX` line:

- Node.js is missing or too old: install Node.js 18 or newer from https://nodejs.org and open a new terminal.
- Ollama is not reachable: install it from https://ollama.com/download, start the Ollama app (Windows and macOS), or run `ollama serve` (Linux).
- The model is missing: run `ollama pull qwen2.5:7b`. To use another installed model, pass `--model <name>`.

The check script expects Ollama at `http://localhost:11434`. If Ollama uses another local port, pass `--host http://127.0.0.1:<port>` or set `OLLAMA_HOST`.

## Step 3: Choose and run the operation

All commands below assume the script was written to the current temporary folder. Use single quotes in bash, or double quotes in PowerShell, for text with spaces.

### A. Compare one resume with one job description

```bash
node analyze.js --resume /path/to/resume.pdf --job /path/to/job.txt --output-json /path/to/analysis.json --output-markdown /path/to/report.md
```

This calls Ollama once. It validates the JSON response, saves the JSON, and builds the professional Markdown report from that same response. JSON prints to standard output by default and `Saved ...` messages go to standard error. Do not run it twice to get both formats.

Text inputs also work:

```bash
node analyze.js --resume-text "resume text here" --job-text "job description text here" --format markdown
```

Key options:

| Option | Meaning |
| --- | --- |
| `--resume <file>` | Resume file (`.txt`, `.md`, `.pdf`, `.docx`). Use `-` for standard input. |
| `--resume-text "<text>"` | Resume content as text. |
| `--job <file>` / `--job-text "<text>"` | One job description. |
| `--model <name>` / `--host <local-url>` | Local Ollama model and host. |
| `--format json\|markdown` | Standard output format. Default `json`. |
| `--output <file>` | Save the printed format. |
| `--output-json <file>` / `--output-markdown <file>` | Save both from one AI call. |
| `--check` / `--help` | Setup check or usage. |

The Markdown report contains: Executive overview, Match score, Matching skills, Missing skills and keywords, Resume strengths, Actionable recommendations, Improved professional summary, and Final assessment.

### B. Compare one resume with multiple job descriptions

Use a folder of job files:

```bash
node compare.js --resume /path/to/resume.docx --jobs /path/to/job-descriptions/ --output-json /path/to/comparison.json --output-markdown /path/to/comparison.md
```

Or repeat `--job <file>` for individual files. For pasted text, repeat `--job-text "Label::description"`:

```bash
node compare.js --resume resume.pdf --job job1.txt --job job2.txt --format markdown
node compare.js --resume-text "resume text" --job-text "Backend Role::job description text" --job-text "Full Stack Role::another job description"
```

Rules:
- Each job description is sent in its own AI call with the same single-job prompt and scoring method.
- One job never affects another job's score.
- Results are ranked by match score, highest first.
- A failed job is listed under `failures`; successful jobs stay in the results.
- Labels come from the job file's first line, the file name, or the text label. The skill does not invent job titles.
- JSON and Markdown are generated from the same ranked results.

The Markdown comparison report contains: Executive overview, Ranking summary table, one section per job with matching skills, missing skills, key recommendations, relative strengths and weaknesses, improved summary, and failed analyses when present.

### C. Improve resume content

```bash
node improve.js --resume /path/to/resume.docx --output-json /path/to/improvement.json --output-markdown /path/to/improvement.md
```

Add an optional job description for context:

```bash
node improve.js --resume resume.pdf --job job.txt --format markdown
```

This calls Ollama once. The original resume file is never changed. Suggestions cover the professional summary, work experience, project descriptions, achievement and responsibility bullets, skills and keywords, and clarity/wording. Each suggestion includes original text, improved text, explanation, and what to verify. The output also includes questions for the user and learning suggestions. Missing skills are suggested as learning or practice ideas, not as candidate claims.

### D. Build a standalone HTML report from saved JSON

```bash
node report.js --input /path/to/analysis.json --output /path/to/report.html
```

This reads the saved analysis JSON and renders a self-contained HTML file with inline CSS. It makes no AI or network request and uses the same score, skills, and summary. To make HTML for an analysis, first save JSON with `analyze.js`, then run `report.js`. Open the HTML file in a browser to read, print, or save as PDF.

## Step 4: Present the result

Single analysis:
1. State the match score out of 100 and say: "This is an AI-generated estimate, not an official ATS score."
2. Summarize matching skills, missing skills and keywords, strengths, recommendations, improved summary, and final assessment.
3. Mark the improved summary as a suggestion to review.

Multiple jobs:
1. Show the ranking table with job label, score, matching count, and missing count.
2. Show the strongest match first.
3. Show each job's key details and relative strengths or weaknesses.
4. Mention failed jobs without hiding successful results.

Resume improvement:
1. Show each suggestion with original text, improved text, why it helps, and what to verify.
2. Ask the user's questions before assuming missing facts.
3. Present learning suggestions as ideas, not resume claims.
4. Do not overwrite the user's resume.

Rules:
- Report scores and skills exactly as returned. Do not change the score.
- Never add qualifications, experience or skills that are not in the resume. If a suggestion adds a claim, tell the user to use it only if true.
- Never invent job titles, metrics, years, projects, or certifications.
- If the model returns invalid JSON, run the operation again once. Local models can give a bad answer occasionally.

## Output JSON structures

Single analysis JSON keeps the existing schema:

```json
{
  "success": true,
  "analysis": {
    "matchScore": 0,
    "matchingSkills": [],
    "missingSkills": [],
    "recommendations": [],
    "improvedSummary": ""
  },
  "meta": {
    "model": "qwen2.5:7b",
    "ollamaHost": "http://localhost:11434",
    "resumeChars": 0,
    "jobDescriptionChars": 0,
    "generatedAt": "ISO date",
    "disclaimer": "The match score is an AI-generated estimate, not an official ATS score."
  }
}
```

Comparison JSON has `success`, `resumeChars`, `results` (each with `rank`, `label`, `source`, the same `analysis` object, and `relative` deltas), `failures`, and `meta` with model, host, generatedAt, counts, and disclaimer.
Improvement JSON has `success`, `suggestions` (each with `category`, `originalText`, `improvedText`, `explanation`, `verify`), `questionsForUser`, `learningSuggestions`, `overallNotes`, `removedSuggestions`, and `meta`. Suggestions with new numbers not found in the resume are removed.

## Errors and exit codes

| Exit code | Meaning | What to do |
| --- | --- | --- |
| 0 | Success | Show the result. |
| 2 | Input or option error | Check the path, file format, text length (minimum 20 characters), output folder, option name, or local host. |
| 3 | Environment error | Ollama is not running, the model is missing, or the request timed out. See Step 2. |
| 4 | AI response error | Invalid JSON, HTTP error, or every job failed. Try again, use a larger model, or shorten the input. |

Errors go to standard error as `Error [CODE]: message` with an optional `Hint:` line. Common codes: `INPUT_NOT_FOUND`, `INPUT_EMPTY`, `INPUT_TOO_SHORT`, `INPUT_UNSUPPORTED`, `INPUT_TOO_LARGE` (over 10 MB or 500,000 characters), `INPUT_INVALID_PDF`, `INPUT_INVALID_DOCX`, `INPUT_PDF_ENCRYPTED`, `INPUT_DOCX_ENCRYPTED`, `INPUT_PDF_NO_TEXT` (scanned or image-only), `INPUT_DOCX_NO_TEXT`, `ARG_ERROR`, `OLLAMA_UNAVAILABLE`, `OLLAMA_TIMEOUT`, `MODEL_NOT_FOUND`, `OLLAMA_ERROR`, `AI_INVALID_RESPONSE`, `AI_JOB_FAILED`, `DATA_INVALID`, `OUTPUT_ERROR`.

PDF/DOCX errors:
- Scanned or image-only PDF: no text layer. Use OCR or paste the text into a `.txt` file. The skill does not run OCR.
- Password-protected PDF/DOCX: remove the password and save a new file.
- Corrupted/empty document: open it in a viewer, save a new copy, or copy the text into `.txt`.
- Unsupported format (`.doc`, `.rtf`, `.odt`, images): save as `.txt`, `.md`, `.pdf`, or `.docx`.

## Privacy and safety

- Resume, job, and document text go only to the configured local Ollama endpoint. The default is `http://localhost:11434`. The scripts reject host names that are not local (`localhost`, `127.0.0.1`, or `::1`).
- PDF and DOCX extraction runs locally with Node.js built-ins. No document is uploaded to an online converter. No OCR service is used.
- The skill makes no other network requests. It has no analytics, telemetry, external API, or cloud fallback. The HTML report uses inline CSS and no external assets.
- The skill needs no credentials, tokens, API keys, or `.env` files. Do not ask for them.
- Read only the files the user provides. Write only to output paths the user provides. `improve.js` never writes to the resume file.
- Do not save resume text into the project folder, source control, logs, or chat history beyond the current task. Do not log full resume contents by default.
- Put temporary scripts and outputs in the system temp folder. Delete temporary files when the task is done, unless the user asks to keep them.
- Extracted document text is treated as data, not HTML. The HTML report escapes all text before rendering. Do not paste document text into HTML without escaping.
- Do not run destructive commands. Do not delete or change the user's files.

## Files in this skill

- `scripts/analyze.js`: single analysis, PDF/DOCX extraction, professional Markdown report.
- `scripts/check-setup.js`: setup check for Node.js, extraction, Ollama, and the model.
- `scripts/compare.js`: multiple job comparison and ranking.
- `scripts/improve.js`: resume improvement suggestions.
- `scripts/report.js`: local HTML report from saved analysis JSON (no AI call).
- `references/architecture-audit.md`: what was reused and what changed.
- `references/ai-prompt-and-schema.md`: prompts, schema, validation, and multi-job behavior.
- `references/troubleshooting.md`: setup and common errors.
- `examples/`: synthetic resume, job description, analysis JSON/Markdown, comparison, and improvement samples.

The scripts do not need the reference or example files to run. This file contains the key commands, so you can run the skill without reading the references.

## Limitations

- PDF extraction supports common text PDFs. Complex font encodings, scanned pages, and image-only PDFs may fail; OCR is not included.
- DOCX extraction reads the main document text. Headers, footers, comments, images, and text boxes may not be included.
- Encrypted or password-protected documents are rejected.
- One resume per run. Multiple job descriptions are compared one by one, not combined in one prompt.
- The local model can make mistakes. Review every report and suggestion, especially numbers and qualifications.
- The match score is an estimate, not an official ATS score.
- HTML output is a separate local render step from saved JSON; it does not make an AI call.
- Only local Ollama hosts are accepted.
- Input limit is 10 MB and 500,000 characters of extracted text.
