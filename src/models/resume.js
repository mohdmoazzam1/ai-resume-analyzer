const { DataTypes } = require("sequelize");
const sequelize = require("../../config/database");

const Resume = sequelize.define(
    "Resume",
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

        title: {
            type: DataTypes.STRING,
            allowNull: false
        },

        content: {
            type: DataTypes.TEXT,
            allowNull: false
        }
    },
    {
        tableName: "Resumes",
        timestamps: true
    }
);

module.exports = Resume;