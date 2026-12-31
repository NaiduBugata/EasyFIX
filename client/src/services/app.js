// The query client, the brand and the one way the interface sends changes, shared by the portals and the sign-in pages.
import { QueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { closeAll } from "./push";
import { chooseLocation, readState } from "./portal";
import { forgetPlace } from "../stores/choice";
import { useUI } from "../stores/ui";

export const brand = await fetch("/manifest.webmanifest")
  .then((r) => r.json())
  .catch(() => ({ name: "EasyFIX", icons: [{ src: "/mark.svg" }] }));
export const icon = document.createElement("link");
icon.rel = "icon";
icon.href = brand.icons[0].src;
document.head.append(icon);

export const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
// Asks again for what is on the screen. The sign-in and the profile photo do not change with ordinary work.
// Requests that arrive while one is under way share a single next one, which starts after the change they are about.
let current = null, following = null;
export const refresh = () => {
  if (current) return (following ??= current.then(() => ((following = null), refresh())));
  current = client.invalidateQueries({ refetchType: "active", predicate: (q) => !["session", "photo"].includes(q.queryKey[0]) }).finally(() => (current = null));
  return current;
};
/** The regular question for news: people, bookings and messages. The catalog keeps its own, slower rhythm. */
export const poll = () => client.invalidateQueries({ refetchType: "active", predicate: (q) => !["session", "photo", "catalog", "public"].includes(q.queryKey[0]) }, { cancelRefetch: false });
export const update = useUI.getState().update;

export const PORTALS = ["super-admin", "admin", "agent", "worker", "customer"];
const LAST_PORTAL = "easyfix.portal";
/** The portal a signed-out visitor belongs to: the one in the address, else the one used last on this device. */
export function portalFrom(pathname = location.pathname) {
  const named = pathname.split("/")[1];
  if (PORTALS.includes(named)) return named;
  try {
    const last = localStorage.getItem(LAST_PORTAL);
    if (PORTALS.includes(last)) return last;
  } catch {}
  return "customer";
}
export function rememberPortal(portal) {
  try {
    localStorage.setItem(LAST_PORTAL, portal);
  } catch {}
}
/** Each portal's first page. A Customer starts at the services. */
export const homePath = (portal) => (portal === "customer" ? "/services" : "/" + portal);
/** Where somebody continues after signing in: a page of their own portal, or for a Customer the booking begun on the website. */
export const returnPath = (portal, from) => (typeof from === "string" && (from.startsWith("/" + portal + "/") || (portal === "customer" && /^\/services(\/|\?|$)/.test(from))) ? from : homePath(portal));
export const loginPath = (portal = portalFrom()) => "/" + portal + "/login";

export function errorMessage(e) {
  const detail = e.response?.data?.detail;
  if (typeof detail === "string" && detail !== "Action unavailable") return detail;
  if (Array.isArray(detail)) return detail.map((x) => (x.loc.at(-1) === "body" || x.msg.startsWith("Value error, ") ? "" : x.loc.at(-1) + ": ") + x.msg.replace(/^Value error, /, "")).join(". ");
  if (e.response?.status === 401) return "Invalid credentials. Check your email, username, or password.";
  if (e.response?.status === 429) return "Too many attempts. Try again later.";
  return (
    {
      403: "You do not have permission for this action.",
      409: "This was already updated. The latest details are shown now. Please check them and try again.",
      413: "The files are too large. Use smaller files.",
      422: "Check the submitted values.",
    }[e.response?.status] || e.message || "Action failed"
  );
}
export const fail = (e) => update({ error: errorMessage(e) });

let leftByChoice = false;
/** Somebody who signed out does not want to go back to the page they left. */
export const signedOutByChoice = () => leftByChoice;
const pending = new Set();
const QUIET = ["login", "logout", "location", "customer/register", "worker/register", "admin/catalog/media"];
export async function send(path, data, done, onError, config) {
  const lock = path + "#" + (data?.action || "");
  if (pending.has(lock)) return false;
  pending.add(lock);
  try {
    update({ error: "", notice: "", busy: pending.size });
    const result = await api.post("/" + path, data, config);
    if (path === "login") {
      // The window was closed while the answer was on its way: nobody is signed in behind it.
      if (config?.signal?.aborted) return await api.post("/logout", {}).catch(() => {}), false;
      leftByChoice = false;
      forgetPlace();
      await client.cancelQueries();
      client.removeQueries({ queryKey: ["state"] });
      const nextSession = await api.get("/session");
      client.setQueryData(["session"], nextSession);
      if (nextSession?.authenticated) {
        await client.fetchQuery({ queryKey: ["state"], queryFn: () => readState(api) });
      }
      done?.(result);
      return true;
    }
    if (path === "logout") {
      leftByChoice = true;
      forgetPlace();
      chooseLocation("");
      closeAll().catch(() => {});
      await client.cancelQueries();
      client.setQueryData(["session"], { authenticated: false, needsRefresh: false });
      client.removeQueries({ queryKey: ["state"] });
      update({ error: "", notice: "" });
      done?.(result);
      return true;
    }
    done?.(result);
    if (!path.endsWith("/register") || client.getQueryData(["state"])) await refresh();
    if (!QUIET.includes(path)) update({ notice: "Saved" });
    return true;
  } catch (e) {
    if (config?.signal?.aborted) return false;
    const msg = errorMessage(e);
    update({ error: msg });
    onError?.(msg, e);
    if ([403, 404, 409].includes(e.response?.status)) await refresh();
    return false;
  } finally {
    pending.delete(lock);
    update({ busy: pending.size });
  }
}
