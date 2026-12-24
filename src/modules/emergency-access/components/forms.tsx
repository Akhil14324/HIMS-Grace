"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import { endAction, invokeAction, reviewAction, type FormState } from "../actions";

function ErrorText({ error }: { error?: string }) {
  return error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null;
}

export function InvokeForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(invokeAction, {});
  return (
    <form action={action} className="flex max-w-lg flex-col gap-3">
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Patient ID
        <Input name="uhid" required placeholder="HSP-000000" autoComplete="off" />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Reason
        <Textarea name="reason" required minLength={10} maxLength={500} />
      </label>
      <ErrorText error={state.error} />
      <Button type="submit" disabled={pending} variant="destructive" className="self-start">Open record</Button>
    </form>
  );
}

export function EndForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(endAction, {});
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>End access</Button>
      <ErrorText error={state.error} />
    </form>
  );
}

export function ReviewForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(reviewAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Input name="note" aria-label="Review note" placeholder="Note" maxLength={500} className="max-w-xs" />
      <Button type="submit" name="outcome" value="JUSTIFIED" size="sm" disabled={pending}>Justified</Button>
      <Button type="submit" name="outcome" value="NOT_JUSTIFIED" size="sm" variant="outline" disabled={pending}>Not justified</Button>
      <ErrorText error={state.error} />
    </form>
  );
}
