import { notFound } from "next/navigation";
import { PrimitivesDemo } from "./primitives-demo";

/**
 * Temporary gallery of every sales primitive (spec §7 P0 AC). Development only; deleted in the P0 sweep.
 * (An "_"-prefixed folder would not be routable, hence the plain name.)
 */
export default function DevPrimitivesPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <PrimitivesDemo />;
}
