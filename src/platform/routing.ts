import type { BranchId, DepartmentId, EncounterId, PatientId } from "./identifiers";

/** Contract for the Smart Department Routing Engine (not implemented). */
export interface RoutingRequest {
  branchId: BranchId;
  patientId: PatientId;
  encounterId: EncounterId;
  fromDepartmentId: DepartmentId;
  serviceCode: string;
  priority: "routine" | "urgent" | "emergency";
}

export interface RoutingDecision {
  toDepartmentId: DepartmentId;
  ruleId: string;
}

export interface DepartmentRouter {
  route(request: RoutingRequest): Promise<RoutingDecision>;
}

/** An item in a department work queue. */
export interface WorkItem {
  id: string;
  departmentId: DepartmentId;
  encounterId: EncounterId;
  status: "pending" | "in_progress" | "completed" | "cancelled";
  createdAt: Date;
}
