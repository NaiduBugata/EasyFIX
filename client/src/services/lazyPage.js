// Pages that are fetched when they are opened. A browser remembers a page file it could not fetch until the page is loaded again,
// so one lost connection (or an update of EasyFIX while the page was open) used to keep that page broken. Here the page is
// loaded again by itself as soon as EasyFIX answers, at most once in half a minute.
import { lazy } from "react";

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const RELOADED = "easyfix.reloaded";

/** The file of a page did not arrive or belongs to another version; the page itself is not at fault. */
export const isPageFile = (e) =>
  Boolean(e?.pageFile) || /dynamically imported|importing a module|module script|preload CSS|does not provide an export|Outdated Optimize/i.test(e?.message || "");

async function reachable() {
  try {
    return (await fetch("/manifest.webmanifest", { cache: "no-store" })).ok;
  } catch {
    return false;
  }
}

const reloadedLately = () => {
  try {
    return Date.now() - (Number(sessionStorage.getItem(RELOADED)) || 0) < 30000;
  } catch {
    // Without this note a reload could repeat without end.
    return true;
  }
};

/** `extra` marks a part that a page can do without: it is left out sooner than the page is loaded again. */
export const lazyPage = (load, extra = false) =>
  lazy(async () => {
    try {
      return await load();
    } catch (first) {
      await wait(400);
      try {
        return await load();
      } catch {}
      for (let turn = 1; !extra && turn <= 3 && !reloadedLately(); turn++) {
        if (await reachable()) {
          sessionStorage.setItem(RELOADED, String(Date.now()));
          location.reload();
          return new Promise(() => {});
        }
        await wait(1000 * turn);
      }
      throw Object.assign(new Error(first?.message || "The page file could not be fetched."), { pageFile: true, cause: first });
    }
  });
