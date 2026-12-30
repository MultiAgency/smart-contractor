import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import vibelang from "vibelang-vite";
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  envPrefix: ["VITE_", "RETAINER_USDC"],
  plugins: [vibelang(), react(), tailwindcss()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, "index.html"),
        link: resolve(import.meta.dirname, "link.html"),
        docs: resolve(import.meta.dirname, "docs.html"),
      },
    },
  },
});
