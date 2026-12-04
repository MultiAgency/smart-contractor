import { resolve } from "node:path";
import vibelang from "vibelang-vite";
import { defineConfig } from "vite";

export default defineConfig({
  root: resolve(import.meta.dirname, ".."),
  plugins: [vibelang()],
  build: {
    ssr: "deploy/worker.ts",
    outDir: "deploy/dist",
    emptyOutDir: true,
    rolldownOptions: {
      external: ["cloudflare:workers"],
      output: { preserveModules: true, preserveModulesRoot: "." },
    },
  },
});
