import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Team } from "../src/Team";
import { ConnectServer } from "../src/ConnectServer";
import { Workspace } from "../src/session";
import { load, newChat } from "../src/state";
import {
  SyncClient,
  type Config,
  type Session,
  type SyncEvent,
  type Presence,
} from "./client";

const probe = {
  newChat,
  notices: [] as string[],
  async workspace(config: Config) {
    const key = "sync-integration";
    const ws = new Workspace(
      key,
      await load(key),
      () => {},
      (s) => probe.notices.push(s),
    );
    Object.assign(window, { ws });
    await ws.connect(config);
  },
  events: [] as SyncEvent[],
  peers: [] as Presence[],
  client: undefined as SyncClient | undefined,
  connect: undefined as
    ((config: Config, after?: number) => Promise<void>) | undefined,
};
Object.assign(window, { probe });
function View() {
  const [opening, show] = useState(false);
  const [config, C] = useState<Config>(),
    [session, S] = useState<Session>(),
    [status, A] = useState("Local"),
    [peers, P] = useState<Presence[]>([]);
  async function connect(config: Config, after = 0) {
    const client = new SyncClient(config, {
      onEvents: (events) => {
        probe.events.push(...events);
      },
      onStatus: A,
      onPeers: (peers) => {
        probe.peers = peers;
        P(peers);
      },
    });
    const result = await client.start(after);
    probe.client?.stop();
    probe.client = client;
    C(client.config);
    S(result);
    show(false);
  }
  probe.connect = connect;
  return (
    <dialog open style={{ margin: "auto", inset: 0 }} className="surfaceDialog">
      <div className="dialogbody">
        <header className="row">
          <h2>{opening ? "Server projects" : "Team sync"}</h2>
        </header>
        {opening ? (
          <ConnectServer
            busy={false}
            clearError={() => {}}
            initial={{ url: "", nickname: "" }}
            hosts={[]}
            saved={connect}
            submit={(read) => void read().then((c) => connect(c))}
          />
        ) : (
          <Team
            openServers={() => show(true)}
            client={probe.client}
            config={config}
            session={session}
            status={status}
            peers={peers}
            connect={(config) => connect(config)}
            disconnect={() => {
              probe.client?.stop();
              probe.client = undefined;
              C(undefined);
              S(undefined);
            }}
            notify={console.log}
          />
        )}
      </div>
    </dialog>
  );
}
createRoot(document.getElementById("root")!).render(<View />);
