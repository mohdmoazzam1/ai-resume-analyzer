# Architecture Audit: AI Resume Analyzer to Agensi Skill

This audit describes the repository before any skill code was added.
It is based on direct reading of every file in the repository.

## 1. Existing repository structure

```text
ai-resume-analyzer/
  config/database.js             Sequelize PostgreSQL connection
  src/app.js                     Express app, Helmet, CORS, rate limit, routes
  src/server.js                  Starts server after sequelize.sync()
  src/controllers/
    authController.js            Register and login, bcrypt, JWT sign
    resumeController.js          CRUD on stored resumes (per user)
    analysisController.js        Loads resume by ID + userId, calls AI service, stores analysis
  src/middleware/
    authMiddleware.js            Verifies Bearer JWT
    authValidation.js            express-validator rules for register/login
    resumeValidation.js          title required; content required, min 20 chars
    analysisValidation.js        resumeId positive integer; jobDescription required, min 20 chars
  src/models/
    user.js, resume.js, analysis.js, index.js   Sequelize models and relations
  src/routes/
    authRoutes.js, resumeRoutes.js, analysisRoutes.js
  src/services/aiService.js      Ollama call, prompt, JSON parse
  tests/
    health.test.js               API health response
    auth.test.js                 Register, login, validation, duplicate email
    resume.test.js               Resume CRUD, validation, auth protection
    analysis.test.js             Analysis validation, auth, 404, AI analysis, read back
  .env.example                   PORT, DB_*, JWT_SECRET
  package.json                   Dependencies and `jest --runInBand`
  README.md                      Full API and setup docs
```

## 2. Existing functionality

- Express 5 REST API with health check at `GET /api/health`.
- User registration and login with bcrypt hashing and JWT (1 hour expiry).
- Resume CRUD stored in PostgreSQL through Sequelize. Each resume has `title` and `content` (plain text).
- Analysis endpoint `POST /api/analyses`:
  - Requires JWT.
  - Validates `resumeId` (positive integer) and `jobDescription` (at least 20 chars).
  - Loads the resume by `id` and `userId`.
  - Calls `aiService.analyzeResume(resume.content, jobDescription)`.
  - Stores the result in the `Analyses` table and returns it.
- `GET /api/analyses` and `GET /api/analyses/:id` return stored analyses for the logged-in user.
- Security middleware in `src/app.js`: Helmet, CORS, JSON body limit 1 MB, rate limit 100 requests per 15 minutes.
- Tests use Jest and Supertest. The analysis test calls the real AI service, so it needs PostgreSQL, Ollama and the model.

## 3. The AI service in detail (`src/services/aiService.js`)

The whole file is 54 lines. It does four things:

1. Defines fixed values: `OLLAMA_URL = "http://localhost:11434/api/generate"` and `MODEL_NAME = "qwen2.5:7b"`.
2. Builds a prompt that asks the model to compare the resume with the job description and return JSON with exactly five fields:
   - `matchScore` (integer 0 to 100)
   - `matchingSkills` (array)
   - `missingSkills` (array)
   - `recommendations` (array)
   - `improvedSummary` (string)
3. Sends a POST with Axios: `{ model, prompt, stream: false, format: "json" }`.
4. Returns `JSON.parse(response.data.response)`. On any error it throws a generic Error with `statusCode = 503` and the message "AI service is currently unavailable".

Observations:

- The service has **no dependency** on Express, Sequelize, JWT, PostgreSQL or any model. It imports only `axios`.
- It has **no response validation**. If the model returns malformed JSON or missing fields, the error becomes a 503 in the controller.
- It has **no model availability check** and **no request timeout**.
- `src/controllers/analysisController.js` adds the database save and the HTTP response. It does not change the score or the prompt.
- The controller saves `aiResult.matchScore`, `matchingSkills`, `missingSkills`, `recommendations` and `improvedSummary` directly. The response schema is therefore exactly the five fields above.

## 4. Exact current prompt and response schema

The prompt text is kept in the skill in `scripts/analyze.js` (`buildPrompt`).
It comes from `src/services/aiService.js` without changes to the scoring rules, with one added anti-fabrication rule and a tighter `improvedSummary` rule:

```text
- improvedSummary must be a concise professional resume summary that uses only skills, experience, and facts stated in the resume. Do not copy skills, duties, or requirements from the job description into improvedSummary unless the resume states them.
- Never invent or fabricate qualifications, experience, or skills that are not present in the resume.
```

These rules are added because the skill must not fabricate qualifications.
No scoring rule, matching or missing skills rule, or output field was changed.

The response schema is unchanged:

```json
{
  "matchScore": 0,
  "matchingSkills": [],
  "missingSkills": [],
  "recommendations": [],
  "improvedSummary": ""
}
```

The request body to Ollama is unchanged: `model`, `prompt`, `stream: false`, `format: "json"`.

## 5. Reusable modules

| Source | What is reused | How |
| --- | --- | --- |
| `src/services/aiService.js` | Prompt text, Ollama URL and endpoint, model name, request body, response fields | Copied into `scripts/analyze.js` and adapted to built-in `fetch` with a timeout |
| `src/middleware/resumeValidation.js` | Minimum resume length of 20 characters | Copied into `validateInputs` |
| `src/middleware/analysisValidation.js` | Minimum job description length of 20 characters | Copied into `validateInputs` |
| `src/controllers/analysisController.js` | Field list passed to the result | Kept as the five analysis fields |

The original application files are not modified.

## 6. Dependencies

Original application dependencies:

| Package | Used by | Needed by the skill? |
| --- | --- | --- |
| axios | `aiService.js` | No. The skill uses Node.js built-in `fetch`. |
| express, helmet, cors, express-rate-limit | API server | No. |
| express-validator | Request validation | No. Length checks are in the script. |
| sequelize, pg, pg-hstore | Database models | No. |
| bcrypt, jsonwebtoken, dotenv | Auth and config | No. |
| openai | Not used in any current source file | No. |
| jest, supertest (dev) | Existing tests | No. Skill tests use `node --test`. |

Skill runtime dependencies: **none**. It needs Node.js 18+ and a running Ollama instance.

## 7. Features that need adaptation

| Original behavior | Adaptation in the skill |
| --- | --- |
| Resume fetched from PostgreSQL by `resumeId` | Resume read from a local text file or text argument |
| Job description from JSON request body | Job description from a local text file or text argument |
| JWT authentication | Removed. The skill runs locally for one user. |
| Express controller returns HTTP status | Script prints JSON or Markdown and sets an exit code |
| Axios POST without timeout | Built-in `fetch` with a 180 second timeout |
| Generic 503 on any AI error | Separate errors for input, Ollama connection, timeout, missing model, bad JSON and schema errors |
| Stored analysis in PostgreSQL | No storage. Save JSON, Markdown, or both with `--output-json`, `--output-markdown`, or `--output`. |
| No model check | `/api/tags` check before the analysis |
| No response validation | Type, range and array checks on the model output |
| Hardcoded URL and model | Defaults stay the same; model changes with `--model` or `OLLAMA_MODEL`. Host changes with `--host` or `OLLAMA_HOST`, local addresses only. |

## 8. Missing capabilities in the original repository

These were checked and are **not** present in the repository, despite what the README "Future improvements" list shows:

- No PDF upload or PDF text extraction.
- No DOCX upload or DOCX text extraction.
- No resume file parsing of any kind. Resumes are plain text strings in the database.
- No multi-job comparison.
- No section rewriting.
- No advanced ATS analysis or keyword-frequency scoring.
- No streaming output and no retry logic.
- The `openai` package is listed in `package.json` but is not imported anywhere.

The original application still does not include these capabilities and is not modified. The skill adds them as separate standalone features: local PDF/DOCX extraction (no OCR), multi-job comparison, a resume improvement assistant, professional Markdown reports, and a local HTML report renderer. See section 11.

## 9. Standalone architecture

```text
AI Agent
   |
   |  reads SKILL.md
   v
Temporary script file (one standalone script written unchanged)
   |
   |  --resume file -> local TXT / PDF / DOCX extraction (TXT/MD or built-in)
   |  checks: input length/size, Ollama /api/tags, model present
   v
Single analysis: analyze.js
Multi-job:        compare.js (one independent prompt + call per job, ranked)
Improvement:      improve.js (one prompt + call, factual suggestions only)
   |
   v
POST http://localhost:11434/api/generate
   |
   v
Qwen 2.5 7B (local Ollama)
   |
   |  JSON validation
   v
Structured JSON and/or professional Markdown -> shown to the buyer or saved
   |
   |  saved analysis JSON -> report.js (local, no AI/network)
   v
Self-contained HTML report
```

Design choices:

- Each script is self-contained because Agensi runs scripts alone from a temporary file and they cannot read sibling files. Prompts, extraction, schema checks, and report formats are inside each script.
- Only Node.js built-ins are used, so no `npm install` and no `node_modules` are needed.
- `scripts/check-setup.js` tells the buyer how to fix missing Node.js, Ollama or model, and reports that PDF/DOCX extraction is built in.
- Scripts stay below the 20 KB guideline. Readable development sources are in `src/`; shipped scripts in `scripts/` are minified standalone builds generated with Terser. `src/` and `tests/` are not in the release ZIP.
- No secrets, `.env` files, credentials, `.git` data, document binaries, or application files are included.

## 10. Verification notes for the audit

- Every file listed in `package.json` and `README.md` was read.
- The repository has no other services, routes or helpers.
- The existing Jest suite needs PostgreSQL and a running Ollama model. It is not changed by this work.

## 11. Enhancement release (v1.1)

All four requested enhancements were added inside `agensi-skill/` without changing the original application.

| Feature | Implementation |
| --- | --- |
| Professional reports | `analyze.js` renders an eight-section Markdown report from the validated analysis object. JSON and Markdown come from one AI call. The existing five-field schema is unchanged. |
| Standalone HTML report | `report.js` reads saved analysis JSON and renders self-contained HTML with inline CSS, no external assets, no network code, and HTML escaping. `--input` / `--output`; no AI call. |
| PDF/DOCX support | Local extraction inside `analyze.js`, `compare.js`, and `improve.js`: file extension detection, DOCX ZIP/XML parsing with `zlib.inflateRawSync`, PDF stream scanning with `zlib.inflateSync` for `FlateDecode`, text-operator parsing, `/Encrypt` and image-only detection. Clear error codes for corrupt, empty, encrypted, unsupported, and scanned documents. Limits: 10 MB per file and 500,000 characters; no silent truncation. No OCR. |
| Multiple job comparisons | `compare.js` accepts `--jobs <folder>`, repeated `--job <file>`, and repeated `--job-text "Label::text"`. Each job uses the same single-job prompt in its own AI call. No history is shared. Results are ranked by score, with relative deltas and per-job failure isolation. JSON + Markdown from the same results. |
| Resume improvement assistant | `improve.js` uses a dedicated prompt with strict anti-fabrication rules covering work experience, years, projects/qualifications, technologies, and numeric achievements. Returns suggestions with original text, improved text, explanation, and verification; plus questions, learning suggestions, and notes. A numeric-token check removes suggestions that add numbers not in the resume. Never writes to the resume. |

Dependency decision: `pdf-parse`, `pdfjs-dist`, and `mammoth` were evaluated and rejected to keep the standalone, no-install package. Sizes and licenses are recorded in `README.md`. Runtime dependencies remain **none**.

Privacy: extraction and report rendering run locally. Only the local Ollama endpoint is contacted. Document text is not logged or uploaded. HTML escaping prevents extracted/model text from becoming active markup.

Security: ZIP and PDF parsing run on in-memory buffers with size limits. Malformed files return errors instead of crashing. HTML output escapes `&`, `<`, `>`, `"`, and `'`. Scripts read only `OLLAMA_HOST` and `OLLAMA_MODEL`.

Tests: the suite uses `node --test` with a local mock Ollama server and generated PDF/DOCX fixtures. It covers extraction variants and errors, report sections and HTML escaping, multi-job ranking/isolation/partial failure, improvement prompt rules and numeric filtering, backward-compatible single-job behavior, script size/dependency/security checks, and release ZIP root layout.
