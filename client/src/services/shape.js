// The lists every page counts on. An answer from an older record or a half-finished one gets empty lists instead of missing ones,
// so one absent value cannot take a whole page away.
import { asPortal } from "./portal";

const LISTS = {
  "/state": ["jobs", "workers", "offers", "skills", "accounts", "timeline", "quotes", "reviews", "addresses", "disputes"],
  "/catalog": ["services", "items", "professions", "localities"],
};

export function shaped(path, data) {
  const lists = LISTS[path];
  if (!lists) return data;
  if (!data || typeof data !== "object" || (path === "/state" && !data.user)) throw new Error("The server's answer was incomplete.");
  const whole = { ...data };
  for (const key of lists) whole[key] = Array.isArray(data[key]) ? data[key].filter(Boolean) : [];
  if (path === "/state") whole.user = asPortal(data.user);
  if (path === "/catalog") whole.items = whole.items.map((x) => ({ ...x, professions: x.professions || [], pricing: x.pricing || {} }));
  return whole;
}
