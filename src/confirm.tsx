import { createRoot } from "react-dom/client";
import { Modal } from "./ui";

export function confirmAction(question: string) {
  return new Promise<boolean>((resolve) => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const finish = (answer: boolean) => {
      root.unmount();
      host.remove();
      resolve(answer);
    };
    root.render(
      <Modal title="Confirm action" close={() => finish(false)}>
        <p className="prose">{question}</p>
        <footer className="row">
          <div className="grow" />
          <button autoFocus onClick={() => finish(false)}>
            Cancel
          </button>
          <button className="primary" onClick={() => finish(true)}>
            Continue
          </button>
        </footer>
      </Modal>,
    );
  });
}
