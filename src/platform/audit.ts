import type { BranchId, UserId } from "./identifiers";

/** Contract for audit logging (implemented in src/modules/audit). Never put clinical detail in metadata. */
export interface AuditEvent {
  actorId: UserId | null;
  branchId: BranchId | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface AuditRecorder {
  record(event: AuditEvent): Promise<void>;
}
