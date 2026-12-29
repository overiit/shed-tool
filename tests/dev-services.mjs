import { desktop } from "./harness.mjs";
import {
  copyFileSync,
  rmSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

await desktop("dev-services", async ({ p, label, title, btn, repo, snap }) => {
  const file = (name) => join(repo, name);
  rmSync(file("project.godot"));
  writeFileSync(file(".git/info/exclude"), "node.exe\n");
  copyFileSync(process.execPath, file("node.exe"));
  writeFileSync(
    file("server.cjs"),
    [
      'const fs=require("node:fs");',
      'const app=require("node:http").createServer((req,res)=>res.end("Demo kitchen"));',
      'app.on("connection",()=>fs.writeFileSync("contacted","yes"));',
      'app.listen(0,"127.0.0.1",()=>{',
      ' const address="http://127.0.0.1:"+app.address().port;',
      ' fs.writeFileSync("address",address);',
      ' console.log("Local: "+address+"/?token=example");',
      ' console.log("Local: https://example.invalid:8000");',
      ' console.log("Waiting for assets...");',
      " const timer=setInterval(()=>{",
      '   if(!fs.existsSync("ready"))return;',
      "   clearInterval(timer);",
      '   process.stdout.write("Local: \\u001b[32mhttp://127.");',
      '   setTimeout(()=>console.log(address.slice(11)+"/\\u001b[0m"),120);',
      '   const second=setInterval(()=>{if(fs.existsSync("second")){clearInterval(second);const api=require("node:http").createServer((req,res)=>res.end("Orders"));api.listen(0,"127.0.0.1",()=>{const address="http://127.0.0.1:"+api.address().port;fs.writeFileSync("api",address);console.log("API ("+address+").");});}},100);',
      '   const stop=setInterval(()=>{if(fs.existsSync("finish")){clearInterval(stop);app.close(()=>fs.writeFileSync("offline","yes"));}},100);',
      " },100);",
      " setInterval(()=>{},20000);",
      "});",
    ].join("\n"),
  );
  writeFileSync(
    file("test.cjs"),
    'if(!require("node:fs").existsSync("fixed")) {console.log("Checking recipes\\n".repeat(1500));console.clear();console.error("Recipe total did not match"); process.exitCode=5}',
  );
  await title("Refresh");
  await delay(1100);
  await label("Message").fill("Suggest kitchen commands");
  await title("Send");
  await btn("Review action: Test kitchen");
  await label("Action name").fill("Kitchen server");
  await label("Shell command").fill("node server.cjs");
  await p.locator(".shortcutField select").selectOption("run");
  await btn("Save shortcut");
  await title("Run and build options");
  await btn("Set up tests");
  await btn("Enter a command");
  await label("Action name").fill("Recipe tests");
  await label("Shell command").fill("node test.cjs");
  await btn("Save shortcut");
  await btn("Run current version");
  const rows = p.locator(".xterm-rows:visible");
  const link = p.locator(".statusBar .serviceLink");
  const failed = p.locator(".statusBar .checkFailure");
  await rows
    .getByText(/Waiting for assets/)
    .first()
    .waitFor();
  assert.equal(await link.count(), 0);
  writeFileSync(file("ready"), "yes");
  await link.waitFor();
  const url = readFileSync(file("address"), "utf8");
  assert.equal(await link.getAttribute("title"), "Open " + url + " in browser");
  assert(!existsSync(file("contacted")));
  assert.equal(await (await fetch(url)).text(), "Demo kitchen");
  await btn("Hide");
  await btn("Test");
  await failed.waitFor();
  await btn("Hide");
  await link.waitFor();
  await snap("service-active");
  await failed.click();
  await rows
    .getByText(/Recipe total did not match/)
    .first()
    .waitFor();
  await btn("Close Recipe tests");
  if (await p.locator(".terminalPanel:visible").count()) await btn("Hide");
  await failed.click();
  await p
    .locator(".recentOutput")
    .filter({ hasText: "Recipe total did not match" })
    .waitFor();
  assert.ok(!(await p.locator(".recentOutput").innerText()).includes(repo));
  await snap("service-failed");
  await p.keyboard.press("Escape");
  if (await p.locator(".terminalPanel:visible").count()) await btn("Hide");
  writeFileSync(file("fixed"), "yes");
  await btn("Test");
  await failed.waitFor({ state: "detached" });
  await p.locator(".playCurrent").getByText("Tests passed").waitFor();
  await btn("Hide");
  await title("Run and build options");
  await btn("Review test command");
  await label("Shell command").fill("ping -n 40 127.0.0.1");
  await btn("Save shortcut");
  await btn("Test");
  await p.locator(".playCurrent").getByText("Stop tests").click();
  await p.locator(".playCurrent").getByText("Tests: stopped").waitFor();
  assert.equal(await failed.count(), 0);
  await btn("Hide");
  const build = async () => {
    await title("Run and build options");
    await p
      .locator(".launchList:visible")
      .getByText("Build app", { exact: false })
      .first()
      .click();
  };
  await build();
  await btn("Enter a command");
  await label("Action name").fill("Kitchen build");
  await label("Shell command").fill("echo Assets missing & exit 7");
  await btn("Save shortcut");
  await build();
  await failed.filter({ hasText: "Build failed" }).waitFor();
  await btn("Close Kitchen build");
  await failed.click();
  await p
    .locator(".recentOutput")
    .filter({ hasText: "Assets missing" })
    .waitFor();
  await btn("Dismiss result");
  await failed.waitFor({ state: "detached" });
  await link.waitFor();
  if (await p.locator(".terminalPanel:visible").count()) await btn("Hide");
  writeFileSync(file("finish"), "yes");
  for (let i = 0; i < 80 && !existsSync(file("offline")); i++) await delay(100);
  assert.ok(existsSync(file("offline")));
  await link.click();
  await p
    .getByText(/local server is not responding/)
    .first()
    .waitFor();
  writeFileSync(file("second"), "yes");
  await title("Open local server");
  const choices = p.locator(".launchList:visible .serviceLink");
  assert.equal(await choices.count(), 2);
  const api = readFileSync(file("api"), "utf8");
  assert.equal(await (await fetch(api)).text(), "Orders");
  assert.deepEqual(await choices.allTextContents(), [
    url.slice(7),
    api.slice(7),
  ]);
  await p.keyboard.press("Escape");
  await p
    .locator(".playCurrent")
    .getByRole("button", { name: "Stop", exact: true })
    .click();
  await link.waitFor({ state: "detached" });
  console.log(
    "Live server, safe links, offline check, retained failure log, passing retest and Stop passed.",
  );
});
