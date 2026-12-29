// @ts-check
import { defineConfig } from 'astro/config';

// Only needed for the absolute links in the share tags. Vercel gives its builds the production domain.
const vercelDomain = process.env.VERCEL_PROJECT_PRODUCTION_URL;
const site = process.env.SITE_URL || (vercelDomain ? `https://${vercelDomain}` : 'http://localhost:4321');

export default defineConfig({ output: 'static', site });
