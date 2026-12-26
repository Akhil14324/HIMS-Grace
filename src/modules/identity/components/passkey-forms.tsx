"use client";

import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import {
  finishPasskeyCheckAction, finishPasskeyRegistrationAction, startPasskeyCheckAction,
  startPasskeyRegistrationAction,
} from "../actions";

const CANCELLED = "The passkey prompt was closed or this device cannot make one. Try again.";

/** Runs a passkey ceremony: the server's challenge, the device's prompt, the server's check. */
function useCeremony() {
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const run = (ceremony: () => Promise<string | undefined>) =>
    start(async () => {
      setError(undefined);
      setError(await ceremony());
    });
  return { error, pending, run };
}

const ErrorText = ({ error }: { error?: string }) =>
  error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null;

export function PasskeySetupForm() {
  const { error, pending, run } = useCeremony();
  return (
    <form
      className="flex flex-col gap-4"
      action={(form) => run(async () => {
        const begun = await startPasskeyRegistrationAction(String(form.get("password") ?? ""));
        if (!begun.ok) return begun.error;
        let response;
        try {
          response = await startRegistration({ optionsJSON: begun.options });
        } catch {
          return CANCELLED;
        }
        return (await finishPasskeyRegistrationAction(response))?.error;
      })}
    >
      <p className="text-sm">A passkey uses Windows Hello, your phone&apos;s screen lock or a security key. No app is needed.</p>
      <div className="flex flex-col gap-2">
        <label htmlFor="passkey-password" className="text-sm font-medium">Password to add a passkey</label>
        <Input id="passkey-password" name="password" type="password" autoComplete="current-password" required />
      </div>
      <ErrorText error={error} />
      <Button type="submit" disabled={pending}>Add a passkey</Button>
    </form>
  );
}

export function PasskeyCheckForm() {
  const { error, pending, run } = useCeremony();
  return (
    <div className="flex flex-col gap-4">
      <ErrorText error={error} />
      <Button
        disabled={pending}
        onClick={() => run(async () => {
          const begun = await startPasskeyCheckAction();
          if (!begun.ok) return begun.error;
          let response;
          try {
            response = await startAuthentication({ optionsJSON: begun.options });
          } catch {
            return CANCELLED;
          }
          return (await finishPasskeyCheckAction(response))?.error;
        })}
      >
        Use your passkey
      </Button>
    </div>
  );
}
