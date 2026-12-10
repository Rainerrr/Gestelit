import { configDefaults, defineConfig } from "vitest/config";
import path from "node:path";
// Deliberately excludes the integration setup/teardown that mutates a database.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts", "tests/unit/**/*.test.tsx"],
    exclude: [...configDefaults.exclude, "tests/visual/**"], // Playwright specs, not vitest
    fileParallelism: false,
    setupFiles: ["tests/cache-isolation.setup.ts"],
    testTimeout: 30000,
  },
  resolve: { alias: { "@": path.resolve(__dirname, ".") } },
});
