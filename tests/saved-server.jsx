import "./join-browser";
import { savedHosts, remember } from "../src/hosts";

window.changeSavedName = async (nickname) => {
  const [host] = await savedHosts();
  await remember({ ...host, nickname }, true);
};
window.signInExposed = async () => {
  const [host] = await savedHosts();
  return (
    document.body.innerHTML.includes(host.key) ||
    [...document.querySelectorAll("input")].some((input) =>
      input.value.includes(host.key),
    )
  );
};
