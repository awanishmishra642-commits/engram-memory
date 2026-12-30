import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Dev proxy: the dashboard calls /api/* and Vite forwards to the
// Engram API on :4000, so no CORS or hard-coded host in the UI code.
const proxy = {
  "/api": {
    target: "http://localhost:4000",
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api/, ""),
  },
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy },
  preview: { port: 4173, proxy },
});
