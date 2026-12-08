import { configDefaults, defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "tests/visual/**"], // Playwright specs, not vitest
    setupFiles: ["tests/setup.ts"],
    globalSetup: ["tests/global-teardown.ts"],
    testTimeout: 30000, // Integration tests may need more time
    hookTimeout: 30000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./"),
    },
  },
});
