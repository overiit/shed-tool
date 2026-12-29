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
    if (!picker) {
      if (build.bytes > 128 * 1024 * 1024)
        throw Error(
          "Use Shed desktop to save builds larger than 128 MiB privately.",
        );
      const parts: Blob[] = [];
      await downloadBuild(
        config,
        build,
        signal,
        async (bytes) => {
          parts.push(new Blob([bytes]));
        },
        progress,
      );
      signal.throwIfAborted();
      const link = document.createElement("a");
      link.download = name;
      link.href = URL.createObjectURL(
        new Blob(parts, { type: "application/zip" }),
      );
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      return true;
    }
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
