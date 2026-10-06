const Analysis = require("../models/analysis");
const Resume = require("../models/resume");
const { analyzeResume } = require("../services/aiService");

const createAnalysis = async (req, res) => {
    try {
        const { resumeId, jobDescription } = req.body;

        const resume = await Resume.findOne({
            where: {
                id: resumeId,
                userId: req.user.userId
            }
        });

        if (!resume) {
            return res.status(404).json({
                success: false,
                message: "Resume not found"
            });
        }

        const aiResult = await analyzeResume(
            resume.content,
            jobDescription
        );

        const analysis = await Analysis.create({
            userId: req.user.userId,
            resumeId,
            jobDescription,
            matchScore: aiResult.matchScore,
            matchingSkills: aiResult.matchingSkills,
            missingSkills: aiResult.missingSkills,
            recommendations: aiResult.recommendations,
            improvedSummary: aiResult.improvedSummary
        });

        return res.status(201).json({
            success: true,
            message: "Resume analyzed successfully",
            analysis
        });
    } catch (error) {
    console.error("Create analysis error:", error);

    return res.status(error.statusCode || 500).json({
        success: false,
        message: error.statusCode
            ? error.message
            : "Internal server error"
        });
    }
};

const getAnalysisById = async (req, res) => {
    try {
        const analysis = await Analysis.findOne({
            where: {
                id: req.params.id,
                userId: req.user.userId
            }
        });

        if (!analysis) {
            return res.status(404).json({
                success: false,
                message: "Analysis not found"
            });
        }

        return res.status(200).json({
            success: true,
            analysis
        });
    } catch (error) {
        console.error("Get analysis error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
};

const getAnalyses = async (req, res) => {
    try {
        const analyses = await Analysis.findAll({
            where: {
                userId: req.user.userId
            },
            order: [["createdAt", "DESC"]]
        });

        return res.status(200).json({
            success: true,
            analyses
        });
    } catch (error) {
        console.error("Get analyses error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
};

module.exports = {
    createAnalysis,
    getAnalysisById,
    getAnalyses
};