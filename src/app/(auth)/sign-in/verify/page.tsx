import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AuthCard } from "@/modules/identity/components/auth-card";
import { VerifyCodeForm } from "@/modules/identity/components/forms";
import { getCurrentUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Verification code" };

export default async function VerifyPage() {
  if (await getCurrentUser()) redirect("/dashboard");
  return (
    <AuthCard title="Enter your code" description="From your authenticator app, or one of your backup codes.">
      <VerifyCodeForm />
      <p className="text-sm text-muted-foreground">
        No phone? Use a backup code, or ask an administrator to reset your two-step verification.
        To stop using codes, sign in and choose Switch to a passkey in the profile menu.
      </p>
      <Link href="/sign-in" className="text-center text-sm underline">Start again</Link>
    </AuthCard>
  );
}
