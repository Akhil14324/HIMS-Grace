"use client";

import { useState } from "react";

import { SelectField } from "@/components/shared/fields";

export interface Choices {
  branches: { id: string; name: string; hospital: { name: string } }[];
  departments: { id: string; name: string; branchId: string }[];
  doctors: { id: string; name: string; departmentId: string }[];
}

/**
 * Branch, department and doctor, each narrowing the next. `any` offers "all" for filters;
 * `doctorOptional` allows a department queue with no named doctor.
 */
export function PlaceFields({ choices, branch = "", department = "", doctor = "", any = false, doctorOptional = false, fixedBranch = false }: {
  choices: Choices;
  branch?: string;
  department?: string;
  doctor?: string;
  any?: boolean;
  doctorOptional?: boolean;
  fixedBranch?: boolean;
}) {
  const [at, setAt] = useState({ branch: branch || (choices.branches[0]?.id ?? ""), department, doctor });
  const departments = choices.departments.filter((d) => d.branchId === at.branch);
  const inBranch = new Set(departments.map((d) => d.id));
  const doctors = choices.doctors.filter((d) => (at.department ? d.departmentId === at.department : inBranch.has(d.departmentId)));
  // A doctor of two departments is listed once when no department is chosen.
  const unique = [...new Map(doctors.map((d) => [d.id, d])).values()];

  return (
    <>
      {!fixedBranch && (
        <SelectField label="Branch" name="branch" value={at.branch} onChange={(e) => setAt({ branch: e.target.value, department: "", doctor: "" })}>
          {choices.branches.map((b) => <option key={b.id} value={b.id}>{b.hospital.name} · {b.name}</option>)}
        </SelectField>
      )}
      <SelectField label="Department" name="departmentId" required={!any} value={at.department} onChange={(e) => setAt({ ...at, department: e.target.value, doctor: "" })}>
        <option value="">{any ? "All departments" : "Choose department"}</option>
        {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </SelectField>
      <SelectField label="Doctor" name="providerId" required={!any && !doctorOptional} value={at.doctor} onChange={(e) => setAt({ ...at, doctor: e.target.value })}>
        <option value="">{any ? "All doctors" : doctorOptional ? "Any doctor of the department" : "Choose doctor"}</option>
        {unique.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </SelectField>
    </>
  );
}
