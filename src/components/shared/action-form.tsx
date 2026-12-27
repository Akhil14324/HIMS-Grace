"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import type { ActionState } from "@/modules/access/action";

/** A form for a server action: shows what it reports and passes `hidden` values along. */
export function ActionForm({ action, submit, hidden, variant = "default", className, keep = false, children }: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submit: string;
  hidden?: Record<string, string | number>;
  variant?: "default" | "outline";
  className?: string;
  /** Keep what was typed after submitting, instead of React clearing the form; or only until it is saved. */
  keep?: boolean | "until-saved";
  children?: React.ReactNode;
}) {
  const [state, run, pending] = useActionState(action, {});
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (keep === "until-saved" && state.message) form.current?.reset();
  }, [keep, state]);
  return (
    <form
      ref={form}
      action={keep ? undefined : run}
      onSubmit={keep ? (event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => run(data));
      } : undefined}
      className={className ?? "flex flex-wrap items-end gap-2"}
    >
      {Object.entries(hidden ?? {}).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      {children}
      <Button type="submit" size="sm" variant={variant} disabled={pending}>{submit}</Button>
      {state.error && <p role="alert" className="basis-full text-sm text-destructive">{state.error}</p>}
      {state.message && <p role="status" className="basis-full text-sm text-muted-foreground">{state.message}</p>}
    </form>
  );
}
