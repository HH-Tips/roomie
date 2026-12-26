import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("/three/")) {
            return "three-vendor";
          }
          if (
            id.includes("/react/") ||
            id.includes("/react-dom/") ||
            id.includes("/scheduler/")
          ) {
            return "react-vendor";
          }
          if (id.includes("/lucide-react/")) {
            return "icons";
          }
          if (
            id.includes("/react-markdown/") ||
            id.includes("/remark-") ||
            id.includes("/rehype-") ||
            id.includes("/unified/") ||
            id.includes("/micromark") ||
            id.includes("/mdast-") ||
            id.includes("/hast-") ||
            id.includes("/unist-") ||
            id.includes("/vfile") ||
            id.includes("/parse5") ||
            id.includes("/property-information") ||
            id.includes("/decode-named-character-reference") ||
            id.includes("/character-entities") ||
            id.includes("/hastscript") ||
            id.includes("/comma-separated-tokens") ||
            id.includes("/space-separated-tokens") ||
            id.includes("/html-void-elements") ||
            id.includes("/stringify-entities") ||
            id.includes("/trim-lines") ||
            id.includes("/trough") ||
            id.includes("/bail") ||
            id.includes("/is-plain-obj") ||
            id.includes("/devlop") ||
            id.includes("/zwitch") ||
            id.includes("/longest-streak") ||
            id.includes("/markdown-table") ||
            id.includes("/ccount") ||
            id.includes("/escape-string-regexp")
          ) {
            return "markdown-vendor";
          }
          return undefined;
        },
      },
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
