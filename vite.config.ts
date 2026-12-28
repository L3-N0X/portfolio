import { defineConfig, type Plugin } from "vite";
import { renderPage } from "./src/render.ts";

/** Writes the content into index.html at build time, so it is readable without JavaScript. */
const content = (): Plugin => ({
  name: "render-content",
  transformIndexHtml: { order: "pre", handler: (html) => html.replace("<!--content-->", renderPage()) },
});

export default defineConfig({
  input: ["index.html", "impressum.html"],
  plugins: [content()],
  build: { target: "es2022", chunkSizeWarningLimit: 700 },
});
