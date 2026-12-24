"use client";

import { useEffect, useState } from "react";
import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import { demoPatients, type DemoPatient } from "@/modules/patients/demo-data";

/** Searches the in-memory demo list only. */
export function PatientSearch() {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<DemoPatient | null>(null);

  function change(next: boolean) {
    setOpen(next);
    if (!next) setSelected(null);
  }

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

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} aria-label="Search patients" className="justify-start text-muted-foreground md:w-64 lg:w-80">
        <Search />
        <span className="hidden md:inline">Search patients…</span>
        <kbd className="ml-auto hidden rounded border bg-muted px-1.5 font-mono text-xs lg:inline">Ctrl K</kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={change} title="Patient search" description="Search fictional demo patients by name or UHID">
        <Command>
          <CommandInput placeholder="Name or UHID (demo data)" onValueChange={() => setSelected(null)} />
          <CommandList>
            <CommandEmpty>No demo patient matches.</CommandEmpty>
            <CommandGroup heading="Fictional demo patients">
              {demoPatients.map((patient) => (
                <CommandItem key={patient.uhid} value={`${patient.name} ${patient.uhid}`} onSelect={() => setSelected(patient)}>
                  <span>{patient.name}</span>
                  <span className="ml-auto font-mono text-xs text-muted-foreground">{patient.uhid}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        {selected && (
          <div className="border-t p-3 text-sm" role="status">
            <p className="font-medium">{selected.name} · {selected.uhid}</p>
            <p className="text-muted-foreground">{selected.age} y · {selected.sex} · Last visit: {selected.lastVisit}</p>
            <p className="mt-1 text-xs text-muted-foreground">Demo summary. Patient records are not built yet.</p>
          </div>
        )}
      </CommandDialog>
    </>
  );
}
