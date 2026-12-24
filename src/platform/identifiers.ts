/** Branded ID types so a Visit ID cannot be passed where a Patient ID is expected. */
type Brand<T, B extends string> = T & { readonly __brand: B };

/** Permanent Patient ID (UHID). */
export type PatientId = Brand<string, "PatientId">;
export type VisitId = Brand<string, "VisitId">;
export type EncounterId = Brand<string, "EncounterId">;
export type DepartmentId = Brand<string, "DepartmentId">;
export type BranchId = Brand<string, "BranchId">;
export type UserId = Brand<string, "UserId">;
