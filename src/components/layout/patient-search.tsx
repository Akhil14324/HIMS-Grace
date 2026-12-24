"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import { findPatients, type PatientHit } from "@/modules/patients/actions";

/** Searches the patient directory. The server decides who may, and what each person sees. */
export function PatientSearch({ allowed }: { allowed: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; hits: PatientHit[] }>({ query: "", hits: [] });
  const text = query.trim();
  const long = text.length >= 3;
  const hits = long && found.query === text ? found.hits : [];

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Waits for a pause in typing: every search is recorded in the audit log.
  useEffect(() => {
    if (!open || !allowed || !long) return;
    const timer = setTimeout(async () => setFound({ query: text, hits: await findPatients(text) }), 400);
    return () => clearTimeout(timer);
  }, [open, allowed, long, text]);

  function change(next: boolean) {
    setOpen(next);
    if (!next) setQuery("");
  }

  const message = !allowed ? "Your role does not open patient records."
    : !long ? "Type at least 3 characters."
      : found.query === text ? "No patient you can open matches." : "Searching…";

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} aria-label="Search patients" className="justify-start text-muted-foreground md:w-64 lg:w-80">
        <Search />
        <span className="hidden md:inline">Search patients…</span>
        <kbd className="ml-auto hidden rounded border bg-muted px-1.5 font-mono text-xs lg:inline">Ctrl K</kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={change} title="Patient search" description="Search patients by name, Patient ID or mobile">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Name, Patient ID or mobile" value={query} onValueChange={setQuery} />
          <CommandList>
            <CommandEmpty>{message}</CommandEmpty>
            {!!hits.length && (
              <CommandGroup heading="Patients">
                {hits.map((hit) => (
                  <CommandItem key={hit.id} value={hit.id} onSelect={() => { change(false); router.push(`/patients/${hit.id}`); }}>
                    <span>{hit.name}</span>
                    <span className="ml-auto font-mono text-xs text-muted-foreground">{hit.uhid}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
