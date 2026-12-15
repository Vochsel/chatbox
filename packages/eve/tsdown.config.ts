import { defineConfig } from "tsdown";

// The SDK is inlined, so the adapter installs alone from a server's /packages.
export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  tsconfig: "tsconfig.build.json",
  dts: { tsc: { eager: true } },
  deps: { alwaysBundle: ["@chatbox/sdk", "@chatbox/protocol"] },
});
