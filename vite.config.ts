import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: process.env.VITEST ? [] : [cloudflare()],
  build: {
    target: "es2022",
    sourcemap: false,
  },
});
