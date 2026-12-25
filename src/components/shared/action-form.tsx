"use client";

import { startTransition, useActionState } from "react";

import { Button } from "@/components/ui/button";
import type { ActionState } from "@/modules/access/action";

/** A form for a server action: shows what it reports and passes `hidden` values along. */
export function ActionForm({ action, submit, hidden, variant = "default", className, keep = false, children }: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submit: string;
  hidden?: Record<string, string | number>;
  variant?: "default" | "outline";
  className?: string;
  /** Keep what was chosen after submitting, instead of React clearing the form. */
  keep?: boolean;
  children?: React.ReactNode;
}) {
  const [state, run, pending] = useActionState(action, {});
  return (
    <form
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
