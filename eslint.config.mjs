import tsparser from "@typescript-eslint/parser";
import { defineConfig } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  ...obsidianmd.configs.recommended,
  {
    // The engine runs outside Obsidian too (tests), so it uses plain DOM APIs.
    files: ["src/engine/**/*.ts"],
    rules: { "obsidianmd/prefer-create-el": "off" },
  },
  {
    // Runs inside the captured web page, which has neither Obsidian's helpers nor its
    // stylesheet, so its highlight styles itself inline with plain DOM APIs.
    files: ["src/capture/inspector.ts"],
    rules: { "obsidianmd/prefer-create-el": "off", "obsidianmd/no-static-styles-assignment": "off", "obsidianmd/prefer-window-timers": "off" },
  },
  {
    files: ["**/*.ts"],
    languageOptions: {
      parser: tsparser,
      parserOptions: { project: "./tsconfig.json" },
    },
  },
]);
