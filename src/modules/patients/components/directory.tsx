"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { SelectField, TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import { browsePatients, type Directory } from "../actions";
import { SEXES } from "../policy";

export function PatientDirectory({ initial, branches }: { initial: Directory; branches: { id: string; name: string }[] }) {
  const [shown, setShown] = useState(initial);
  const [form, setForm] = useState(initial.filters);
  const [pending, start] = useTransition();
  const load = (filters: Directory["filters"], page: number) => start(async () => setShown(await browsePatients(filters, page)));
  const set = (name: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [name]: event.target.value });

  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          load(form, 1);
        }}
      >
        <TextField label="Patient ID, mobile or name" value={form.q} onChange={set("q")} maxLength={80} />
        <SelectField label="Status" value={form.status} onChange={set("status")}>
          <option value="">Any</option>
          {["ACTIVE", "TEMPORARY", "INACTIVE", "DECEASED"].map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}
        </SelectField>
        <SelectField label="Sex filter" value={form.sex} onChange={set("sex")}>
          <option value="">Any</option>
          {SEXES.map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}
        </SelectField>
        <SelectField label="Registered at" value={form.branchId} onChange={set("branchId")}>
          <option value="">Any branch</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </SelectField>
        <Button type="submit" variant="outline" disabled={pending}>Search</Button>
        <Button
          type="button" variant="ghost" disabled={pending}
          onClick={() => {
            const none = { q: "", status: "", sex: "", branchId: "" };
            setForm(none);
            load(none, 1);
          }}
        >
          Clear
        </Button>
      </form>

      <Table aria-label="Patients">
        <TableHeader>
          <TableRow>
            <TableHead>Patient ID</TableHead>
            <TableHead>Name</TableHead>
            <TableHead>Sex</TableHead>
            <TableHead>Born</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.rows.map((p) => (
            <TableRow key={p.id}>
              <TableCell><Link className="font-mono underline" href={`/patients/${p.id}`}>{p.uhid}</Link></TableCell>
              <TableCell><Link className="underline" href={`/patients/${p.id}`}>{p.name}</Link></TableCell>
              <TableCell>{p.sex}</TableCell>
              <TableCell>{p.born ?? "unknown"}</TableCell>
              <TableCell><Badge variant="secondary">{p.status}</Badge></TableCell>
            </TableRow>
          ))}
          {!shown.rows.length && (
            <TableRow><TableCell colSpan={5} className="text-muted-foreground">No patient you can open matches.</TableCell></TableRow>
          )}
        </TableBody>
      </Table>

      <nav aria-label="Pages" className="flex flex-wrap items-center gap-3 text-sm">
        <Button variant="outline" size="sm" disabled={pending || shown.page <= 1} onClick={() => load(shown.filters, shown.page - 1)}>Previous</Button>
        <span role="status">Page {shown.page} of {shown.pages} · {shown.total} patients</span>
        <Button variant="outline" size="sm" disabled={pending || shown.page >= shown.pages} onClick={() => load(shown.filters, shown.page + 1)}>Next</Button>
      </nav>
    </div>
  );
}
