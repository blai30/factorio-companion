import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist", emptyOutDir: true },
  server: {
    port: 5173,
    // During `npm run dev:web`, forward API and icon requests to a running `npm run dashboard`.
    proxy: {
      "/api": { target: "http://127.0.0.1:7323", headers: { host: "127.0.0.1" } },
      "/icons": { target: "http://127.0.0.1:7323", headers: { host: "127.0.0.1" } },
    },
  },
});
