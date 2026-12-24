import { test as setup } from "@playwright/test";

import { signIn } from "./helpers";

setup("sign in as an ordinary member of staff", async ({ page }) => {
  await signIn(page, "STAFF");
  await page.context().storageState({ path: "test-results/.auth/staff.json" });
});
