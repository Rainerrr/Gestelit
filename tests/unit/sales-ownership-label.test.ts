import { describe, expect, it } from "vitest";
import { clientOwnershipSource, CLIENT_OWNERSHIP_LABELS } from "@/lib/sales/ownership-label";

describe("clientOwnershipSource", () => {
  it("labels a hand assignment as manual, not as the client index", () => {
    const source = clientOwnershipSource({ canonical: "manual", clientSource: "bina_index", accountManager: "רוני כהן" });
    expect(source).toBe("manual");
    expect(CLIENT_OWNERSHIP_LABELS[source]).toBe("שיוך ידני");
    expect(clientOwnershipSource({ canonical: "reconciliation", clientSource: "bina_index", accountManager: "x" })).toBe("manual");
  });
  it("keeps the client index and local customers apart", () => {
    expect(clientOwnershipSource({ canonical: "bina_index", clientSource: "bina_index", accountManager: "x" })).toBe("bina_master");
    const local = clientOwnershipSource({ canonical: "approved_local", clientSource: "local_pending", accountManager: "x" });
    expect(local).toBe("approved_local");
    expect(CLIENT_OWNERSHIP_LABELS[local]).not.toBe("שיוך ידני");
  });
  it("falls back to the client source, and to missing without a manager", () => {
    expect(clientOwnershipSource({ canonical: null, clientSource: "bina_index", accountManager: "x" })).toBe("bina_master");
    expect(clientOwnershipSource({ canonical: null, clientSource: "local_pending", accountManager: "x" })).toBe("approved_local");
    expect(clientOwnershipSource({ canonical: undefined, clientSource: "bina_index", accountManager: null })).toBe("missing");
    expect(clientOwnershipSource({ canonical: "missing", clientSource: "bina_index", accountManager: "x" })).toBe("missing");
  });
});
