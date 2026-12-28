import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
const page = (name: string) =>
  fileURLToPath(new URL(name + ".html", import.meta.url));
export default defineConfig({
  base: "./",
  build: {
    rolldownOptions: {
      input: { dashboard: page("dashboard"), popup: page("popup") },
    },
  },
});
