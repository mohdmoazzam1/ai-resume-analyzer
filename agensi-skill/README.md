# AI Resume Analyzer Skill

A standalone AI Agent Skill for Agensi. It compares a resume with one or more job descriptions on the buyer's machine and returns a match score, matching skills, missing skills, recommendations, and an improved professional summary. It can also rank several jobs, suggest optional resume rewrites, and render a self-contained HTML report.

The skill runs on a local Ollama model (`qwen2.5:7b` by default). It needs no Express server, no PostgreSQL database, no user account, no token, no API key, and no npm packages.

## Contents

```text
agensi-skill/
  SKILL.md                        Skill instructions and frontmatter
  README.md                       This file
  package.json                    Test scripts only, no runtime dependencies
  scripts/
    analyze.js                    Single analysis, PDF/DOCX extraction, Markdown report
    check-setup.js                Setup check for Node.js, extraction, Ollama and the model
    compare.js                    Multiple job comparison and ranking
    improve.js                    Resume improvement suggestions
    report.js                     Local HTML report from saved analysis JSON (no AI call)
  references/
    architecture-audit.md         Audit of the original repository and the adaptation
    ai-prompt-and-schema.md       Prompts, schemas, validation and multi-job behavior
    troubleshooting.md            Setup steps and common errors
  examples/
    sample-resume.txt
    sample-job-description.txt
    sample-job-nodejs.txt
    sample-job-fullstack.txt
    sample-analysis.json
    sample-report.md
    sample-comparison.json
    sample-comparison.md
    sample-improvement.json
    sample-improvement.md
  tests/
    helpers.js                    PDF/DOCX fixture builders and mock server helper
    analyze.test.js               Unit, extraction and CLI tests with a mock Ollama server
    report.test.js                HTML report and escaping tests
    compare.test.js               Multi-job ranking, isolation and partial-failure tests
    improve.test.js               Improvement prompt, filtering and CLI tests
    check-setup.test.js           Setup check tests
    packaging.test.js             Package structure, security scan and ZIP tests
```

`tests/` is for development only and is not included in the release ZIP. The readable sources are in `src/` (development only); the shipped scripts in `scripts/` are the standalone builds.

## Features

- **Single job analysis:** the existing prompt, scoring method, five-field JSON schema, and one-call JSON + Markdown output.
- **Professional Markdown report:** Executive overview, Match score, Matching skills, Missing skills and keywords, Resume strengths, Actionable recommendations, Improved professional summary, and Final assessment. The report includes a text score bar.
- **Standalone HTML report:** `report.js` turns a saved analysis JSON into one self-contained HTML file with inline CSS, no CDN, and no AI call. Open it in a browser to print or save as PDF. All text is HTML-escaped.
- **PDF and DOCX resumes:** `.txt`, `.md`, `.pdf`, and `.docx` inputs are detected by file extension and extracted locally. Job descriptions remain plain text (`.txt`, `.md`, or pasted text).
- **Multiple job comparisons:** analyze one resume against several job descriptions. Each job gets its own AI call, the same scoring method, and its own result. Results are ranked by score. A failed job does not remove successful results.
- **Resume improvement assistant:** optional suggestions for summary, work experience, project descriptions, bullets, skills/keywords, and clarity. Each suggestion includes original text, improved text, explanation, and what to verify. The original resume is never changed.
- **Privacy:** all processing stays on the machine. Only local Ollama hosts are accepted.

## Requirements

- Node.js 18 or newer (uses the built-in `fetch`, `zlib`, and other built-ins)
- Ollama, running locally (`localhost`, `127.0.0.1`, or `::1` only)
- Model `qwen2.5:7b` (or another Ollama chat model, selected with `--model`)

No npm packages are needed. PDF and DOCX extraction is built in. OCR is not included.

## Installation

### 1. Install Node.js 18+

- Windows: install from https://nodejs.org or run `winget install OpenJS.NodeJS.LTS`
- macOS: install from https://nodejs.org or run `brew install node`
- Linux: install from https://nodejs.org or use your package manager, for example `sudo apt install nodejs npm`

Check the version:

```bash
node --version
```

### 2. Install and start Ollama

- Windows: install from https://ollama.com/download, then start "Ollama" from the Start menu
- macOS: install from https://ollama.com/download, then open the Ollama app
- Linux: follow the steps at https://ollama.com/download/linux, then run `ollama serve` if it is not started automatically

Check that Ollama answers:

```bash
curl http://localhost:11434/api/tags
```

### 3. Download the model

```bash
ollama pull qwen2.5:7b
```

Check the setup with the skill script:

```bash
node scripts/check-setup.js
```

A successful check prints `OK` lines for Node.js, npm dependencies (none), built-in document extraction, Ollama, and the model, then exits with code 0. If a line starts with `FAIL`, the next line starts with `FIX` and tells you what to do.

## How to Analyze a PDF or DOCX Resume

This is the full workflow for a beginner on Windows PowerShell. Run every command from the `agensi-skill` folder (the folder that contains `scripts`).

### Step 1 – Prepare your files

Put your resume and job description in one folder you can reach easily, for example `C:\resume-work`.

Supported resume formats:

- PDF (`.pdf`)
- DOCX (`.docx`)
- TXT (`.txt`)
- MD (`.md`)

The job description must be a plain-text file (`.txt` or `.md`), or pasted text with `--job-text`.

Supported files in that folder:

```text
C:\resume-work\resume.pdf
C:\resume-work\resume.docx
C:\resume-work\job.txt
```

Limits and rules:

- Each input file must be 10 MB or smaller.
- Extracted text must be 500,000 characters or smaller. The skill does not silently cut off text. Larger inputs get a clear error.
- PDF and DOCX text is extracted locally with Node.js built-ins. No document is uploaded to any external service.
- Scanned or image-only PDFs have no text layer. The skill does not run OCR. See "Scanned or image-only PDFs" below.

### Step 2 – Check prerequisites

Open PowerShell in the `agensi-skill` folder and run:

```powershell
node scripts/check-setup.js
```

A successful result shows lines like:

```text
OK   Node.js 18+: Node.js v24.10.0
OK   npm dependencies: None needed. The skill uses only Node.js built-in modules.
OK   Document extraction: Built-in PDF and DOCX text extraction is available (no OCR).
OK   Ollama server: Ollama is running at http://localhost:11434
OK   Model qwen2.5:7b: Model qwen2.5:7b is installed.

Setup is complete. You can analyze resumes now.
```

If a line says `FAIL`, read the `FIX` line below it:

- **Node.js missing or older than 18:** install it from https://nodejs.org (LTS), then open a new PowerShell window. On Windows you can also run `winget install OpenJS.NodeJS.LTS`.
- **Ollama not reachable:** install it from https://ollama.com/download, then start the Ollama app. On Linux run `ollama serve`.
- **Model missing:** run `ollama pull qwen2.5:7b`.

### Step 3 – Start Ollama and download the model if needed

Ollama must be running before any analysis. On Windows and macOS, start the Ollama app from the Start menu or Applications folder. Check that it answers:

```powershell
curl http://localhost:11434/api/tags
```

If the model is not installed, download it once:

```powershell
ollama pull qwen2.5:7b
```

Check installed models:

```powershell
ollama list
```

### Step 4 – Analyze a PDF resume

```powershell
node scripts/analyze.js --resume C:\resume-work\resume.pdf --job C:\resume-work\job.txt
```

The JSON result prints to the terminal. Text extraction runs locally in the script. If the PDF is scanned or image-only, the script stops with `Error [INPUT_PDF_NO_TEXT]` and a hint. It does not guess or upload the file.

### Step 5 – Analyze a DOCX resume

```powershell
node scripts/analyze.js --resume C:\resume-work\resume.docx --job C:\resume-work\job.txt
```

The DOCX is read locally from `word/document.xml`. Some content, such as headers, footers, images, and text boxes, may not be extracted. See Known limitations.

### Step 6 – Generate both JSON and Markdown reports

The analysis command can save both formats from one AI call:

```powershell
node scripts/analyze.js --resume C:\resume-work\resume.pdf --job C:\resume-work\job.txt --output-json C:\resume-work\analysis.json --output-markdown C:\resume-work\report.md
```

The same flags work for a DOCX resume:

```powershell
node scripts/analyze.js --resume C:\resume-work\resume.docx --job C:\resume-work\job.txt --output-json C:\resume-work\analysis.json --output-markdown C:\resume-work\report.md
```

Ollama is called once. The script validates the JSON response, saves the JSON, and builds the Markdown report from the same response. It prints `Saved ...` messages to standard error.

The Markdown report has these sections: Executive overview, Match score, Matching skills, Missing skills and keywords, Resume strengths, Actionable recommendations, Improved professional summary, and Final assessment.

### Step 7 – Generate an HTML report

The HTML step reads the saved analysis JSON and does not call AI:

```powershell
node scripts/report.js --input C:\resume-work\analysis.json --output C:\resume-work\report.html
```

Open the HTML file in a browser to read it. Use Print and Save as PDF if you need a PDF copy. The HTML file is self-contained with inline CSS and no scripts or external assets.

### Where files are saved and how to open them

All output files are saved to the paths you pass after `--output-json`, `--output-markdown`, `--output`, or `--output`. If you pass only a file name such as `report.md`, the file is saved in the current folder. Parent folders must already exist; otherwise you get `Error [OUTPUT_ERROR]`.

- Open `report.md` in any Markdown viewer, text editor, or code editor with Markdown preview.
- Open `report.html` in any browser (double-click it in File Explorer).

### Scanned or image-only PDFs

A scanned PDF is a picture of text, not real text. The skill does not include OCR. The script stops with `Error [INPUT_PDF_NO_TEXT]`. To continue:

1. Open the PDF, select the text, and paste it into `resume.txt`, or
2. Run OCR with a local tool you already have, save the text as `resume.txt`, or
3. Export the resume as `.docx` or `.txt` from the original editor.

## Usage

Note: the PowerShell examples above use Windows paths. In other shells, replace backslashes with forward slashes, for example `node scripts/analyze.js --resume /path/to/resume.pdf --job /path/to/job.txt`.

### Analyze one resume against one job

```bash
node scripts/analyze.js --resume resume.pdf --job job.txt
node scripts/analyze.js --resume resume.docx --job job.txt --output-json analysis.json --output-markdown report.md
node scripts/analyze.js --resume resume.txt --job job.txt --format markdown
node scripts/analyze.js --resume-text "resume text" --job-text "job description text"
```

`--output-json` and `--output-markdown` save both formats from one AI call. The script calls Ollama once, validates the JSON response, and builds the Markdown report from that same response. JSON prints to standard output by default. Save messages go to standard error.

Save one format to a file:

```bash
node scripts/analyze.js --resume resume.txt --job job.txt --output analysis.json
node scripts/analyze.js --resume resume.txt --job job.txt --format markdown --output report.md
```

`analyze.js` options:

| Option | Meaning |
| --- | --- |
| `--resume <file>` | Resume file (`.txt`, `.md`, `.pdf`, `.docx`). Use `-` for standard input. |
| `--resume-text "<text>"` | Resume text. Use instead of `--resume`. |
| `--job <file>` | Job description file (`.txt` or `.md`). Use `-` for standard input. |
| `--job-text "<text>"` | Job description text. Use instead of `--job`. |
| `--format json\|markdown` | Format printed to standard output. Default `json`. |
| `--output <file>` | Save the printed format to a file. Do not combine with `--output-json` or `--output-markdown`. |
| `--output-json <file>` | Save the JSON result. |
| `--output-markdown <file>` | Save the Markdown report from the same AI call. |
| `--model <name>` | Ollama model. Default `qwen2.5:7b` (or `OLLAMA_MODEL`). |
| `--host <local-url>` | Local Ollama host. Default `http://localhost:11434` (or `OLLAMA_HOST`). |
| `--check` | Run the setup check instead of an analysis. |
| `--help` | Show usage. |

### Compare one resume against multiple jobs

```bash
node scripts/compare.js --resume resume.pdf --jobs ./job-descriptions/
node scripts/compare.js --resume resume.docx --job job1.txt --job job2.txt --format markdown
node scripts/compare.js --resume-text "resume text" --job-text "Backend Role::job description text" --job-text "Full Stack Role::another job description"
node scripts/compare.js --resume resume.pdf --jobs ./job-descriptions/ --output-json comparison.json --output-markdown comparison.md
```

- `--jobs <folder>` reads `.txt` and `.md` files from the folder in sorted order.
- Repeat `--job <file>` for individual job files.
- Repeat `--job-text "Label::description"` for pasted job descriptions.
- Each job is analyzed in its own AI call with the same single-job prompt. One job never affects another job's score.
- Results are ranked by score, highest first. Failed jobs go to `failures`; successful jobs stay in `results`.
- Labels come from the job file's first line (when it is 2–100 characters), the file name, or the text label. The skill does not invent titles.
- JSON and Markdown are generated from the same ranked results.

`compare.js` options:

| Option | Meaning |
| --- | --- |
| `--resume <file>` / `--resume-text "<text>"` | Resume once (`.txt`, `.md`, `.pdf`, `.docx`). |
| `--job <file>` | One job file. Repeat for more files. |
| `--jobs <folder>` | Read `.txt` and `.md` files from a folder, in sorted order. Subfolders are not searched. |
| `--job-text "Label::text"` | One pasted job with a label. Repeat for more jobs. |
| `--format json\|markdown` | Format printed to standard output. Default `json`. |
| `--output <file>` | Save the printed format to a file. |
| `--output-json <file>` / `--output-markdown <file>` | Save both formats from the same ranked results. |
| `--model <name>` / `--host <local-url>` | Local Ollama model and host. |
| `--help` | Show usage. |

### Suggest resume improvements

```bash
node scripts/improve.js --resume resume.docx
node scripts/improve.js --resume resume.pdf --job job.txt --format markdown
node scripts/improve.js --resume resume.txt --output-json improvement.json --output-markdown improvement.md
```

Suggestions cover the professional summary, work experience, project descriptions, achievement and responsibility bullets, skills and keywords, and clarity/wording. Each suggestion includes `originalText`, `improvedText`, `explanation`, and `verify`. The output also includes `questionsForUser`, `learningSuggestions`, and `overallNotes`. The original resume is never written to. A suggestion that adds a number not found in the resume text is removed and reported in `removedSuggestions`. Missing skills from the job description become learning suggestions, not resume claims.

`improve.js` options:

| Option | Meaning |
| --- | --- |
| `--resume <file>` / `--resume-text "<text>"` | Resume once (`.txt`, `.md`, `.pdf`, `.docx`). |
| `--job <file>` / `--job-text "<text>"` | Optional job description for context. |
| `--format json\|markdown` | Format printed to standard output. Default `json`. |
| `--output <file>` | Save the printed format to a file. |
| `--output-json <file>` / `--output-markdown <file>` | Save both formats from one AI call. |
| `--model <name>` / `--host <local-url>` | Local Ollama model and host. |
| `--help` | Show usage. |

### Build an HTML report from saved JSON

```bash
node scripts/report.js --input analysis.json --output report.html
```

This reads the saved analysis JSON and renders self-contained HTML. It makes no AI or network call and uses the same score, skills, and summary. To create HTML, save the analysis JSON first with `analyze.js`, then run `report.js`. Open `report.html` in a browser to print or save as PDF.

`report.js` options:

| Option | Meaning |
| --- | --- |
| `--input <analysis.json>` | Analysis JSON saved by `analyze.js --output-json`. Use `-` for standard input. |
| `--output <report.html>` | Output HTML file. Prints to standard output when omitted. |
| `--help` | Show usage. |

### Use another model or local host

```bash
node scripts/analyze.js --resume resume.txt --job job.txt --model qwen2.5:14b
node scripts/analyze.js --resume resume.txt --job job.txt --host http://127.0.0.1:11434
```

The `--host` option and `OLLAMA_HOST` accept only local addresses. Remote hosts are rejected so resume text stays on the machine. Environment variables `OLLAMA_MODEL` and `OLLAMA_HOST` set the model and host.

## Input formats

| Input | Formats |
| --- | --- |
| Resume | `.txt`, `.md`, `.pdf`, `.docx`, standard input with `-`, or `--resume-text` |
| Job description | `.txt`, `.md`, `--job`, `--job-text`, or a folder of `.txt`/`.md` files with `--jobs` |

- File type is detected by extension (case-insensitive).
- PDF and DOCX text is extracted locally with Node.js built-ins. No document is uploaded.
- Limits: 10 MB per file and 500,000 characters of extracted text. Larger inputs get a clear error instead of silent truncation.
- Clear errors are returned for corrupted, empty, unsupported, encrypted/password-protected, and scanned/image-only documents. A scanned PDF gets an OCR guidance message; OCR is not included.

### PDF and DOCX extraction dependencies

No third-party extraction package is used. The skill ships each script as one standalone file and has no `node_modules` or install step, so the built-in extractors keep the package small and offline.

Libraries evaluated before choosing built-ins:

| Package | License | Unpacked install size | Result |
| --- | --- | --- | --- |
| `pdf-parse` | Apache-2.0 | about 21 MB | Not used. Adds dependencies and does not fit the standalone single-script package. |
| `pdfjs-dist` | Apache-2.0 | about 37 MB | Not used. Too large for the package and still needs worker setup. |
| `mammoth` | BSD-2-Clause | about 1.7 MB | Not used. Adds a dependency chain for a simple text extraction task. |

Built-in support covers common text PDFs (including `FlateDecode` streams), scanned/image-only detection, `/Encrypt` detection, and standard `.docx` WordprocessingML text. OCR is not a dependency.

If built-in extraction cannot read a document, convert it to text as a fallback. See `references/troubleshooting.md`.

## Output

Single analysis JSON keeps the existing schema:

```json
{
  "success": true,
  "analysis": {
    "matchScore": 85,
    "matchingSkills": ["Node.js"],
    "missingSkills": ["Docker"],
    "recommendations": ["..."],
    "improvedSummary": "..."
  },
  "meta": {
    "model": "qwen2.5:7b",
    "ollamaHost": "http://localhost:11434",
    "resumeChars": 120,
    "jobDescriptionChars": 200,
    "generatedAt": "2026-01-01T00:00:00.000Z",
    "disclaimer": "The match score is an AI-generated estimate, not an official ATS score."
  }
}
```

Comparison JSON adds `resumeChars`, ranked `results` (with `rank`, `label`, `source`, the same `analysis` object, and `relative` score/skill deltas), `failures`, and `meta` counts. Improvement JSON adds `suggestions`, `questionsForUser`, `learningSuggestions`, `overallNotes`, `removedSuggestions`, and `meta`.

The match score is an AI-generated estimate, not an official ATS score. The skill does not fabricate qualifications or experience.

## Exit codes

- `0`: success
- `2`: input or option error (including a non-local host)
- `3`: environment error (Ollama not running, model missing, timeout)
- `4`: AI response or data error (invalid JSON, HTTP error, invalid report data, or every job failed)

## Common errors and troubleshooting

Errors print to standard error as `Error [CODE]: message` with an optional `Hint:` line.

| Error code | Cause | Fix |
| --- | --- | --- |
| `OLLAMA_UNAVAILABLE` | Ollama is not running at the local host. | Start the Ollama app, or run `ollama serve`. |
| `MODEL_NOT_FOUND` | Model is not downloaded. | Run `ollama pull qwen2.5:7b`, or pass `--model <installed-model>`. |
| `OLLAMA_TIMEOUT` | Model load or analysis took longer than 180 seconds. | Wait for the model to load and try again, or use a smaller model. |
| `INPUT_PDF_NO_TEXT` | PDF is scanned or image-only. | Copy the text into `resume.txt`, run local OCR, or export as `.docx`/`.txt`. |
| `INPUT_INVALID_PDF` / `INPUT_INVALID_DOCX` | File is corrupted or not a valid document. | Open it in a viewer and save a new copy, or copy the text into `resume.txt`. |
| `INPUT_PDF_ENCRYPTED` / `INPUT_DOCX_ENCRYPTED` | File is password-protected or encrypted. | Remove the password and save a new copy. A `.doc` renamed to `.docx` also gives this error. |
| `INPUT_DOCX_NO_TEXT` | DOCX has no text in the main body. | Copy the text into `resume.txt`. |
| `INPUT_UNSUPPORTED` | Extension is not supported. | Save as `.txt`, `.md`, `.pdf`, or `.docx`. |
| `INPUT_TOO_LARGE` / `INPUT_TOO_SHORT` | Input is over 10 MB or 500,000 characters, or under 20 characters. | Shorten the file, or check that the document has selectable text. |
| `ARG_ERROR` | Unknown or conflicting option. | Run `node scripts/<script>.js --help`. |
| `AI_INVALID_RESPONSE` | Model returned invalid JSON. | Run again, or use a larger model with `--model`. |
| `DATA_INVALID` | Report input JSON is invalid. | Use the JSON saved by `analyze.js --output-json`. |
| `OUTPUT_ERROR` | Output path cannot be written. | Check that the folder exists and is writable. |

See `references/troubleshooting.md` for more detail and manual conversion fallbacks.

## Tests

Run the standalone skill tests from this folder:

```bash
node --test
```

The tests use a local mock Ollama server and synthetic resume and job description examples. They cover PDF/DOCX fixtures, report sections and HTML escaping, multi-job ranking and isolation, partial failures, improvement factuality filters, setup checks, package security, and the release ZIP layout. They do not need Ollama or a network connection.

## Packaging

To rebuild the release ZIP, stage only `SKILL.md`, `README.md`, `package.json`, `scripts/`, `references/`, and `examples/` at the ZIP root. Do not include `src/`, `tests/`, `dist/`, `node_modules/`, or temporary files.

The upload ZIP contains `SKILL.md`, `README.md`, `package.json`, `scripts/`, `references/` and `examples/` at the ZIP root. It does not contain an enclosing folder, `src/`, `tests/`, `node_modules/`, `.env` files, `.git`, or any document binaries.

## Known limitations

- PDF extraction supports common text PDFs. Complex font encodings, scanned pages, and image-only PDFs may fail. OCR is not included.
- DOCX extraction reads the main document body. Headers, footers, comments, images, and text boxes may not be included.
- Encrypted or password-protected documents are rejected.
- One resume per run. Multiple job descriptions are analyzed one by one, not combined in one prompt.
- Improvement suggestions are editable drafts. Review every fact, number, and claim before using them. The original resume is not modified.
- HTML is built from saved analysis JSON in a separate local step and does not make another AI call.
- The model runs locally. Speed and quality depend on the buyer's hardware and model.
- Only local Ollama hosts are accepted. Remote hosts are rejected to keep resume data local.
- Input limit is 10 MB per file and 500,000 characters of extracted text.
- Very long resumes can exceed the model context window.
