/**
 * Who an AI connector is acting for during one tool call. `readSession` in the identity service looks here first,
 * so the application's own actions and services run as that person, with that person's permissions.
 * Only the /api/mcp route sets it, after checking the token.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import type { CurrentUser } from "@/modules/identity/service";

// On globalThis so that every bundle of the server sees the same store.
const holder = globalThis as unknown as { himsAgent?: AsyncLocalStorage<CurrentUser> };
const store = (holder.himsAgent ??= new AsyncLocalStorage<CurrentUser>());

export const agentUser = () => store.getStore() ?? null;
export const asAgent = <T>(user: CurrentUser, work: () => Promise<T>) => store.run(user, work);
