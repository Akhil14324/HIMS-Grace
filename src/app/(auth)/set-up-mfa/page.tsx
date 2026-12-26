import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { signOutAction } from "@/modules/identity/actions";
import { AuthCard } from "@/modules/identity/components/auth-card";
import { MfaSetupForm } from "@/modules/identity/components/forms";
import { PasskeySetupForm } from "@/modules/identity/components/passkey-forms";
import { secondFactorRequired, verifiedUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Two-step verification" };

export default async function SetUpMfaPage() {
  const user = await verifiedUser();
  if (user.mustChangePassword) redirect("/change-password");
  if (user.twoFactorEnabled || !secondFactorRequired()) redirect("/dashboard");
  return (
    <AuthCard title="Set up two-step verification" description="Required for administrators and clinical staff. Choose one.">
      <PasskeySetupForm />
      <p className="border-t pt-4 text-sm font-medium">Or use any authenticator app</p>
      <MfaSetupForm />
      <form action={signOutAction} className="text-center">
        <Button type="submit" variant="link">Sign out</Button>
      </form>
    </AuthCard>
  );
}
