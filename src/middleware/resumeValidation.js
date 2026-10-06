const { body, validationResult } = require("express-validator");

const resumeValidation = [
    body("title")
        .trim()
        .notEmpty()
        .withMessage("Resume title is required"),

    body("content")
    .trim()
    .notEmpty()
    .withMessage("Resume content is required")
    .bail()
    .isLength({ min: 20 })
    .withMessage("Resume content must be at least 20 characters long")
];

const validateResume = (req, res, next) => {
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
    resumeValidation,
    validateResume
};