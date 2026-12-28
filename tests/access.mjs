import { desktop } from "./harness.mjs";

await desktop("access", async ({ p, label, title }) => {
  await title("Read-only review");
  for (const [index, kind] of ["command", "tool"].entries()) {
    await label("Message").fill("Blocked " + kind + " fixture");
    await title("Send");
    await p
      .getByText("Cannot list files.", { exact: true })
      .nth(index)
      .waitFor();
    await p
      .getByRole("alert")
      .filter({ hasText: "Chat retries cannot grant approval" })
      .nth(index)
      .waitFor();
  }
  if (await p.getByText(/Under-development features/).count())
    throw Error("Unexpected startup warning");
  console.log("Sandbox flags and noninteractive approval warning verified");
});
