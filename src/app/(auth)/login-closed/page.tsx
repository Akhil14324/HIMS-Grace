import type { Metadata } from "next";

import { AuthCard } from "@/modules/identity/components/auth-card";

export const metadata: Metadata = { title: "Login closed" };

export default function LoginClosedPage() {
  return (
    <AuthCard title="This login is closed" description="Close this tab. Your own login is still open in its tab, unless you signed out there or it timed out.">
      <p className="text-sm text-muted-foreground">To come back, open the login again under Administration, Users and roles.</p>
    </AuthCard>
  );
}
