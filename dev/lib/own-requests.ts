// This server has no login: whoever can call it can read and change every
// saved database. It only listens on this computer, but a website open in the
// browser can still call it, either directly or through a domain name that it
// points at 127.0.0.1. So the API answers only when the address is this
// computer's own and the call doesn't come from another page.

const OWN_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export function isOwnRequest(headers: Headers): boolean {
  const host = headers.get("host") ?? "";
  if (!OWN_HOST.test(host)) return false;

  // Browsers send this; "none" is an address typed by the user.
  const site = headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;

  // Missing on plain GETs and from tools such as curl.
  const origin = headers.get("origin");
  return origin === null || origin.toLowerCase() === `http://${host.toLowerCase()}`;
}
