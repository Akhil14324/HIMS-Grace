"use server";

import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { redirect } from "next/navigation";
import QRCode from "qrcode";

import * as passkeys from "./passkeys";
import * as identity from "./service";

/** Server actions are public endpoints: every one goes through the service's own checks. */
export interface FormState {
  error?: string;
}

export interface MfaState extends FormState {
  qr?: string;
  secret?: string;
  backupCodes?: string[];
}

const field = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

export async function signInAction(_: FormState, form: FormData): Promise<FormState> {
  const result = await identity.signIn(field(form, "employeeId").trim(), field(form, "password"));
  if (!result.ok) return { error: result.error };
  redirect(result.needsCode ? "/sign-in/verify" : result.needsPasskey ? "/verify-passkey" : "/dashboard");
}

export async function verifyCodeAction(_: FormState, form: FormData): Promise<FormState> {
  const result = await identity.verifySignInCode(field(form, "code"));
  if (!result.ok) return { error: result.error };
  redirect("/dashboard");
}

export async function changePasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const result = await identity.changePassword(
    field(form, "current"), field(form, "next"), field(form, "confirmation"),
  );
  if (!result.ok) return { error: result.error };
  redirect("/dashboard");
}

export async function mfaSetupAction(state: MfaState, form: FormData): Promise<MfaState> {
  if (form.has("code")) {
    const result = await identity.confirmMfaSetup(field(form, "code"));
    if (!result.ok) return { ...state, error: result.error };
    redirect("/dashboard");
  }
  const result = await identity.startMfaSetup(field(form, "password"));
  if (!result.ok || !result.uri) return { error: result.ok ? undefined : result.error };
  return {
    qr: await QRCode.toDataURL(result.uri, { margin: 1, width: 220 }),
    secret: new URL(result.uri).searchParams.get("secret") ?? undefined,
    backupCodes: result.backupCodes,
  };
}

export async function startPasskeyRegistrationAction(password: string) {
  return passkeys.startPasskeyRegistration(String(password));
}

export async function finishPasskeyRegistrationAction(response: RegistrationResponseJSON): Promise<FormState> {
  const result = await passkeys.finishPasskeyRegistration(response);
  if (!result.ok) return { error: result.error };
  redirect("/dashboard");
}

export async function startPasskeyCheckAction() {
  return passkeys.startPasskeyCheck();
}

export async function finishPasskeyCheckAction(response: AuthenticationResponseJSON): Promise<FormState> {
  const result = await passkeys.finishPasskeyCheck(response);
  if (!result.ok) return { error: result.error };
  redirect("/dashboard");
}

export async function signOutAction(): Promise<void> {
  redirect(await identity.signOut());
}

export async function openLoginAction(userId: string) {
  return identity.openLogin(String(userId));
}
