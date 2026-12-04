# DiceMarvel

A simple web page that rolls one six-sided die.

Static site in `public/`, no build step. Deployed to Cloudflare from `main`.

- Cloudflare Workers (Git integration): build command empty, deploy command `npx wrangler deploy` (uses `wrangler.jsonc`).
- Cloudflare Pages: build command empty, output directory `public`.
