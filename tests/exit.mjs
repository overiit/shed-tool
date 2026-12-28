import { desktop } from "./harness.mjs";
await desktop("exit", async ({ p, title }) => {
  await title("Terminal");
  await p.locator(".xterm-rows:visible").getByText(/>/).first().waitFor();
  await p.keyboard.type("exit 7");
  await p.keyboard.press("Enter");
  await p
    .locator(".xterm-rows:visible")
    .getByText(/Process exited with code 7/)
    .first()
    .waitFor({ timeout: 5000 });
  console.log("Shell reported natural exit");
});
