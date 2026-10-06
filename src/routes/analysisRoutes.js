const express = require("express");

const {
    createAnalysis,
    getAnalysisById,
    getAnalyses
} = require("../controllers/analysisController");

const authenticateToken = require("../middleware/authMiddleware");

const {
    analysisValidation,
    validateAnalysis
} = require("../middleware/analysisValidation");

const router = express.Router();

router.post(
    "/",
    authenticateToken,
    analysisValidation,
    validateAnalysis,
    createAnalysis
);

router.get(
    "/",
    authenticateToken,
    getAnalyses
);

router.get(
    "/:id",
    authenticateToken,
    getAnalysisById
);

module.exports = router;