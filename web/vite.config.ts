import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Relative base so the build works from any GitHub Pages sub-path.
export default defineConfig({ plugins: [react()], define: { __BUILD_ID__: JSON.stringify((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.VERCEL_GIT_COMMIT_SHA || String(Date.now())) }, base: "./", build: { outDir: "dist", sourcemap: true } });
