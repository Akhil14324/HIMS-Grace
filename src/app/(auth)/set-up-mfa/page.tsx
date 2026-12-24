import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { signOutAction } from "@/modules/identity/actions";
import { AuthCard } from "@/modules/identity/components/auth-card";
import { MfaSetupForm } from "@/modules/identity/components/forms";
import { getCurrentUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Two-step verification" };

export default async function SetUpMfaPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  if (user.mustChangePassword) redirect("/change-password");
  if (user.twoFactorEnabled) redirect("/dashboard");
  return (
    <AuthCard title="Set up two-step verification" description="Required for administrators.">
      <MfaSetupForm />
      <form action={signOutAction} className="text-center">
        <Button type="submit" variant="link">Sign out</Button>
      </form>
    </AuthCard>
  );
}
