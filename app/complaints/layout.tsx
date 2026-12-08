import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "תלונת עובד | גסטליט",
  description: "טופס פנייה לעובדי גסטליט. אפשר לפנות בעילום שם.",
  robots: { index: false, follow: false },
};

export default function ComplaintsLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
