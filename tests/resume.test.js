const request = require("supertest");
const app = require("../src/app");
const sequelize = require("../config/database");

let authToken;
let resumeId;

describe("Resume API", () => {

    beforeAll(async () => {
        const user = {
            name: "Resume Test User",
            email: `resume${Date.now()}@example.com`,
            password: "TestPassword123"
        };

        const registerResponse = await request(app)
            .post("/api/auth/register")
            .send(user);

        expect(registerResponse.statusCode).toBe(201);

        const loginResponse = await request(app)
            .post("/api/auth/login")
            .send({
                email: user.email,
                password: user.password
            });

        expect(loginResponse.statusCode).toBe(200);

        authToken = loginResponse.body.token;
    });

    test("POST /api/resumes should create a resume", async () => {
        const response = await request(app)
            .post("/api/resumes")
            .set("Authorization", `Bearer ${authToken}`)
            .send({
                title: "Test Node.js Resume",
                content: "Experienced Node.js developer with Express.js, PostgreSQL and REST API development."
            });

        expect(response.statusCode).toBe(201);
        expect(response.body.success).toBe(true);
        expect(response.body.message).toBe("Resume created successfully");

        expect(response.body.resume).toHaveProperty("id");

        resumeId = response.body.resume.id;
    });

    test("GET /api/resumes should return user's resumes", async () => {
        const response = await request(app)
            .get("/api/resumes")
            .set("Authorization", `Bearer ${authToken}`);

        expect(response.statusCode).toBe(200);
        expect(response.body.success).toBe(true);
        expect(Array.isArray(response.body.resumes)).toBe(true);

        expect(response.body.resumes.length).toBeGreaterThan(0);
    });

    test("GET /api/resumes/:id should return the resume", async () => {
        const response = await request(app)
            .get(`/api/resumes/${resumeId}`)
            .set("Authorization", `Bearer ${authToken}`);

        expect(response.statusCode).toBe(200);
        expect(response.body.success).toBe(true);

        expect(response.body.resume.id).toBe(resumeId);
        expect(response.body.resume.title).toBe("Test Node.js Resume");
    });

    test("PUT /api/resumes/:id should update the resume", async () => {
        const response = await request(app)
            .put(`/api/resumes/${resumeId}`)
            .set("Authorization", `Bearer ${authToken}`)
            .send({
                title: "Updated Node.js Resume",
                content: "Updated resume content with Node.js, Express.js, PostgreSQL, Sequelize and JWT authentication."
            });

        expect(response.statusCode).toBe(200);
        expect(response.body.success).toBe(true);
        expect(response.body.message).toBe("Resume updated successfully");

        expect(response.body.resume.title).toBe("Updated Node.js Resume");
    });

    test("GET /api/resumes/:id should return 404 for a non-existent resume", async () => {
        const response = await request(app)
            .get("/api/resumes/999999")
            .set("Authorization", `Bearer ${authToken}`);

        expect(response.statusCode).toBe(404);
        expect(response.body.success).toBe(false);
        expect(response.body.message).toBe("Resume not found");
    });

    test("POST /api/resumes should reject invalid resume data", async () => {
        const response = await request(app)
            .post("/api/resumes")
            .set("Authorization", `Bearer ${authToken}`)
            .send({
                title: "",
                content: ""
            });

        expect(response.statusCode).toBe(400);
        expect(response.body.success).toBe(false);
        expect(response.body.errors).toBeDefined();
    });

    test("GET /api/resumes should reject requests without authentication", async () => {
        const response = await request(app)
            .get("/api/resumes");

        expect(response.statusCode).toBe(401);
        expect(response.body.success).toBe(false);
    });

    test("DELETE /api/resumes/:id should delete the resume", async () => {
        const response = await request(app)
            .delete(`/api/resumes/${resumeId}`)
            .set("Authorization", `Bearer ${authToken}`);

        expect(response.statusCode).toBe(200);
        expect(response.body.success).toBe(true);
        expect(response.body.message).toBe("Resume deleted successfully");
    });

    test("GET /api/resumes/:id should return 404 after deletion", async () => {
        const response = await request(app)
            .get(`/api/resumes/${resumeId}`)
            .set("Authorization", `Bearer ${authToken}`);

        expect(response.statusCode).toBe(404);
        expect(response.body.success).toBe(false);
        expect(response.body.message).toBe("Resume not found");
    });

    afterAll(async () => {
        await sequelize.close();
    });
});