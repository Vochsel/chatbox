import { defineConfig } from "tsdown";

// Published builds inline the shared wire types, so @chatbox/sdk installs alone.
export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  tsconfig: "tsconfig.build.json",
  dts: { tsc: { eager: true } },
  deps: { alwaysBundle: ["@chatbox/protocol"] },
});
