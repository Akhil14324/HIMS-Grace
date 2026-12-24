/** Shared handling for the administration server actions. */
import "server-only";
import { revalidatePath } from "next/cache";

import { Prisma } from "@/generated/prisma/client";

import { requireActor } from "./current";
import { Invalid } from "./errors";
import { AccessDenied, type Actor } from "./service";

export interface ActionState {
  error?: string;
  message?: string;
}

export async function runAction(
  form: FormData,
  work: (actor: Actor, field: (name: string) => string) => Promise<string | void>,
): Promise<ActionState> {
  const actor = await requireActor();
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value : "";
  };
  try {
    const message = await work(actor, field);
    revalidatePath("/administration", "layout");
    revalidatePath("/departments");
    return { message: message ?? "Saved." };
  } catch (error) {
    if (error instanceof AccessDenied || error instanceof Invalid) return { error: error.message };
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") return { error: "That code, ID or assignment already exists." };
      if (error.code === "P2003" || error.code === "P2025") return { error: "That record does not exist or does not belong there." };
    }
    throw error;
  }
}
