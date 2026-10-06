const User = require("./user");
const Resume = require("./resume");
const Analysis = require("./analysis");

User.hasMany(Resume, {
    foreignKey: "userId",
    onDelete: "CASCADE"
});

Resume.belongsTo(User, {
    foreignKey: "userId"
});

User.hasMany(Analysis, {
    foreignKey: "userId",
    onDelete: "CASCADE"
});

Analysis.belongsTo(User, {
    foreignKey: "userId"
});

Resume.hasMany(Analysis, {
    foreignKey: "resumeId",
    onDelete: "CASCADE"
});

Analysis.belongsTo(Resume, {
    foreignKey: "resumeId"
});

module.exports = {
    User,
    Resume,
    Analysis
};