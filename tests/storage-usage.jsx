import React from "react";
import { createRoot } from "react-dom/client";
import { Storage } from "../src/Storage";
import { Modal } from "../src/ui";
import { SyncClient } from "../sync/client";
const host = createRoot(document.querySelector("#root"));
let client;
window.connectStorage = async ({ url, key }) => {
  client?.stop();
  client = new SyncClient({ url, key, nickname: "Alex" });
  const session = await client.start(0, undefined, true);
  host.render(
    <Modal title="Team sync" close={() => {}}>
      <Storage client={client} owner={session.owner} notify={() => {}} />
    </Modal>,
  );
};
window.stopSync = () => client.stop();
