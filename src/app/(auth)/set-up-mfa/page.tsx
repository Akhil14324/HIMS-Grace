import type { Metadata } from "next";
import Link from "next/link";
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
  if (!secondFactorRequired()) redirect("/dashboard");
  const switching = user.twoFactorEnabled;
  const another = !switching && user.hasPasskey;
  return (
    <AuthCard
      title={switching ? "Switch to a passkey" : another ? "Add another passkey" : "Set up two-step verification"}
      description={switching
        ? "Your authenticator app and its backup codes stop working once the passkey is added."
        : another ? "A spare, on another device." : "Required for administrators and clinical staff. Choose one."}
    >
      <PasskeySetupForm />
      {!switching && !another && (
        <>
          <p className="border-t pt-4 text-sm font-medium">Or use any authenticator app</p>
          <MfaSetupForm />
        </>
      )}
      {(switching || another) && <Link href="/dashboard" className="text-center text-sm underline">Cancel</Link>}
      <form action={signOutAction} className="text-center">
        <Button type="submit" variant="link">Sign out</Button>
      </form>
    </AuthCard>
  );
}
