import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import vibelang from "vibelang-vite";
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [vibelang(), react(), tailwindcss()],
  define: { "import.meta.env.VITE_CONTRACTOR_LOGIN": JSON.stringify(process.env.VITE_CONTRACTOR_LOGIN ?? process.env.CONTRACTOR_LOGIN ?? "") },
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
