import { createApp } from './app.js';

// Source of the Vercel serverless function. Vercel compiles TypeScript API
// files to CommonJS here, which crashes on ESM-only dependencies
// (ERR_REQUIRE_ESM via firebase-admin and jose), so the deployed function is
// an esbuild ESM bundle: run `bun run build:api` after changing server code
// and commit the regenerated api/index.mjs.
export const config = {
  maxDuration: 60,
};

export default createApp();
