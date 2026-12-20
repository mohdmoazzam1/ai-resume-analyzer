# Setup and Troubleshooting

## Requirements

| Item | Needed | Check |
| --- | --- | --- |
| Node.js 18 or newer | Yes | `node --version` |
| npm | No | The skill has no npm dependencies. |
| Document extraction | Built in | `node check-setup.js` shows the document extraction check. |
| OCR | No | Scanned or image-only PDFs need OCR before use. The skill does not run OCR. |
| Ollama | Yes | `curl http://localhost:11434/api/tags` or `ollama list` |
| Model `qwen2.5:7b` | Yes, unless another model is selected | `ollama list` |

Run the setup check:

```bash
node check-setup.js
```

Use a different model or host:

```bash
node check-setup.js --model qwen2.5:14b --host http://127.0.0.1:11434
```

The check verifies Node.js 18+, built-in PDF/DOCX extraction, Ollama connectivity, and the model. It needs no npm install and no extra packages.

## Install Node.js 18+

Windows:

- Download from https://nodejs.org and install the LTS version, or
- PowerShell: `winget install OpenJS.NodeJS.LTS`

macOS:

- Download from https://nodejs.org, or
- Homebrew: `brew install node`

Linux:

- Download from https://nodejs.org, or
- Debian/Ubuntu: `sudo apt install nodejs npm`
- Fedora: `sudo dnf install nodejs`

Open a new terminal after the install and run `node --version`. It must show v18 or higher.

## Install and start Ollama

Windows and macOS:

1. Download from https://ollama.com/download and install it.
2. Start the Ollama app. It listens on `http://localhost:11434`.

Linux:

1. Follow the install steps at https://ollama.com/download/linux.
2. Run `ollama serve` if the service is not started automatically.

The check script expects Ollama at `http://localhost:11434`. If Ollama runs on another local port, pass `--host http://127.0.0.1:<port>` or set the environment variable `OLLAMA_HOST`. Only local addresses (`localhost`, `127.0.0.1`, `::1`) are accepted. Remote hosts are rejected so resume text stays on the machine.

## Download the model

```bash
ollama pull qwen2.5:7b
```

List installed models:

```bash
ollama list
```

To use another installed model, pass `--model <name>` or set `OLLAMA_MODEL`.

## Common errors

### `Error [OLLAMA_UNAVAILABLE]: Cannot connect to Ollama at http://localhost:11434.`

Ollama is not running, or it uses another host or port.

- Start the Ollama app (Windows and macOS) or run `ollama serve` (Linux).
- Check the address with `curl http://localhost:11434/api/tags`.
- If needed, run with `--host http://127.0.0.1:11434`.

### `Error [MODEL_NOT_FOUND]: Model "qwen2.5:7b" is not available...`

The model is not downloaded.

```bash
ollama pull qwen2.5:7b
```

Then run the analysis again.

### `Error [OLLAMA_TIMEOUT]: Ollama did not answer within 180 seconds.`

The first request loads the model into memory. On slower computers this can take time.

- Wait until the model is loaded, then try again.
- Or use a smaller model: `--model qwen2.5:3b`.
- For multi-job comparisons, each job is a separate AI call. A large job list takes more time.

### `Error [AI_INVALID_RESPONSE]`

The model returned text that is not valid JSON, or a field was missing or out of range.

- Try again. Local models can give a bad answer occasionally.
- Use a larger model: `--model qwen2.5:14b`.
- Shorten the resume if it is very long.
- For `compare.js`, this error for one job goes into `failures`. Other jobs still succeed.

### PDF and DOCX extraction errors

Resume files can be `.txt`, `.md`, `.pdf`, or `.docx`. Extraction runs locally with Node.js built-ins. Job descriptions remain plain text (`.txt`, `.md`, or pasted text).

#### `Error [INPUT_PDF_NO_TEXT]`

The PDF has no selectable text. It looks scanned or image-only. The skill does not run OCR.

Options:

- Open the PDF, copy the text, and save it as `resume.txt`.
- Run OCR with a local tool you already have, then save the text as `resume.txt`.
- Export the resume as `.docx` or `.txt` from the original editor.

#### `Error [INPUT_PDF_ENCRYPTED]` or `Error [INPUT_DOCX_ENCRYPTED]`

The file is password-protected or encrypted. A legacy `.doc` renamed to `.docx` also causes the DOCX error.

- Remove the password in a viewer or editor, then save a new unencrypted copy.
- For a legacy `.doc`, save as `.docx`, `.pdf`, or `.txt`.

#### `Error [INPUT_INVALID_PDF]` or `Error [INPUT_INVALID_DOCX]`

The file is corrupted or is not a valid document.

- Open it in a viewer. If it opens, save a new copy or export as `.txt`.
- For a DOCX, unzip the file; a valid `.docx` is a ZIP archive that contains `word/document.xml`.
- Copy and paste the text into `resume.txt` as a fallback.

#### `Error [INPUT_DOCX_NO_TEXT]`

The DOCX file is valid but has no text in the main document body. Text in headers, footers, images, or text boxes may not be extracted.

- Copy the resume text into `resume.txt`.

#### `Error [INPUT_UNSUPPORTED]`

The extension is not supported. Supported resume formats are `.txt`, `.md`, `.pdf`, and `.docx`. Unsupported examples include `.doc`, `.rtf`, `.odt`, `.png`, and `.jpg`.

- Save the document as `.txt`, `.md`, `.pdf`, or `.docx`.
- Or copy the text into a `.txt` file.

#### Manual conversion fallback

If built-in extraction cannot read a complex PDF or DOCX, convert it locally:

PDF:

```bash
# Poppler tools (pdftotext)
pdftotext resume.pdf resume.txt

# Python alternative
python -m pip install pypdf
python -c "from pypdf import PdfReader; print('\n'.join(p.extract_text() or '' for p in PdfReader('resume.pdf').pages))" > resume.txt
```

DOCX:

```bash
# Python
python -m pip install python-docx
python -c "import docx; print('\n'.join(p.text for p in docx.Document('resume.docx').paragraphs))" > resume.txt

# Or LibreOffice
soffice --headless --convert-to txt resume.docx
```

On Windows, the easiest path is often to open the document, select all, copy, and paste the text into `resume.txt`.

### `Error [INPUT_TOO_LARGE]`

The file is larger than 10 MB, or the extracted text is larger than 500,000 characters. The skill does not silently cut off text.

- Remove images or extra pages from the document, or
- Split or shorten the resume and try again.

### `Error [INPUT_TOO_SHORT]`

Resume and job description must each be at least 20 characters, the same minimum the original API used. A PDF or DOCX that extracts to fewer than 20 meaningful characters is treated as empty.

### `Error [ARG_ERROR]`

Check the option names with:

```bash
node analyze.js --help
node compare.js --help
node improve.js --help
node report.js --help
```

- `analyze.js`: use only one of `--resume` or `--resume-text`, and only one of `--job` or `--job-text`. Use `--output` alone, or use `--output-json` and `--output-markdown` without `--output`. The host must be local (`localhost`, `127.0.0.1`, or `::1`).
- `compare.js`: give at least one of `--jobs`, `--job`, or `--job-text`. A `--job-text` entry must use `Label::description`. Use `--resume` or `--resume-text`. Do not pass `--job` at the same time as `--jobs` is not a problem, but do not pass both `--resume` and `--resume-text`.
- `improve.js`: give `--resume` or `--resume-text`. `--job` or `--job-text` is optional.
- `report.js`: give `--input <analysis.json>` and optionally `--output <report.html>`.

### Comparison issues

- **A folder has no job files:** `--jobs` reads `.txt` and `.md` files in that folder. Subfolders are not searched. Put job files directly in the folder or pass repeated `--job` options.
- **One job failed:** the run still succeeds if at least one job worked. Successful results stay in `results`; failed jobs are in `failures` with an error code and message. Check the job text and try that job again.
- **All jobs failed:** the script exits with code 4 and `success: false`. The JSON still lists every failure.
- **Unexpected job labels:** the label is the first non-empty line of the job file when it is 2–100 characters. Otherwise the file name or `--job-text` label is used. Edit the first line or rename the file to change the label.

### Improvement issues

- **A suggestion was removed:** `removedSuggestions` counts suggestions that added a number (for example `40%` or `$2M`) not found in the resume or original text. The output also adds a note in `questionsForUser`. Rewrite the bullet with facts from the resume, or add a real metric yourself and run again.
- **The original resume changed:** `improve.js` never writes to the resume file. It only writes files you name with `--output-json` or `--output-markdown`. Check your output paths.
- **A suggestion adds a skill from the job description:** do not use it unless the resume supports it. Missing skills belong in `learningSuggestions` as learning ideas, not as candidate claims.

### Saving JSON and Markdown from one call

Use both output flags together:

```bash
node analyze.js --resume resume.txt --job job.txt --output-json analysis.json --output-markdown report.md
```

The script calls Ollama once, validates the JSON response, saves the JSON, and builds the Markdown report from that same response. Do not run the analysis twice for both formats. `compare.js` and `improve.js` also build JSON and Markdown from the same result without another AI call.

### HTML report issues

- **`Error [DATA_INVALID]`:** the input JSON is malformed, or required fields are missing or out of range. Use the JSON saved by `analyze.js` with `--output-json`.
- **No AI call:** `report.js` reads the saved JSON and renders HTML locally. It has no network code. If the score or skills are wrong, fix the analysis JSON or rerun `analyze.js`; `report.js` does not change the data.
- **Printing to PDF:** open the HTML file in a browser and use Print, then choose Save as PDF.

### `Error [OUTPUT_ERROR]`

The script cannot write to the output path. Check that the folder exists and that you can write to it. Use an absolute path if needed.
