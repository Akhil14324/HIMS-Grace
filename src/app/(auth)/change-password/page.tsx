import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { signOutAction } from "@/modules/identity/actions";
import { AuthCard } from "@/modules/identity/components/auth-card";
import { ChangePasswordForm } from "@/modules/identity/components/forms";
import { getCurrentUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Change password" };

export default async function ChangePasswordPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  return (
    <AuthCard
      title="Change password"
      description={user.mustChangePassword ? "Replace the password you were given before continuing." : "Other devices are signed out."}
    >
      <ChangePasswordForm />
      <form action={signOutAction} className="text-center">
        <Button type="submit" variant="link">Sign out</Button>
      </form>
    </AuthCard>
  );
}
