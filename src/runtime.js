"use strict";
// Where are we running? A Minecraft bot needs ONE long-lived process holding a TCP connection.
// Serverless platforms (Vercel, AWS Lambda) freeze or kill processes between requests, so there the
// dashboard can run but the bot cannot - we say so instead of pretending.
const serverless = !!(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY);
module.exports = {
  serverless,
  mode: serverless ? "serverless" : "persistent",
  botSupported: !serverless,
  platform: process.env.VERCEL ? "Vercel" : process.env.AWS_LAMBDA_FUNCTION_NAME ? "AWS Lambda" : process.env.NETLIFY ? "Netlify" : "Node.js process",
  note: serverless
    ? "Serverless runtime: the dashboard works, but the bot cannot stay connected here. Run the project on a VPS / always-on host for the bot."
    : "Persistent process: the bot stays connected while this process runs.",
};
