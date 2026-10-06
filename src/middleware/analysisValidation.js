const { body, validationResult } = require("express-validator");

const analysisValidation = [
    body("resumeId")
        .notEmpty()
        .withMessage("Resume ID is required")
        .bail()
        .isInt({ min: 1 })
        .withMessage("Resume ID must be a valid positive integer"),

    body("jobDescription")
        .trim()
        .notEmpty()
        .withMessage("Job description is required")
        .bail()
        .isLength({ min: 20 })
        .withMessage("Job description must be at least 20 characters long")
];

const validateAnalysis = (req, res, next) => {
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
        return res.status(400).json({
            success: false,
            errors: errors.array()
        });
    }

    next();
};

module.exports = {
    analysisValidation,
    validateAnalysis
};