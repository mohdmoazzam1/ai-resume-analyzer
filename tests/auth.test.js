const request = require("supertest");
const app = require("../src/app");
const sequelize = require("../config/database");

let loginTestUser;

describe("Authentication API", () => {

    beforeAll(async () => {
        loginTestUser = {
            name: "Login Test User",
            email: `login${Date.now()}@example.com`,
            password: "TestPassword123"
        };

        const response = await request(app)
            .post("/api/auth/register")
            .send(loginTestUser);

        expect(response.statusCode).toBe(201);
    });

    test("POST /api/auth/register should register a new user", async () => {
        const response = await request(app)
            .post("/api/auth/register")
            .send({
                name: "Test User",
                email: `test${Date.now()}@example.com`,
                password: "TestPassword123"
            });

        expect(response.statusCode).toBe(201);
        expect(response.body.success).toBe(true);
        expect(response.body.message).toBe("User registered successfully");
        expect(response.body.user).toHaveProperty("id");
        expect(response.body.user.email).toContain("@example.com");
    });

    test("POST /api/auth/register should reject an invalid email", async () => {
        const response = await request(app)
            .post("/api/auth/register")
            .send({
                name: "Test User",
                email: "invalid-email",
                password: "TestPassword123"
            });

        expect(response.statusCode).toBe(400);
        expect(response.body.success).toBe(false);
        expect(response.body.errors).toBeDefined();
    });

    test("POST /api/auth/register should reject a short password", async () => {
        const response = await request(app)
            .post("/api/auth/register")
            .send({
                name: "Test User",
                email: `test${Date.now()}@example.com`,
                password: "123"
            });

        expect(response.statusCode).toBe(400);
        expect(response.body.success).toBe(false);
        expect(response.body.errors).toBeDefined();
    });

    test("POST /api/auth/register should reject duplicate email", async () => {
        const email = `duplicate${Date.now()}@example.com`;

        const firstResponse = await request(app)
            .post("/api/auth/register")
            .send({
                name: "First User",
                email,
                password: "TestPassword123"
            });

        expect(firstResponse.statusCode).toBe(201);

        const secondResponse = await request(app)
            .post("/api/auth/register")
            .send({
                name: "Second User",
                email,
                password: "TestPassword123"
            });

        expect(secondResponse.statusCode).toBe(409);
        expect(secondResponse.body.success).toBe(false);
        expect(secondResponse.body.message).toBe("Email is already registered");
    });

    test("POST /api/auth/login should login with valid credentials", async () => {
        const response = await request(app)
            .post("/api/auth/login")
            .send({
                email: loginTestUser.email,
                password: loginTestUser.password
            });

        expect(response.statusCode).toBe(200);
        expect(response.body.success).toBe(true);
        expect(response.body.message).toBe("Login successful");

        expect(response.body.token).toBeDefined();
        expect(typeof response.body.token).toBe("string");

        expect(response.body.user).toHaveProperty("id");
        expect(response.body.user.email).toBe(loginTestUser.email);
    });

    test("POST /api/auth/login should reject an incorrect password", async () => {
        const response = await request(app)
            .post("/api/auth/login")
            .send({
                email: loginTestUser.email,
                password: "WrongPassword123"
            });

        expect(response.statusCode).toBe(401);
        expect(response.body.success).toBe(false);
        expect(response.body.message).toBe("Invalid email or password");
    });

    test("POST /api/auth/login should reject a non-existent email", async () => {
        const response = await request(app)
            .post("/api/auth/login")
            .send({
                email: `doesnotexist${Date.now()}@example.com`,
                password: "TestPassword123"
            });

        expect(response.statusCode).toBe(401);
        expect(response.body.success).toBe(false);
        expect(response.body.message).toBe("Invalid email or password");
    });

    afterAll(async () => {
        await sequelize.close();
    });
});