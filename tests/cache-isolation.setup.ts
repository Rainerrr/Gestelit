import { beforeEach } from "vitest";
import { invalidatePrefix } from "@/lib/server/ttl-cache";
import { resetClientCacheForTests } from "@/lib/client-cache/store";

// The server cache (auth rows, BINA reads) and the client data cache are process-wide by design. Tests mock the
// database per test, so each test starts with both empty (perf caches, Dec 2026).
beforeEach(() => {
  invalidatePrefix();
  resetClientCacheForTests();
});
