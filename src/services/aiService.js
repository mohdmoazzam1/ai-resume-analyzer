const axios = require("axios");

const OLLAMA_URL = "http://localhost:11434/api/generate";
const MODEL_NAME = "qwen2.5:7b";

const analyzeResume = async (resumeContent, jobDescription) => {
    const prompt = `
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
- improvedSummary must be a concise professional resume summary tailored to the job description.
`;

    try {
        const response = await axios.post(OLLAMA_URL, {
            model: MODEL_NAME,
            prompt,
            stream: false,
            format: "json"
        });

        return JSON.parse(response.data.response);
    } catch (error) {
    console.error("Ollama analysis error:", error.message);

    const aiError = new Error("AI service is currently unavailable");
    aiError.statusCode = 503;

    throw aiError;
    }
};

module.exports = {
    analyzeResume
};