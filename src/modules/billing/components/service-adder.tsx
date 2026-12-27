"use client";

import { useState, useTransition } from "react";

import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";

import { addService, findServices } from "../actions";

type Found = Awaited<ReturnType<typeof findServices>>[number];

/** Search, pick with the keyboard, add. Prices come from the price list unless the service allows another. */
export function ServiceAdder({ accountId, requestKey }: { accountId: string; requestKey: string }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const [chosen, setChosen] = useState<Found | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => { setChosen(null); setFound(await findServices(accountId, query)); });
        }}
      >
        <TextField label="Service or test: name or code" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={60} className="w-64 max-w-full" />
        <Button type="submit" size="sm" variant="outline" disabled={pending || query.trim().length < 2}>Search</Button>
      </form>
      {found && !chosen && (
        <ul className="divide-y text-sm" aria-label="Services found">
          {found.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 py-1">
              <Button type="button" size="sm" variant="outline" disabled={!s.price && !s.priceEditable} onClick={() => setChosen(s)}>Choose</Button>
              <span>{s.name}</span><span className="text-muted-foreground">{s.price ? `₹${s.price}` : "No price set"}</span>
            </li>
          ))}
          {!found.length && <li className="py-1 text-muted-foreground">No service matches.</li>}
        </ul>
      )}
      {chosen && (
        <ActionForm key={`${chosen.id}${requestKey}`} keep action={addService} hidden={{ accountId, serviceId: chosen.id, requestKey }} submit="Add to account">
          <p className="basis-full text-sm font-medium">{chosen.name}{chosen.price ? ` · ₹${chosen.price} each` : ""}</p>
          {chosen.quantityEditable && <TextField label="Quantity" name="quantity" type="number" min={1} max={1000} defaultValue={1} className="w-24" />}
          {chosen.priceEditable && <TextField label="Price (₹)" name="unitPrice" inputMode="decimal" defaultValue={chosen.price ?? ""} className="w-28" />}
          {chosen.priceEditable && <TextField label="Discount (₹)" name="discount" inputMode="decimal" className="w-28" />}
        </ActionForm>
      )}
    </div>
  );
}
