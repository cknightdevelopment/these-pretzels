import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/server.ts"],
  format: "esm",
  target: "node22",
  outDir: "dist",
  clean: true,
  // Bundle the workspace package (shipped as TypeScript source); keep npm deps external.
  noExternal: [/^@tp\//],
});
