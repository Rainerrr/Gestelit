import { beforeEach, expect, it, vi } from "vitest";
import type { RecordingState } from "./helpers/recording-supabase";

const state = vi.hoisted(() => ({ queries: [], rpcs: [], tables: {}, rpc: {} }) as RecordingState);
vi.mock("@/lib/supabase/client", async () => {
  const { recordingClient } = await import("./helpers/recording-supabase");
  return { createServiceSupabase: () => recordingClient(state) };
});
import { fetchBinaSyncFreshness } from "@/lib/data/bina";

beforeEach(() => {
  state.queries = [];
  state.tables = {};
});

it("serves the freshness badge without scanning the sync log or data-quality view", async () => {
  state.tables.mart_bina_metric_trust = () => ({ data: [
    { last_table_sync_at: "2026-12-15T12:00:00Z", freshness_status: "fresh" },
    { last_table_sync_at: "2026-12-13T10:00:00Z", freshness_status: "stale" },
  ] });
  await expect(fetchBinaSyncFreshness()).resolves.toMatchObject({
    latest: "2026-12-15T12:00:00Z", staleCount: 1, emptyCount: 0, healthy: false,
  });
  expect(state.queries.map(({ table }) => table)).toEqual(["mart_bina_metric_trust"]);
});

it("uses the existing sync-health fallback if metric trust is unavailable", async () => {
  state.tables.mart_bina_metric_trust = () => ({ data: null, error: { message: "unavailable" } });
  state.tables.mart_bina_sync_health = () => ({ data: [
    { last_row_synced_at: "2026-12-15T12:00:00Z", freshness_status: "fresh" },
    { last_row_synced_at: null, freshness_status: "empty" },
  ] });
  await expect(fetchBinaSyncFreshness()).resolves.toMatchObject({
    latest: "2026-12-15T12:00:00Z", staleCount: 0, emptyCount: 1, healthy: false,
  });
});
