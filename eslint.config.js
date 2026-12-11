import js from "@eslint/js";
import react from "@eslint-react/eslint-plugin";
import boundaries from "eslint-plugin-boundaries";
import reactHooks from "eslint-plugin-react-hooks";
import refresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import vibelang, { typedProgram } from "vibelang/eslint";
import { vibestackConfig } from "vibestack/eslint";

const root = import.meta.dirname;

export default vibestackConfig({
  root,
  plugins: { js, tseslint, vibelang, react, reactHooks, refresh, boundaries },
  tsx: ["web/**/*.{ts,tsx}"],
  own: ["src/**", "web/**", "test/**", "deploy/**", "packages/**"],
  uiPackage: "web/ui",
  scheduled: {
    "deploy/retainer.ts": 1, "web/alive.tsx": 4, "web/app.tsx": 4, "web/books.ts": 2, "web/github.ts": 2,
    "web/public.tsx": 2, "web/setup.tsx": 7, "web/ui.tsx": 2, "web/work.tsx": 4,
  },
  extra: [
    {
      files: ["{src,test,web,deploy}/**/*.{ts,tsx}"],
      languageOptions: {
        parserOptions: {
          projectService: false,
          programs: ["tsconfig.json", "web/tsconfig.json", "deploy/tsconfig.json"].map((project) => typedProgram({ project, tsconfigRootDir: root })),
        },
      },
    },
    { files: ["web/setup.tsx"], rules: { "@eslint-react/set-state-in-effect": "off" } },
    {
      settings: {
        "boundaries/elements": [
          { type: "package", pattern: ["packages/*", "apps/*"], capture: ["name"] },
          { type: "src", pattern: "src" },
          { type: "gen", pattern: "gen" },
          { type: "integrations", pattern: "integrations/*", capture: ["name"] },
        ],
      },
      rules: {
        "boundaries/dependencies": ["error", {
          default: "disallow",
          policies: [
            { from: { element: { type: "package" } }, allow: { to: { element: { type: "package", captured: { name: "{{ from.element.captured.name }}" } } } } },
            { from: { element: { types: ["package", "src"] } }, allow: { to: { element: { types: ["src", "gen"] } } } },
            { from: { element: { type: "src" } }, allow: { to: { element: { type: "integrations" } } } },
          ],
        }],
      },
    },
  ],
});
