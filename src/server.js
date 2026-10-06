require("dotenv").config();
require("./models");

const app = require("./app");
const sequelize = require("../config/database");

const PORT = process.env.PORT || 3000;

const startServer = async () => {
    try {
        await sequelize.authenticate();
        await sequelize.sync();

        console.log("PostgreSQL database connected successfully");

        app.listen(PORT, () => {
            console.log(`Server running on http://localhost:${PORT}`);
        });
    } catch (error) {
        console.error("Unable to connect to PostgreSQL:", error.message);
    }
};

startServer();