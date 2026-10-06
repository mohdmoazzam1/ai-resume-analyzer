const request = require("supertest");
const app = require("../src/app");
const sequelize = require("../config/database");

const { User, Resume, Analysis } = require("../src/models");

let authToken;
let userId;
let resumeId;
let analysisId;

describe("Analysis API", () => {

    beforeAll(async () => {
        const user = {
            name: "Analysis Test User",
            email: `analysis${Date.now()}@example.com`,
            password: "TestPassword123"
        };

        const registerResponse = await request(app)
            .post("/api/auth/register")
            .send(user);

        expect(registerResponse.statusCode).toBe(201);

        userId = registerResponse.body.user.id;

        const loginResponse = await request(app)
            .post("/api/auth/login")
            .send({
                email: user.email,
                password: user.password
            });

        expect(loginResponse.statusCode).toBe(200);

        authToken = loginResponse.body.token;

        const resumeResponse = await request(app)
            .post("/api/resumes")
            .set("Authorization", `Bearer ${authToken}`)
            .send({
                title: "Analysis Test Resume",
                content:
                    "Node.js developer with experience in JavaScript, Express.js, PostgreSQL, Sequelize, REST APIs, JWT authentication, Git and GitHub."
            });

        expect(resumeResponse.statusCode).toBe(201);

        resumeId = resumeResponse.body.resume.id;
    });

    test("POST /api/analyses should reject invalid input", async () => {
        const response = await request(app)
            .post("/api/analyses")
            .set("Authorization", `Bearer ${authToken}`)
            .send({
                resumeId: "",
                jobDescription: ""
            });

        expect(response.statusCode).toBe(400);
        expect(response.body.success).toBe(false);
        expect(response.body.errors).toBeDefined();
    });

    test("POST /api/analyses should reject requests without authentication", async () => {
        const response = await request(app)
            .post("/api/analyses")
            .send({
                resumeId,
                jobDescription:
                    "Looking for a Node.js backend developer with Express.js and PostgreSQL experience."
            });

        expect(response.statusCode).toBe(401);
        expect(response.body.success).toBe(false);
    });

    test("POST /api/analyses should return 404 for a non-existent resume", async () => {
        const response = await request(app)
            .post("/api/analyses")
            .set("Authorization", `Bearer ${authToken}`)
            .send({
                resumeId: 999999,
                jobDescription:
                    "Looking for a Node.js backend developer with Express.js and PostgreSQL experience."
            });

        expect(response.statusCode).toBe(404);
        expect(response.body.success).toBe(false);
        expect(response.body.message).toBe("Resume not found");
    });

    test("POST /api/analyses should analyze the resume using AI", async () => {
        const response = await request(app)
            .post("/api/analyses")
            .set("Authorization", `Bearer ${authToken}`)
            .send({
                resumeId,
                jobDescription:
                    "We are looking for a Backend Developer with strong Node.js, Express.js, PostgreSQL, REST API, JWT authentication, Git and Docker experience."
            });

        expect(response.statusCode).toBe(201);
        expect(response.body.success).toBe(true);
        expect(response.body.message).toBe("Resume analyzed successfully");

        expect(response.body.analysis).toHaveProperty("id");
        expect(response.body.analysis).toHaveProperty("matchScore");
        expect(response.body.analysis).toHaveProperty("matchingSkills");
        expect(response.body.analysis).toHaveProperty("missingSkills");
        expect(response.body.analysis).toHaveProperty("recommendations");
        expect(response.body.analysis).toHaveProperty("improvedSummary");

        expect(typeof response.body.analysis.matchScore).toBe("number");
        expect(response.body.analysis.matchScore).toBeGreaterThanOrEqual(0);
        expect(response.body.analysis.matchScore).toBeLessThanOrEqual(100);

        expect(Array.isArray(response.body.analysis.matchingSkills)).toBe(true);
        expect(Array.isArray(response.body.analysis.missingSkills)).toBe(true);
        expect(Array.isArray(response.body.analysis.recommendations)).toBe(true);

        expect(typeof response.body.analysis.improvedSummary).toBe("string");

        analysisId = response.body.analysis.id;
    }, 60000);

    test("GET /api/analyses should return user's analyses", async () => {
        const response = await request(app)
            .get("/api/analyses")
            .set("Authorization", `Bearer ${authToken}`);

        expect(response.statusCode).toBe(200);
        expect(response.body.success).toBe(true);
        expect(Array.isArray(response.body.analyses)).toBe(true);

        expect(response.body.analyses.length).toBeGreaterThan(0);

        const analysis = response.body.analyses.find(
            item => item.id === analysisId
        );

        expect(analysis).toBeDefined();
    });

    test("GET /api/analyses/:id should return the analysis", async () => {
        const response = await request(app)
            .get(`/api/analyses/${analysisId}`)
            .set("Authorization", `Bearer ${authToken}`);

        expect(response.statusCode).toBe(200);
        expect(response.body.success).toBe(true);

        expect(response.body.analysis.id).toBe(analysisId);
        expect(response.body.analysis.resumeId).toBe(resumeId);
    });

    test("GET /api/analyses/:id should return 404 for a non-existent analysis", async () => {
        const response = await request(app)
            .get("/api/analyses/999999")
            .set("Authorization", `Bearer ${authToken}`);

        expect(response.statusCode).toBe(404);
        expect(response.body.success).toBe(false);
        expect(response.body.message).toBe("Analysis not found");
    });

    test("GET /api/analyses should reject requests without authentication", async () => {
        const response = await request(app)
            .get("/api/analyses");

        expect(response.statusCode).toBe(401);
        expect(response.body.success).toBe(false);
    });

    afterAll(async () => {
        if (userId) {
            await Analysis.destroy({
                where: {
                    userId
                }
            });

            await Resume.destroy({
                where: {
                    userId
                }
            });

            await User.destroy({
                where: {
                    id: userId
                }
            });
        }

        await sequelize.close();
    });
});