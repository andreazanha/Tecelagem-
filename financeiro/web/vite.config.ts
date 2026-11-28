import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Em dev: front no Vite (5173), API no Worker (wrangler dev, 8787).
export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true },
  server: { proxy: { "/api": "http://localhost:8787" } },
});
