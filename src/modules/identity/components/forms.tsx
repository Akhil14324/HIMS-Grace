"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import {
  changePasswordAction, mfaSetupAction, signInAction, verifyCodeAction, type FormState,
  type MfaState,
} from "../actions";
import { PASSWORD_MAX, PASSWORD_MIN } from "../policy";

function Field({ label, ...props }: { label: string } & React.ComponentProps<typeof Input>) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      {label}
      <Input required {...props} />
    </label>
  );
}

function ErrorText({ error }: { error?: string }) {
  return error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null;
}

export function SignInForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(signInAction, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Employee ID" name="employeeId" autoComplete="username" autoCapitalize="none" autoFocus />
      <Field label="Password" name="password" type="password" autoComplete="current-password" />
      <ErrorText error={state.error} />
      <Button type="submit" disabled={pending}>Sign in</Button>
    </form>
  );
}

export function VerifyCodeForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(verifyCodeAction, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Verification code" name="code" autoComplete="one-time-code" autoFocus />
      <ErrorText error={state.error} />
      <Button type="submit" disabled={pending}>Verify</Button>
    </form>
  );
}

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(changePasswordAction, {});
  const length = { minLength: PASSWORD_MIN, maxLength: PASSWORD_MAX };
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Current password" name="current" type="password" autoComplete="current-password" />
      <Field label={`New password (at least ${PASSWORD_MIN} characters)`} name="next" type="password" autoComplete="new-password" {...length} />
      <Field label="Repeat new password" name="confirmation" type="password" autoComplete="new-password" {...length} />
      <ErrorText error={state.error} />
      <Button type="submit" disabled={pending}>Change password</Button>
    </form>
  );
}

export function MfaSetupForm() {
  const [state, action, pending] = useActionState<MfaState, FormData>(mfaSetupAction, {});
  if (!state.qr) {
    return (
      <form action={action} className="flex flex-col gap-4">
        <Field label="Your password" name="password" type="password" autoComplete="current-password" autoFocus />
        <ErrorText error={state.error} />
        <Button type="submit" disabled={pending}>Continue</Button>
      </form>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-4">
      <p className="text-sm">Scan this with an authenticator app, or type the key into it.</p>
      {/* eslint-disable-next-line @next/next/no-img-element -- a data URL made on the server */}
      <img src={state.qr} alt="QR code for your authenticator app" width={220} height={220} className="mx-auto" />
      <code data-testid="totp-secret" className="break-all rounded bg-muted p-2 text-xs">{state.secret}</code>
      <div>
        <p className="text-sm font-medium">Backup codes</p>
        <p className="text-sm text-muted-foreground">Shown only now. Each works once if you lose your phone.</p>
        <ul aria-label="Backup codes" className="mt-2 grid grid-cols-2 gap-1 font-mono text-xs">
          {state.backupCodes?.map((code) => <li key={code}>{code}</li>)}
        </ul>
      </div>
      <Field label="Code from the app" name="code" inputMode="numeric" autoComplete="one-time-code" />
      <ErrorText error={state.error} />
      <Button type="submit" disabled={pending}>Turn on two-step verification</Button>
    </form>
  );
}
