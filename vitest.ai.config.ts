import { configDefaults, defineConfig } from "vitest/config";
import path from "node:path";
// No application database setup/teardown. Live tool checks are separately opt-in.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/unit/ai-*.test.ts", "tests/unit/ai-*.test.tsx", "tests/integration/ai-tools-readonly.test.ts"],
    exclude: [...configDefaults.exclude, "tests/visual/**"], // Playwright specs, not vitest
    testTimeout: 120000,
    fileParallelism: false,
  },
  resolve: { alias: { "@": path.resolve(__dirname, ".") } },
});
