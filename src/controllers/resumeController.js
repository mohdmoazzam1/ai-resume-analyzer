const Resume = require("../models/resume");

const createResume = async (req, res) => {
    try {
        const { title, content } = req.body;

        const resume = await Resume.create({
            userId: req.user.userId,
            title,
            content
        });

        return res.status(201).json({
            success: true,
            message: "Resume created successfully",
            resume
        });
    } catch (error) {
        console.error("Create resume error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
};

const getResumes = async (req, res) => {
    try {
        const resumes = await Resume.findAll({
            where: {
                userId: req.user.userId
            },
            order: [["createdAt", "DESC"]]
        });

        return res.status(200).json({
            success: true,
            resumes
        });
    } catch (error) {
        console.error("Get resumes error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
};

const getResumeById = async (req, res) => {
    try {
        const resume = await Resume.findOne({
            where: {
                id: req.params.id,
                userId: req.user.userId
            }
        });

        if (!resume) {
            return res.status(404).json({
                success: false,
                message: "Resume not found"
            });
        }

        return res.status(200).json({
            success: true,
            resume
        });
    } catch (error) {
        console.error("Get resume error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
};

const deleteResume = async (req, res) => {
    try {
        const resume = await Resume.findOne({
            where: {
                id: req.params.id,
                userId: req.user.userId
            }
        });

        if (!resume) {
            return res.status(404).json({
                success: false,
                message: "Resume not found"
            });
        }

        await resume.destroy();

        return res.status(200).json({
            success: true,
            message: "Resume deleted successfully"
        });
    } catch (error) {
        console.error("Delete resume error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
};

const updateResume = async (req, res) => {
    try {
        const { title, content } = req.body;

        const resume = await Resume.findOne({
            where: {
                id: req.params.id,
                userId: req.user.userId
            }
        });

        if (!resume) {
            return res.status(404).json({
                success: false,
                message: "Resume not found"
            });
        }

        resume.title = title;
        resume.content = content;

        await resume.save();

        return res.status(200).json({
            success: true,
            message: "Resume updated successfully",
            resume
        });
    } catch (error) {
        console.error("Update resume error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
};

module.exports = {
    createResume,
    getResumes,
    getResumeById,
    deleteResume,
    updateResume
};