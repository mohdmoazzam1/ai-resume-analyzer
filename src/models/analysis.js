const { DataTypes } = require("sequelize");
const sequelize = require("../../config/database");

const Analysis = sequelize.define(
    "Analysis",
    {
        id: {
            type: DataTypes.INTEGER,
            autoIncrement: true,
            primaryKey: true
        },

        userId: {
            type: DataTypes.INTEGER,
            allowNull: false
        },

        resumeId: {
            type: DataTypes.INTEGER,
            allowNull: false
        },

        jobDescription: {
            type: DataTypes.TEXT,
            allowNull: false
        },

        matchScore: {
            type: DataTypes.INTEGER,
            allowNull: true
        },

        matchingSkills: {
            type: DataTypes.JSONB,
            allowNull: true
        },

        missingSkills: {
            type: DataTypes.JSONB,
            allowNull: true
        },

        recommendations: {
            type: DataTypes.JSONB,
            allowNull: true
        },

        improvedSummary: {
            type: DataTypes.TEXT,
            allowNull: true
        }
    },
    {
        tableName: "Analyses",
        timestamps: true
    }
);

module.exports = Analysis;