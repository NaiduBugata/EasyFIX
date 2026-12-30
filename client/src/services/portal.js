// Which portal somebody works in. The Super Admin uses the Admin's pages with more rights, at an address of its own.
import { useUI } from "../stores/ui";

const KEY = "easyfix.admin.location";
export const slugOf = (user) => user?.slug || user?.role || "customer";
/** The server names the role "super_admin". Pages ask for the Admin's work with `role` and for the wider rights with `super`. */
export const asPortal = (user) => (user.role === "super_admin" ? { ...user, role: "admin", super: true, slug: "super-admin" } : { ...user, slug: user.role });
/** The address of the administrative portal that is open. */
export const adminBase = () => (location.pathname.startsWith("/super-admin") ? "/super-admin" : "/admin");
export const may = (user, permission) => Boolean(!permission || user?.super || user?.permissions?.includes(permission));

// The one location an administrator is looking at; empty means all they may see. It is forgotten with the browser tab.
const read = () => {
  try {
    return sessionStorage.getItem(KEY) || "";
  } catch {
    return "";
  }
};
let chosen = read();
export const chosenLocation = () => (/^\/(super-)?admin(\/|$)/.test(location.pathname) ? chosen : "");
export function chooseLocation(id) {
  chosen = id;
  try {
    id ? sessionStorage.setItem(KEY, id) : sessionStorage.removeItem(KEY);
  } catch {}
  useUI.setState({ location: id });
}
/** Reads everything the signed-in person may see. A location that is no longer assigned is let go. */
export async function readState(api) {
  const place = chosenLocation();
  try {
    return await api.get("/state", place ? { params: { location: place } } : undefined);
  } catch (e) {
    if (!place || ![403, 404].includes(e.response?.status)) throw e;
    chooseLocation("");
    return api.get("/state");
  }
}
