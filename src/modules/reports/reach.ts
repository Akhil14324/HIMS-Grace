/** Whether a person may open a report at a branch, and which of its rows. Pure; it fails closed. */
import type { Action, Resource } from "@/modules/access/catalogue";
import { grantsFor, type Grant } from "@/modules/access/policy";

import type { Level, Who } from "./define";

export interface Place { id: string; hospitalId: string }
export interface Reach {
  /** Null: the whole branch. */
  departments: string[] | null;
  /** Only what the person recorded. */
  own: boolean;
}

function held(grants: Grant[], resource: Resource, action: Action, branch: Place, level: Level): string[] | null {
  const departments: string[] = [];
  for (const g of grantsFor(grants, resource, action)) {
    if (g.scope === "INSTALLATION" || (g.scope === "HOSPITAL" && g.hospitalId === branch.hospitalId)) return null;
    if (level === "hospital" || g.branchId !== branch.id) continue;
    if (g.scope === "BRANCH" || (g.scope === "DEPARTMENT" && (level === "counter" || level === "own"))) return null;
    if (g.scope === "DEPARTMENT" && level === "department") departments.push(g.departmentId!);
  }
  return departments;
}

export function reachOf(grants: Grant[], who: Who[], branch: Place): Reach | null {
  let own = false;
  const departments = new Set<string>();
  for (const { needs, at } of who) {
    const each = needs.map(([resource, action]) => held(grants, resource, action, branch, at));
    // Every permission must hold in the same place.
    const both = each.reduce((a, b) => (a === null ? b : b === null ? a : a.filter((d) => b.includes(d))), null);
    if (both === null) {
      if (at !== "own") return { departments: null, own: false };
      own = true;
    } else for (const d of both) departments.add(d);
  }
  if (own) return { departments: null, own };
  return departments.size ? { departments: [...departments], own: false } : null;
}

/** For columns shown only to people who hold a permission in the whole branch. */
export const mayAtBranch = (grants: Grant[], [resource, action]: [Resource, Action], branch: Place) => held(grants, resource, action, branch, "branch") === null;
