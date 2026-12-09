import type { AiToolResult } from "@/lib/ai/tools/bina-tools";
import { purchaseTableTool } from "@/lib/ai/tools/purchase-table-tool";
import { procurementAiTools } from "@/lib/ai/tools/procurement-tools";
import {
  procurementExtraToolDefinitions,
  runProcurementExtraTool,
} from "@/lib/ai/tools/procurement-extra-tools";

/**
 * Extension registry for admin/purchasing AI tools.
 *
 * A work package that adds tools keeps them in its own file and exports an
 * `AiToolExtension[]`; registering them is one import plus one spread line in
 * `aiToolExtensions` below. bina-tools.ts appends every definition to
 * `aiToolDefinitions` and dispatches `runAiTool` here before its own switch.
 * Role access stays explicit: a purchasing-visible tool must ALSO be added to
 * PURCHASING_AI_TOOLS in lib/auth/portal-policy.ts (server-enforced).
 */
export type AiToolDefinition = {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};
/** Server-side facts about the caller; never supplied by the model. */
export type AiToolContext = { identity?: string; signal?: AbortSignal };
export type AiToolExtension = {
  definition: AiToolDefinition;
  run: (args: Record<string, unknown>, context?: AiToolContext) => Promise<AiToolResult>;
};

export const aiToolExtensions: AiToolExtension[] = [
  ...procurementAiTools,
  // p3-landed-paper: landed cost (get_landed_costs) and paper (get_paper_analysis).
  ...procurementExtraToolDefinitions.map((definition) => ({
    definition,
    run: (args: Record<string, unknown>) => runProcurementExtraTool(definition.name, args),
  })),
  // m9-ai-export (B5): purchase-line table with an Excel download.
  purchaseTableTool,
];

export function findAiToolExtension(name: string) {
  return aiToolExtensions.find((tool) => tool.definition.name === name);
}
