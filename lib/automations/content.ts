import type { PortalRole } from "@/lib/auth/portal-policy";

export const sectionKeys = ["tasks", "metrics", "highlights"] as const;
export const topicKeys = ["production", "sales", "purchasing"] as const;
export type SectionKey = (typeof sectionKeys)[number];
export type TopicKey = (typeof topicKeys)[number];
export type Content = { sections: SectionKey[]; topics: TopicKey[] };

export function defaultContent(role: PortalRole): Content {
  return {
    sections: [...sectionKeys],
    topics: role === "admin" ? [...topicKeys] : [role],
  };
}
