import { useLayoutEffect, useMemo, useRef, type PointerEvent } from "react";
import type { Workspace } from "./session";
import type { Chat } from "./state";
import type { Repo } from "./native";
import { changedPaths } from "./FileActivity";
import { hiddenChanges, hideChanges, privateRunPath } from "./private-paths";

type Interaction = {
  draft?: { field: HTMLTextAreaElement; value: string; until: number };
  cursor?: { x: number; y: number };
};
export function usePresence(
  ws: Workspace,
  chat: Chat,
  repo: Pick<Repo, "changes" | "root">,
  active: boolean,
) {
  const { root, changes } = repo;
  const { client } = ws;
  const { branch } = chat;
  const shared =
    !!client &&
    !!client.config.projectId &&
    client.config.projectId === ws.p.config?.projectId &&
    !chat.privateChat &&
    !ws.isPrivate(chat.id);
  const visible = shared && active && ws.status === "Connected";
  const cursor = visible && client.config.shareCursor === true;
  const typing =
    visible &&
    client.config.shareTyping === true &&
    !chat.attachments.length &&
    !chat.draft.includes("@");
  const filenames =
    shared &&
    client.config.shareFilenames === true &&
    !privateRunPath(root, ws.p.privateRuns);
  const paths = useMemo(
    () => (filenames ? changedPaths(changes).slice(0, 80) : undefined),
    [filenames, changes],
  );
  const input = useRef<Interaction>({});
  useLayoutEffect(() => {
    if (
      changes.length &&
      (chat.privateChat || !ws.p.config) &&
      !hiddenChanges(root)
    )
      hideChanges(root);
  }, [chat.privateChat, ws.p.config, changes, root]);
  useLayoutEffect(() => {
    return () => client?.leave();
  }, [client, root]);
  useLayoutEffect(() => {
    input.current = {};
  }, [client, root, branch, chat.id, visible, typing, cursor]);
  useLayoutEffect(() => {
    if (!client) return;
    const publish = () => {
      if (client !== ws.client) return;
      if (
        !client.config.projectId ||
        ws.p.config?.projectId !== client.config.projectId
      )
        return client.leave();
      if (!shared || chat.privateChat || ws.isPrivate(chat.id)) {
        client.presence({ branch });
        return;
      }
      const state = input.current;
      if (
        state.draft &&
        (!typing ||
          state.draft.until <= Date.now() ||
          document.activeElement !== state.draft.field ||
          state.draft.value !== chat.draft ||
          chat.attachments.length ||
          chat.draft.includes("@"))
      )
        state.draft = undefined;
      client.presence({
        branch,
        thread: visible ? chat.id : undefined,
        ...(cursor ? state.cursor : undefined),
        typing: state.draft?.value.slice(0, 1024),
        files:
          paths &&
          !privateRunPath(root, ws.p.privateRuns) &&
          !hiddenChanges(root)
            ? paths
            : undefined,
      });
    };
    const reset = () => {
      input.current = {};
      publish();
    };
    publish();
    const id = setInterval(publish, 500);
    window.addEventListener("blur", reset);
    document.addEventListener("visibilitychange", reset);
    return () => {
      clearInterval(id);
      window.removeEventListener("blur", reset);
      document.removeEventListener("visibilitychange", reset);
    };
  }, [
    client,
    ws,
    root,
    chat,
    branch,
    active,
    visible,
    typing,
    cursor,
    paths,
    shared,
  ]);
  return {
    onTyping: typing
      ? (field: HTMLTextAreaElement) => {
          input.current.draft =
            field.value && !field.value.includes("@")
              ? { field, value: field.value, until: Date.now() + 6000 }
              : undefined;
        }
      : undefined,
    onPointerMove: cursor
      ? (e: PointerEvent) => {
          input.current.cursor =
            e.target instanceof Element &&
            e.target.closest(".feed,.composer") &&
            !e.target.closest("dialog,[data-private-chat]")
              ? { x: e.clientX / innerWidth, y: e.clientY / innerHeight }
              : undefined;
        }
      : undefined,
  };
}
