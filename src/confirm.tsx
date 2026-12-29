import { createRoot } from "react-dom/client";
import { Modal } from "./ui";

export async function confirmAction(question: string) {
  return (
    (await chooseAction("Confirm action", question, "Continue")) === "accept"
  );
}

export function chooseAction(
  title: string,
  question: string | React.ReactElement,
  accept: string,
  alternative?: string,
) {
  type Answer = "accept" | "alternative" | "cancel";
  return new Promise<Answer>((resolve) => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const finish = (answer: Answer) => {
      root.unmount();
      host.remove();
      resolve(answer);
    };
    root.render(
      <Modal title={title} close={() => finish("cancel")}>
        {typeof question === "string" ? (
          <p className="prose">{question}</p>
        ) : (
          question
        )}
        <footer className={alternative ? "row wrap choiceFooter" : "row wrap"}>
          <div className="grow" />
          <button autoFocus onClick={() => finish("cancel")}>
            Cancel
          </button>
          {alternative && (
            <button className="outline" onClick={() => finish("alternative")}>
              {alternative}
            </button>
          )}
          <button className="primary" onClick={() => finish("accept")}>
            {accept}
          </button>
        </footer>
      </Modal>,
    );
  });
}
