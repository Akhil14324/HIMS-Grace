import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AuthCard } from "@/modules/identity/components/auth-card";
import { SignInForm } from "@/modules/identity/components/forms";
import { getCurrentUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage() {
  if (await getCurrentUser()) redirect("/dashboard");
  return (
    <AuthCard title="Sign in" description="Use your employee ID. Accounts are created by an administrator.">
      <SignInForm />
    </AuthCard>
  );
}
