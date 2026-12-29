import { invoke, isTauri } from "@tauri-apps/api/core";
import { checkBuild, downloadBuild } from "../sync/artifact";
import type { Config } from "../sync/client";
import type { RunnerBuild } from "../sync/runner-api";
import { call } from "./native";

export async function saveBuild(
  config: Config,
  build: RunnerBuild,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  checkBuild(build);
  const name = build.name;
  if (isTauri()) {
    const id = crypto.randomUUID();
    if (
      !(await call<boolean>("artifact", "", "start", {
        id,
        name,
        bytes: build.bytes,
      }))
    )
      return false;
    try {
      signal.throwIfAborted();
      await downloadBuild(
        config,
        build,
        signal,
        (bytes) =>
          invoke<void>("write_build", bytes, {
            headers: { "x-shed-transfer": id },
          }),
        progress,
      );
      await call("artifact", "", "finish", { id });
    } catch (e) {
      await call("artifact", "", "cancel", { id }).catch(() => {});
      throw e;
    }
  } else {
    const picker = (
      window as Window & {
        showSaveFilePicker?: (options: {
          suggestedName: string;
        }) => Promise<FileSystemFileHandle>;
      }
    ).showSaveFilePicker;
    if (!picker)
      throw Error(
        "Use Shed desktop or a browser with Save As support to save privately.",
      );
    const handle = await picker.call(window, { suggestedName: name });
    if (!/\.zip$/i.test(handle.name)) throw Error("Choose a ZIP filename.");
    const output = await handle.createWritable();
    try {
      await downloadBuild(
        config,
        build,
        signal,
        (bytes) => output.write(bytes),
        progress,
      );
      await output.close();
    } catch (e) {
      await output.abort().catch(() => {});
      throw e;
    }
  }
  return true;
}
