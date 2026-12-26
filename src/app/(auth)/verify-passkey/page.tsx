import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { signOutAction } from "@/modules/identity/actions";
import { AuthCard } from "@/modules/identity/components/auth-card";
import { PasskeyCheckForm } from "@/modules/identity/components/passkey-forms";
import { passkeyPending } from "@/modules/identity/policy";
import { secondFactorRequired, sessionUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Passkey" };

export default async function VerifyPasskeyPage() {
  const user = await sessionUser();
  if (!passkeyPending(user, secondFactorRequired())) redirect("/dashboard");
  return (
    <AuthCard title="Confirm it is you" description="Use the passkey you set up for this account.">
      <PasskeyCheckForm />
      <form action={signOutAction} className="text-center">
        <Button type="submit" variant="link">Sign out</Button>
      </form>
    </AuthCard>
  );
}
