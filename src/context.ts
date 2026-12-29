import type { Chat, Message } from "./state";
import { localFile } from "./files";
export function chipsForThread(chat: Chat, rows: Message[]) {
  const files = rows.flatMap((row) => row.attachments);
  const body = [
    "# " + chat.title,
    chat.branch,
    ...rows.map((row) => "**" + row.author + "**\n" + row.text),
    ...files.map((a) =>
      [a.source || a.name, a.mark?.label, a.mark?.note].join(" "),
    ),
  ].join("\n\n");
  const attachments = [
    localFile(new File([body], "thread.md", { type: "text/markdown" })),
    ...files,
  ];
  return chat.privateChat
    ? attachments.map((a) => ({ ...a, privateChat: true }))
    : attachments;
}
