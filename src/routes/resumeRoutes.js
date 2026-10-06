const express = require("express");

const {
    createResume,
    getResumes,
    getResumeById,
    deleteResume,
    updateResume
} = require("../controllers/resumeController");

const authenticateToken = require("../middleware/authMiddleware");
const {
    resumeValidation,
    validateResume
} = require("../middleware/resumeValidation");

const router = express.Router();

router.post(
    "/",
    authenticateToken,
    resumeValidation,
    validateResume,
    createResume
);
router.get(
    "/",
    authenticateToken,
    getResumes
);
router.get(
    "/:id",
    authenticateToken,
    getResumeById
);
router.delete(
    "/:id",
    authenticateToken,
    deleteResume
);
router.put(
    "/:id",
    authenticateToken,
    resumeValidation,
    validateResume,
    updateResume
);


module.exports = router;