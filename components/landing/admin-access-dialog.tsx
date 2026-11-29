import Link from "next/link";
import { Button } from "@/components/ui/button";
export function AdminAccessDialog() {
  return (
    <Button
      asChild
      size="lg"
      className="h-auto justify-start rounded-xl p-5 text-right"
    >
      <Link href="/sign-in">כניסה למערכת עם אימייל וסיסמה</Link>
    </Button>
  );
}
