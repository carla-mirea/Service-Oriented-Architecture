import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Builds this micro frontend as ONE self-contained JavaScript file
// (mfe-orders.js) that the shell loads at runtime with a <script> tag.
export default defineConfig({
  plugins: [react()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    lib: {
      entry: "src/main.jsx",
      name: "OrdersMfe",
      formats: ["iife"],
      fileName: () => "mfe-orders.js",
    },
  },
});
