/** Runs on every page before React starts, also on those Next.js sends without our layout. */
import { bindBareTab } from "@/modules/identity/tab-login";

bindBareTab();
