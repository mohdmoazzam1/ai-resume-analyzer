# AI Prompts and Response Schemas

This file documents the prompts and output contracts used by the skill scripts. Each script contains its own copy of its prompt because Agensi runs scripts from a temporary file.

## 1. Single-job analysis (`scripts/analyze.js`)

### Source

The prompt comes from `src/services/aiService.js` in the original repository. The scoring, matching, and missing-skill rules are unchanged. Two anti-fabrication rules are added at the end:

- `improvedSummary` must use only facts stated in the resume, not requirements copied from the job description.
- The model must never invent qualifications, experience, or skills.

### Prompt

```text
You are an AI Resume Analyzer.

Analyze the following resume against the provided job description.

RESUME:
<resume content>

JOB DESCRIPTION:
<job description>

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
```

### Ollama request

```http
POST http://localhost:11434/api/generate
Content-Type: application/json

{
  "model": "qwen2.5:7b",
  "prompt": "<prompt above>",
  "stream": false,
  "format": "json"
}
```

Defaults match the original service: host `http://localhost:11434`, model `qwen2.5:7b`. The timeout is 180 seconds. Only local hosts are accepted.

### Response schema

| Field | Type | Rule |
| --- | --- | --- |
| `matchScore` | number | Finite number from 0 to 100. Rounded to an integer. |
| `matchingSkills` | array of strings | Skills found in both the resume and the job description. |
| `missingSkills` | array of strings | Skills in the job description that are missing from the resume. |
| `recommendations` | array of strings | Practical suggestions for this job. |
| `improvedSummary` | string | Short professional summary based on the resume. |

### Validation

`validateAnalysis` checks:

- The value is a JSON object.
- `matchScore` is a finite number between 0 and 100, rounded with `Math.round`.
- `matchingSkills`, `missingSkills` and `recommendations` are arrays of text items. Empty items are removed.
- `improvedSummary` is text.

If a check fails, the script exits with code 4 and error code `AI_INVALID_RESPONSE`. If the model wraps JSON in text or code fences, the script extracts the first `{` to the last `}` before reporting an error.

### Single-call JSON and Markdown

The script calls Ollama once per run. It validates the model JSON, builds the result object, and renders the Markdown report from that same validated object.

- `--output-json <file>` saves the JSON result.
- `--output-markdown <file>` saves the Markdown report.
- `--output <file>` saves the format selected by `--format` (`json` or `markdown`).

When both `--output-json` and `--output-markdown` are given, both files come from one `POST /api/generate` call. The script does not call the model again to make the report.

### Markdown report sections

1. Executive overview
2. Match score
3. Matching skills
4. Missing skills and keywords
5. Resume strengths
6. Actionable recommendations
7. Improved professional summary
8. Final assessment

The report is built from the validated analysis object and a `meta` block. It adds presentation text (score band, progress bar, explanations) but does not change the score or skill lists.

### Scoring methodology note

The scoring rules in the prompt are the same as the original application. The skill does not add weights, keyword counts, or ATS rules. The match score is an AI-generated estimate, not an official ATS score.

## 2. Local PDF and DOCX extraction

Extraction runs before validation or any model call. No document leaves the machine.

- File type is detected by extension (`.txt`, `.md`, `.pdf`, `.docx`, case-insensitive).
- Limit: 10 MB per file. Aborting above the limit returns `INPUT_TOO_LARGE`.
- Extracted text is cleaned (control characters, whitespace) and limited to 500,000 characters. Text above the limit returns `INPUT_TOO_LARGE`; it is not silently cut.
- A resume must have at least 20 characters of extracted text.

### DOCX

- A `.docx` is a ZIP archive. The script reads the central directory and local headers with Node.js built-ins, then inflates deflated entries with `zlib.inflateRawSync`.
- Text comes from `word/document.xml`: paragraph ends become newlines, table cells become tabs, `<w:tab/>` becomes a tab, `<w:br/>`/`<w:br .../>` becomes a newline, XML entities are decoded, then tags are removed.
- A legacy `.doc` file (OLE compound header) or an encrypted ZIP entry returns `INPUT_DOCX_ENCRYPTED`.
- Missing/corrupt ZIP or XML returns `INPUT_INVALID_DOCX`; no meaningful text returns `INPUT_DOCX_NO_TEXT`.
- Headers, footers, comments, images, and text boxes are not read.

### PDF

- The script checks for `%PDF-` near the start. Missing it returns `INPUT_INVALID_PDF`.
- An `/Encrypt` marker returns `INPUT_PDF_ENCRYPTED`.
- It scans stream dictionaries, inflates `/FlateDecode` streams with `zlib.inflateSync` (fallback `inflateRawSync`), and reads text operators (`Tj`, `'`, `"`, `TJ`) plus text-positioning operators for line breaks.
- Literal strings, hex strings, UTF-16BE hex with BOM, and PDF escapes are decoded.
- If the PDF contains image XObjects but no selectable text, or has no extractable text, it returns `INPUT_PDF_NO_TEXT` with OCR guidance. OCR is not included.
- Unsupported stream filters and complex font encodings may yield no text; the user can convert locally or paste text.

## 3. Multiple job comparisons (`scripts/compare.js`)

`compare.js` does not combine job descriptions into one prompt. It collects jobs from `--jobs <folder>`, repeated `--job <file>`, and repeated `--job-text "Label::text"`.

For each job, it calls the same single-job workflow with the same prompt, the same model, and the same validation:

1. Validate the job text is not empty and has at least 20 characters.
2. Send `buildPrompt(resume, thisJob)` in its own `POST /api/generate` call.
3. Validate that job's response with `validateAnalysis`.

There is no shared chat history and no job text from other entries in the prompt. One job cannot change another job's score or skills.

Model availability (`/api/tags`) is checked once before the loop.

### Handling failures

- Each job runs in its own `try/catch`.
- A failed job goes to `failures` with `label`, `source`, and `error: { code, message, hint? }`.
- Successful jobs stay in `results`.
- If at least one job succeeds, `success` is `true` and exit code is `0` with the failures listed.
- If every job fails, `success` is `false` and exit code is `4`.

### Ranking and relative comparison

- Results are sorted by `analysis.matchScore` from highest to lowest. Ties keep input order.
- Each result gets `rank` starting at 1.
- Each result gets `relative`:
  - `scoreDeltaFromTop`: this score minus the top score.
  - `matchingSkillsDelta`: this matching count minus the top matching count.
  - `missingSkillsDelta`: this missing count minus the top missing count.

### Comparison output schema

```json
{
  "success": true,
  "resumeChars": 120,
  "results": [
    {
      "rank": 1,
      "label": "Node.js Developer",
      "source": "job-descriptions/node.txt",
      "analysis": {
        "matchScore": 88,
        "matchingSkills": [],
        "missingSkills": [],
        "recommendations": [],
        "improvedSummary": ""
      },
      "relative": {
        "scoreDeltaFromTop": 0,
        "matchingSkillsDelta": 0,
        "missingSkillsDelta": 0
      }
    }
  ],
  "failures": [
    {
      "label": "Broken Job",
      "source": "job-descriptions/broken.txt",
      "error": { "code": "AI_INVALID_RESPONSE", "message": "..." }
    }
  ],
  "meta": {
    "model": "qwen2.5:7b",
    "ollamaHost": "http://localhost:11434",
    "generatedAt": "2026-01-01T00:00:00.000Z",
    "jobCount": 2,
    "successCount": 1,
    "failureCount": 1,
    "disclaimer": "The match score is an AI-generated estimate, not an official ATS score."
  }
}
```

### Labels

The script uses the first non-empty line of the job text if it is 2–100 characters. Otherwise it uses the file name or the `--job-text` label. It does not ask the model for a job title and does not invent one.

### Comparison Markdown

Sections: Executive overview, Ranking summary table, one section per job (matching skills, missing skills, key recommendations, relative strengths and weaknesses, improved summary), and Failed analyses when present. JSON and Markdown come from the same result object; no extra AI call is made.

## 4. Resume improvement (`scripts/improve.js`)

### Prompt

```text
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
- Give each suggestion a category from this list: <category list>.
- If the resume does not support a change, do not create a suggestion for it.

RESUME:
<resume content>

JOB DESCRIPTION (context only, not candidate experience):
<job description>
```

The job-description block is omitted when no job is provided. The Ollama request body is the same as single analysis: `{ model, prompt, stream: false, format: "json" }`, one call.

### Improvement response schema and validation

| Field | Rule |
| --- | --- |
| `suggestions` | Required array of objects. Each needs non-empty `category`, `improvedText`, and `explanation`. |
| `suggestions[].category` | One of: Professional summary; Work experience; Project description; Achievement or responsibility bullet; Skills and keywords; Clarity and wording. |
| `suggestions[].originalText` | Existing resume text, or empty when no exact quote is available. |
| `suggestions[].improvedText` | Reworded text that keeps the same facts. |
| `suggestions[].explanation` | Why the change helps. |
| `suggestions[].verify` | What the user must confirm. If missing, the script adds "Verify this suggestion against your resume before use." |
| `questionsForUser` | Optional string array. |
| `learningSuggestions` | Optional string array for skills to learn or practice. Not resume claims. |
| `overallNotes` | Optional string. |

Additional checks in `validateImprovement`:

- Non-object entries and entries without `category`, `improvedText`, or `explanation` are removed and counted in `removedSuggestions`.
- Numeric tokens (numbers, percentages, currency-like figures) in `improvedText` are compared with tokens in the resume and original text. A suggestion that adds a number not present in the resume is removed and counted in `removedSuggestions`.
- When suggestions are removed, the script adds a note to `questionsForUser`.
- The script never writes to the resume file. It only writes output paths from `--output-json`, `--output-markdown`, or `--output`.

### Improvement output schema

```json
{
  "success": true,
  "suggestions": [
    {
      "category": "Achievement or responsibility bullet",
      "originalText": "Worked on APIs using Node.js.",
      "improvedText": "Developed and maintained REST APIs using Node.js to support backend application functionality.",
      "explanation": "Uses stronger action verbs and clarifies the responsibility.",
      "verify": "Confirm that you developed and maintained these APIs."
    }
  ],
  "questionsForUser": [],
  "learningSuggestions": ["Learn Docker if target roles require it."],
  "overallNotes": "Focus on action verbs.",
  "removedSuggestions": 0,
  "meta": {
    "model": "qwen2.5:7b",
    "ollamaHost": "http://localhost:11434",
    "resumeChars": 120,
    "jobDescriptionChars": 0,
    "generatedAt": "2026-01-01T00:00:00.000Z",
    "disclaimer": "Suggestions are AI-generated. Verify every fact before use. The original resume is not changed."
  }
}
```

The improvement Markdown report contains Overview, Suggestions (Original text, Improved suggestion, Why this helps, Verify before use), Questions for you, Learning and skill-building ideas, and Notes. JSON and Markdown come from the same validated result.

## 5. HTML report (`scripts/report.js`)

`report.js` is a separate local renderer. It reads an analysis JSON file (normally saved by `analyze.js --output-json`) and renders a standalone HTML document.

- It makes no AI request and no network request. It requires only `node:fs` and `node:path`.
- It validates the presence of `analysis`, `matchScore` 0–100, `improvedSummary` text, and string arrays for matching/missing skills and recommendations. Invalid data exits with code 4 and `DATA_INVALID`.
- Every dynamic value (model, scores, skills, recommendations, summary, messages) is escaped for `&`, `<`, `>`, `"`, and `'` before insertion into HTML.
- CSS is inline in a `<style>` block. There are no external fonts, scripts, images, or CDN links. The layout supports light/dark color schemes and a print stylesheet.
- It uses the same analysis fields as the Markdown report, so scores and skill lists stay consistent across JSON, Markdown, and HTML.
- Sections: Executive overview, Match score, Matching skills, Missing skills and keywords, Resume strengths, Actionable recommendations, Improved professional summary, Final assessment.

Because HTML is generated from the same saved JSON without an AI call, it does not add a model request.
