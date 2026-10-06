# AI Resume Analyzer API

An AI-powered REST API that analyzes resumes against job descriptions and generates structured, actionable feedback.

The API compares a stored resume with a job description and uses a locally hosted **Qwen 2.5 7B LLM through Ollama** to generate:

- Resume-to-job match score
- Matching skills
- Missing skills
- Resume improvement recommendations
- Improved professional summary

This project was built as a backend portfolio project to demonstrate practical experience with **Node.js, Express.js, PostgreSQL, Sequelize, JWT authentication, REST API development, AI/LLM integration, API security, and automated testing**.

---

## Features

- User registration and authentication
- JWT-based authentication
- Password hashing with bcrypt
- Resume CRUD operations
- User-specific resume access
- AI-powered resume analysis
- Resume-to-job-description matching
- AI-generated match score
- Matching skills detection
- Missing skills detection
- Resume improvement recommendations
- AI-generated improved professional summary
- PostgreSQL database integration
- Sequelize ORM
- Request validation with express-validator
- API rate limiting
- Security headers with Helmet
- CORS support
- JSON request size limits
- Centralized error handling
- Automated API testing with Jest and Supertest
- Local LLM inference using Ollama and Qwen 2.5 7B

---

## Tech Stack

### Backend

- Node.js
- Express.js
- JavaScript
- PostgreSQL
- Sequelize
- JWT
- bcrypt
- express-validator
- Axios

### AI / LLM

- Ollama
- Qwen 2.5 7B

### Testing

- Jest
- Supertest
- Postman

### Security

- Helmet
- CORS
- express-rate-limit
- JWT authentication
- bcrypt password hashing

---

## Architecture

```text
                         ┌──────────────────┐
                         │      Client      │
                         │  Postman / App   │
                         └────────┬─────────┘
                                  │
                                  ▼
                         ┌──────────────────┐
                         │   Express.js     │
                         │      API         │
                         └────────┬─────────┘
                                  │
                ┌─────────────────┼─────────────────┐
                │                 │                 │
                ▼                 ▼                 ▼
        ┌──────────────┐  ┌──────────────┐  ┌──────────────┐
        │     Auth     │  │   Resumes    │  │   Analysis   │
        │    Routes    │  │    Routes    │  │    Routes    │
        └──────┬───────┘  └──────┬───────┘  └──────┬───────┘
               │                 │                 │
               ▼                 ▼                 ▼
        ┌──────────────┐  ┌──────────────┐  ┌──────────────┐
        │     JWT      │  │  PostgreSQL  │  │  AI Service  │
        │    Auth      │  │  + Sequelize │  │              │
        └──────────────┘  └──────────────┘  └──────┬───────┘
                                                   │
                                                   ▼
                                            ┌──────────────┐
                                            │    Ollama    │
                                            │              │
                                            │ Qwen 2.5 7B  │
                                            └──────────────┘
```

---

## AI Analysis Flow

```text
Resume
   +
Job Description
       │
       ▼
Express.js API
       │
       ▼
Resume Validation
       │
       ▼
AI Service
       │
       ▼
Ollama
       │
       ▼
Qwen 2.5 7B
       │
       ▼
Structured JSON
       │
       ├── Match Score
       ├── Matching Skills
       ├── Missing Skills
       ├── Recommendations
       └── Improved Summary
       │
       ▼
PostgreSQL
```

---

## Project Structure

```text
ai-resume-analyzer/
│
├── config/
│   └── database.js
│
├── src/
│   ├── controllers/
│   │   ├── analysisController.js
│   │   ├── authController.js
│   │   └── resumeController.js
│   │
│   ├── middleware/
│   │   ├── analysisValidation.js
│   │   ├── authMiddleware.js
│   │   ├── authValidation.js
│   │   └── resumeValidation.js
│   │
│   ├── models/
│   │   ├── analysis.js
│   │   ├── index.js
│   │   ├── resume.js
│   │   └── user.js
│   │
│   ├── routes/
│   │   ├── analysisRoutes.js
│   │   ├── authRoutes.js
│   │   └── resumeRoutes.js
│   │
│   ├── services/
│   │   └── aiService.js
│   │
│   ├── app.js
│   └── server.js
│
├── tests/
│   ├── analysis.test.js
│   ├── auth.test.js
│   ├── health.test.js
│   └── resume.test.js
│
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
└── README.md
```

---

# API Documentation

Base URL:

```text
http://localhost:3000
```

---

## Health Check

### Check API Health

```http
GET /api/health
```

### Example Response

```json
{
  "success": true,
  "message": "AI Resume Analyzer API is healthy"
}
```

---

# Authentication

## Register User

```http
POST /api/auth/register
```

### Request Body

```json
{
  "name": "John Doe",
  "email": "john@example.com",
  "password": "Password123"
}
```

### Example Response

```json
{
  "success": true,
  "message": "User registered successfully",
  "user": {
    "id": 1,
    "name": "John Doe",
    "email": "john@example.com"
  }
}
```

---

## Login

```http
POST /api/auth/login
```

### Request Body

```json
{
  "email": "john@example.com",
  "password": "Password123"
}
```

### Example Response

```json
{
  "success": true,
  "message": "Login successful",
  "token": "JWT_TOKEN",
  "user": {
    "id": 1,
    "name": "John Doe",
    "email": "john@example.com"
  }
}
```

The returned JWT token must be included when accessing protected endpoints.

### Authorization Header

```http
Authorization: Bearer <JWT_TOKEN>
```

---

# Resume API

All resume endpoints require authentication.

---

## Create Resume

```http
POST /api/resumes
```

### Request Body

```json
{
  "title": "Backend Developer Resume",
  "content": "Node.js developer with experience in Express.js, PostgreSQL and REST API development."
}
```

### Example Response

```json
{
  "success": true,
  "message": "Resume created successfully",
  "resume": {
    "id": 1,
    "userId": 1,
    "title": "Backend Developer Resume",
    "content": "Node.js developer with experience in Express.js, PostgreSQL and REST API development."
  }
}
```

---

## Get All Resumes

```http
GET /api/resumes
```

Returns resumes belonging to the authenticated user.

---

## Get Resume

```http
GET /api/resumes/:id
```

Example:

```http
GET /api/resumes/1
```

---

## Update Resume

```http
PUT /api/resumes/:id
```

### Request Body

```json
{
  "title": "Updated Backend Developer Resume",
  "content": "Updated resume content with Node.js, Express.js, PostgreSQL, Sequelize and REST APIs."
}
```

---

## Delete Resume

```http
DELETE /api/resumes/:id
```

Example:

```http
DELETE /api/resumes/1
```

---

# AI Analysis API

All analysis endpoints require authentication.

---

## Analyze Resume

```http
POST /api/analyses
```

### Request Body

```json
{
  "resumeId": 1,
  "jobDescription": "We are looking for a Backend Developer with strong Node.js, Express.js, PostgreSQL, REST API and JWT authentication experience."
}
```

### Example Response

```json
{
  "success": true,
  "message": "Resume analyzed successfully",
  "analysis": {
    "id": 1,
    "userId": 1,
    "resumeId": 1,
    "jobDescription": "We are looking for a Backend Developer with strong Node.js, Express.js, PostgreSQL, REST API and JWT authentication experience.",
    "matchScore": 85,
    "matchingSkills": [
      "Node.js",
      "Express.js",
      "PostgreSQL",
      "REST APIs",
      "JWT authentication"
    ],
    "missingSkills": [
      "Docker",
      "AWS"
    ],
    "recommendations": [
      "Highlight backend API development experience.",
      "Add Docker experience if applicable.",
      "Mention cloud deployment experience if applicable."
    ],
    "improvedSummary": "Backend developer experienced in Node.js, Express.js and PostgreSQL with a strong focus on REST API development and secure backend systems."
  }
}
```

---

## Get All Analyses

```http
GET /api/analyses
```

Returns analyses belonging to the authenticated user.

---

## Get Analysis

```http
GET /api/analyses/:id
```

Example:

```http
GET /api/analyses/1
```

---

# Database Design

The application uses PostgreSQL with Sequelize ORM.

## User

```text
User
├── id
├── name
├── email
├── password
├── createdAt
└── updatedAt
```

A user can have multiple resumes and analyses.

---

## Resume

```text
Resume
├── id
├── userId
├── title
├── content
├── createdAt
└── updatedAt
```

Relationship:

```text
User 1 ──────────── N Resume
```

---

## Analysis

```text
Analysis
├── id
├── userId
├── resumeId
├── jobDescription
├── matchScore
├── matchingSkills
├── missingSkills
├── recommendations
├── improvedSummary
├── createdAt
└── updatedAt
```

Relationships:

```text
User   1 ──────────── N Analysis
Resume 1 ──────────── N Analysis
```

---

# Getting Started

## Prerequisites

Make sure the following are installed:

- Node.js
- npm
- PostgreSQL
- Ollama
- Git

You also need the Qwen 2.5 7B model.

---

## 1. Clone the Repository

```bash
git clone https://github.com/mohdmoazzam1/ai-resume-analyzer.git
```

Navigate into the project:

```bash
cd ai-resume-analyzer
```

---

## 2. Install Dependencies

```bash
npm install
```

---

## 3. Configure PostgreSQL

Create a PostgreSQL database named:

```text
ai_resume_analyzer
```

Then configure your database credentials in `.env`.

---

## 4. Configure Environment Variables

Create a `.env` file in the project root.

Use `.env.example` as the template.

Example:

```env
PORT=3000

DB_HOST=localhost
DB_PORT=5432
DB_NAME=ai_resume_analyzer
DB_USER=postgres
DB_PASSWORD=your_postgresql_password

JWT_SECRET=your_super_secret_key
```

### Important

Never commit `.env` to GitHub.

The project `.gitignore` already excludes it.

---

# Ollama Setup

The project uses Ollama to run the AI model locally.

Install Ollama and download Qwen 2.5 7B:

```bash
ollama pull qwen2.5:7b
```

Verify that the model is installed:

```bash
ollama list
```

You should see:

```text
qwen2.5:7b
```

Make sure Ollama is running before using the AI analysis endpoint.

The application communicates with Ollama through:

```text
http://localhost:11434/api/generate
```

---

# Running the Application

Start the API server:

```bash
node src/server.js
```

The server will run at:

```text
http://localhost:3000
```

Test the health endpoint:

```text
http://localhost:3000/api/health
```

Expected response:

```json
{
  "success": true,
  "message": "AI Resume Analyzer API is healthy"
}
```

---

# Testing

The project uses **Jest** and **Supertest** for automated API testing.

Run the complete test suite:

```bash
npm test
```

Current test suite:

```text
Test Suites: 4 passed, 4 total
Tests:       25 passed, 25 total
Snapshots:   0 total
```

The automated tests cover:

### Health API

- API health response

### Authentication

- User registration
- Invalid email validation
- Password validation
- Duplicate email handling
- Successful login
- Incorrect password handling
- Non-existent user handling

### Resume API

- Resume creation
- Resume retrieval
- Resume listing
- Resume updates
- Resume deletion
- Resume validation
- Authentication protection
- Non-existent resume handling

### Analysis API

- Analysis validation
- Authentication protection
- Non-existent resume handling
- AI-powered resume analysis
- Analysis listing
- Analysis retrieval
- Non-existent analysis handling

---

# Security

The API includes several security and reliability measures.

## JWT Authentication

Protected API endpoints require a valid JWT token.

```text
Authorization: Bearer <JWT_TOKEN>
```

---

## Password Hashing

User passwords are hashed using bcrypt before being stored in PostgreSQL.

Plain-text passwords are never stored.

---

## Helmet

Helmet is used to add security-related HTTP headers.

---

## CORS

CORS support is enabled for cross-origin API requests.

For production deployment, the allowed origins should be restricted to trusted frontend domains.

---

## Rate Limiting

The API uses `express-rate-limit` to limit excessive requests.

Current configuration:

```text
100 requests
per 15 minutes
per client
```

---

## Request Body Limit

JSON request bodies are limited to:

```text
1 MB
```

This helps prevent unnecessarily large request payloads.

---

## Input Validation

User input is validated using `express-validator`.

Validation is applied to:

- Registration
- Login
- Resume creation
- Resume updates
- AI analysis requests

---

## User Resource Authorization

Users can only access their own resumes and analyses.

For example, a user cannot retrieve another user's resume simply by changing the resume ID.

---

# AI Service Design

The AI integration is separated into its own service:

```text
src/services/aiService.js
```

This keeps AI-specific logic separate from controllers and routes.

Current implementation:

```text
Express Controller
       │
       ▼
AI Service
       │
       ▼
Axios
       │
       ▼
Ollama API
       │
       ▼
Qwen 2.5 7B
```

The service requests structured JSON from the model.

Expected structure:

```json
{
  "matchScore": 0,
  "matchingSkills": [],
  "missingSkills": [],
  "recommendations": [],
  "improvedSummary": ""
}
```

This architecture also makes it easier to replace Ollama with another LLM provider in the future without changing the rest of the API architecture.

---

# Error Handling

The API provides consistent JSON responses for common errors.

Example:

```json
{
  "success": false,
  "message": "Resume not found"
}
```

For unavailable AI services:

```json
{
  "success": false,
  "message": "AI service is currently unavailable"
}
```

Unknown API routes return:

```json
{
  "success": false,
  "message": "API endpoint not found"
}
```

---

# Example Workflow

A typical user workflow looks like this:

```text
1. Register
      │
      ▼
2. Login
      │
      ▼
3. Receive JWT token
      │
      ▼
4. Create Resume
      │
      ▼
5. Store Resume ID
      │
      ▼
6. Submit Resume ID + Job Description
      │
      ▼
7. AI analyzes resume
      │
      ▼
8. Receive structured analysis
      │
      ├── Match Score
      ├── Matching Skills
      ├── Missing Skills
      ├── Recommendations
      └── Improved Summary
      │
      ▼
9. Analysis stored in PostgreSQL
```

---

# Example Resume Analysis

### Resume

```text
Node.js developer with experience in JavaScript,
Express.js, PostgreSQL, Sequelize, REST APIs,
JWT authentication, Git and GitHub.
```

### Job Description

```text
Looking for a Backend Developer with strong Node.js,
Express.js, PostgreSQL, REST API, JWT authentication,
Docker and AWS experience.
```

### Example AI Result

```text
Match Score: 85%

Matching Skills:
- Node.js
- Express.js
- PostgreSQL
- REST APIs
- JWT Authentication

Missing Skills:
- Docker
- AWS

Recommendations:
- Highlight backend API development experience.
- Add Docker experience if applicable.
- Add AWS/cloud deployment experience if applicable.
```

---

# Development Workflow

The project follows a layered backend structure:

```text
Routes
  │
  ▼
Middleware
  │
  ▼
Controllers
  │
  ▼
Services
  │
  ▼
Models / Database
```

This separation helps keep responsibilities organized and makes the application easier to test and maintain.

---

# Future Improvements

Planned improvements include:

- [ ] PDF resume upload
- [ ] DOCX resume upload
- [ ] Resume text extraction
- [ ] Swagger / OpenAPI documentation
- [ ] Frontend dashboard
- [ ] Resume analysis history
- [ ] Advanced resume scoring
- [ ] Job application tracking
- [ ] Improved AI recommendations
- [ ] Production AI provider integration
- [ ] Docker support
- [ ] Cloud deployment
- [ ] CI/CD pipeline
- [ ] Expanded automated test coverage
- [ ] Production database migrations
- [ ] Improved logging and monitoring

---

# Known Limitations

## Local AI Model

The current AI implementation uses Ollama and Qwen 2.5 7B locally.

This means the AI analysis functionality requires:

```text
Ollama
+
Qwen 2.5 7B
```

to be running on the machine hosting the application.

For cloud deployment, the AI service would need to be connected to a hosted LLM provider or a separately hosted inference service.

---

# Security Audit Note

The project uses current Sequelize 6 dependencies.

`npm audit` currently reports a moderate transitive `uuid` vulnerability through Sequelize.

The available automatic fix requires a breaking downgrade of Sequelize, so `npm audit fix --force` is intentionally not used.

The dependency should be reviewed again when a compatible upstream fix becomes available.

---

# Project Goals

This project was created to demonstrate practical backend development skills, including:

- Node.js development
- Express.js
- REST API design
- PostgreSQL
- Sequelize ORM
- Authentication and authorization
- JWT
- Password hashing
- Input validation
- API security
- AI / LLM integration
- Local LLM inference
- Automated API testing
- Error handling
- Git and GitHub
- Backend architecture
- Environment configuration

---

# Author

**Mohd Moazzam**

Node.js Developer | Backend Developer | JavaScript Developer

GitHub:

https://github.com/mohdmoazzam1

---

# License

This project is currently available for educational and portfolio purposes.