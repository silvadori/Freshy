import { createApp } from '../src/server/app.js';

// Vercel serverless entry point: every /api/* request is rewritten to this
// function (see vercel.json) and handled by the shared Express application.
export const config = {
  maxDuration: 60,
};

export default createApp();
