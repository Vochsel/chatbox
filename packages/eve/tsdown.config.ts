import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  tsconfig: "tsconfig.build.json",
  dts: { tsc: { eager: true } },
});
