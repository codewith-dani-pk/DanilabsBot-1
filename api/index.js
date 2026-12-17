// Vercel entry point: serves the (password-protected) dashboard and its API.
// The Minecraft bot itself cannot run here (serverless) - see README "Vercel".
module.exports = require("../src/server").handler;
