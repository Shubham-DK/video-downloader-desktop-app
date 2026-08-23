"use strict";

const js = require("@eslint/js");
const globals = require("globals");
const react = require("eslint-plugin-react");
const reactHooks = require("eslint-plugin-react-hooks");

// Two environments live in this repo:
//  - main process / lib: CommonJS modules run under Node.
//  - renderer (app/): React + JSX ES modules bundled by Vite, running in
//    Chromium and reaching the main process only through window.api.
module.exports = [
  {
    ignores: ["node_modules/**", "dist/**", "dist-renderer/**", "out/**", "build/**"],
  },

  js.configs.recommended,

  // ---------- repo tooling config files (Node / CommonJS) ----------
  {
    files: ["*.config.js", ".prettierrc.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "commonjs",
      globals: {
        ...globals.node,
      },
    },
  },

  // ---------- main process + lib (Node / CommonJS) ----------
  {
    files: ["main.js", "preload.js", "lib/**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "commonjs",
      globals: {
        ...globals.node,
      },
    },
    rules: {
      "no-unused-vars": ["warn", { args: "none", caughtErrors: "none" }],
      "no-console": "off",
      "no-empty": "warn",
    },
  },

  // ---------- renderer (React + JSX, bundled by Vite) ----------
  {
    files: ["app/**/*.{js,jsx}"],
    plugins: {
      react,
      "react-hooks": reactHooks,
    },
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
      globals: {
        ...globals.browser,
      },
    },
    settings: { react: { version: "detect" } },
    rules: {
      // jsx-uses-vars is what stops core no-unused-vars from flagging every
      // component that is only referenced inside JSX.
      "react/jsx-uses-react": "error",
      "react/jsx-uses-vars": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "no-unused-vars": ["warn", { args: "none", caughtErrors: "none", varsIgnorePattern: "^React$" }],
      "no-empty": "warn",
    },
  },

  // ---------- Vite config (ESM) ----------
  {
    files: ["vite.config.mjs"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.node },
    },
  },
];
