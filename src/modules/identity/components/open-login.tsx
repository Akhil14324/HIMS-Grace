"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { openLoginAction } from "@/modules/identity/actions";
import { LOGIN_COOKIE, LOGIN_KEY } from "@/modules/identity/tab-login";

/** Opens a staff member's login in a new tab. This tab stays signed in as it is. */
export function OpenLogin({ userId, name }: { userId: string; name: string }) {
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const open = () => {
    setError(undefined);
    // Straight away, or the browser takes it for an unwanted pop-up.
    const tab = window.open("about:blank", "_blank");
    if (!tab) return setError("The browser blocked the new tab. Allow pop-ups for this site and try again.");
    start(async () => {
      const result = await openLoginAction(userId).catch(() => ({ id: undefined, error: "That did not work. Try again." }));
      if (!result.id) {
        tab.close();
        return setError(result.error);
      }
      tab.sessionStorage.setItem(LOGIN_KEY, result.id);
      document.cookie = `${LOGIN_COOKIE}=${result.id}; path=/; max-age=10; samesite=strict${location.protocol === "https:" ? "; secure" : ""}`;
      tab.opener = null;
      tab.location.replace("/dashboard");
    });
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {error && <span role="alert" className="text-sm text-destructive">{error}</span>}
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={open} aria-label={`Open the login of ${name}`}>Open login</Button>
    </span>
  );
}
