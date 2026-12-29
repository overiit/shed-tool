import logo from "../src/shed.svg" with { type: "text" };
import page from "./welcome.html" with { type: "text" };

export function welcome(method: string, headers: Record<string, string>) {
  const nonce = crypto.randomUUID();
  return new Response(
    method === "HEAD"
      ? null
      : page.replace("SHED_LOGO", logo).replaceAll("SHED_NONCE", nonce),
    {
      headers: {
        ...headers,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex, nofollow",
      },
    },
  );
}
