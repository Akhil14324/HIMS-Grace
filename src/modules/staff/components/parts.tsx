/** Parts shared by the staff screens. */
import { SelectField, TextField } from "@/components/shared/fields";
import { Choose, Labels, Links } from "@/components/shared/sections";
import { permits, type Actor } from "@/modules/access/service";

import { EMPLOYMENT_LABEL } from "../policy";

export const STAFF_ROLES = "Staff records are open to HR, the Hospital Admin and Department Managers. Your own shifts and leave are under My Work.";

export const StaffNav = ({ actor }: { actor: Actor }) => (
  <Links label="Staff" links={[["/operations/staff", "People"], ["/operations/staff/roster", "Roster"], ["/operations/staff/attendance", "Attendance"], permits(actor, "staff", "approve") && ["/operations/staff/leave", "Leave"], ["/my-work/shifts", "My shifts"]]} />
);

const at = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? "";
interface Of { number: string; name: string; designation: string; departmentId: string | null; phone: string | null; emergencyContact: string | null; employment: string; joinedOn: Date | null; leftOn: Date | null; registrationNumber: string | null; registrationValidTo: Date | null; user?: { employeeId: string | null } | null }

export const PersonFields = ({ of, departments }: { of?: Of; departments: { id: string; name: string }[] }) => (
  <>
    <TextField label="Staff number" name="number" required maxLength={30} defaultValue={of?.number} className="w-32" /><TextField label="Name" name="name" required maxLength={120} defaultValue={of?.name} />
    <TextField label="Designation" name="designation" required maxLength={80} defaultValue={of?.designation} />
    <SelectField label="Department" name="departmentId" defaultValue={of?.departmentId ?? ""}><Choose first="None" rows={departments} /></SelectField>
    <SelectField label="Employment" name="employment" defaultValue={of?.employment ?? "PERMANENT"}><Labels of={EMPLOYMENT_LABEL} /></SelectField>
    <TextField label="Phone" name="phone" maxLength={20} defaultValue={of?.phone ?? ""} className="w-40" /><TextField label="Emergency contact" name="emergencyContact" maxLength={120} defaultValue={of?.emergencyContact ?? ""} />
    <TextField label="Joined on" name="joinedOn" type="date" defaultValue={at(of?.joinedOn)} className="w-40" /><TextField label="Left on" name="leftOn" type="date" defaultValue={at(of?.leftOn)} className="w-40" />
    <TextField label="Council registration" name="registrationNumber" maxLength={60} defaultValue={of?.registrationNumber ?? ""} /><TextField label="Registration valid to" name="registrationValidTo" type="date" defaultValue={at(of?.registrationValidTo)} className="w-40" />
    <TextField label="Employee ID of their login" name="employeeId" maxLength={60} defaultValue={of?.user?.employeeId ?? ""} />
  </>
);
