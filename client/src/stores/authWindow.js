// The one controller of signing in, for all five portals. Nothing opens unless somebody asks for it, and once it is closed it stays closed.
// While the window is open it has an entry of its own in the browser's history, so Back closes it and stays on the page.
import { create } from "zustand";
import { useUI } from "./ui";

export const LEAVE = 380;
const MARK = "easyfixSignIn";
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const CLOSED = { portal: "", view: "", next: "", split: "", leaving: false, signal: null };

export const useAuthWindow = create(() => ({
  ...CLOSED,
  // What somebody wanted to do that needs an account: { portal, view, why, next }. It shows a short notice, never the form.
  need: null,
}));
const { getState: now, setState: set } = useAuthWindow;

let live = ""; // the history entry of the window that is open
let abort = null;
let timer = 0;
let waiting = null; // runs when the browser has gone back
let guard = null; // asks before something half-filled is lost
let intent = null; // a link asked for this form on the page that opens next

const marked = () => history.state?.[MARK];
const push = () => history.pushState({ ...history.state, idx: (history.state?.idx ?? 0) + 1, [MARK]: live }, "");

export const splitAuth = (split) => set({ split });
export const guardAuth = (ask) => (guard = ask);
export const isAsking = () => Boolean(now().view) && !now().leaving;

/** Opens the form. Only a button or link that says so may call this. */
export function openAuth({ portal = "customer", view = "login", next = "" } = {}) {
  if (waiting) {
    const before = waiting;
    waiting = () => (before(), openAuth({ portal, view, next }));
    return;
  }
  clearTimeout(timer);
  if (!isAsking()) {
    abort = new AbortController();
    guard = null;
    if (!live) {
      live = String(Date.now());
      push();
    }
  }
  set({ portal, view, next, leaving: false, need: null, signal: abort.signal });
}

/** Opens the form, or first says why an account is needed and leaves the choice to the person. */
export const askSignIn = ({ why, ...options } = {}) => (why ? set({ need: { ...options, why } }) : openAuth(options));
export const dropNeed = () => set({ need: null });

/** The form a link asked for on the page it leads to. It is kept in memory only, so a refresh opens nothing. */
export const intendAuth = (options) => (intent = options);
export const takeIntent = (portal) => {
  const wanted = intent?.portal === portal ? intent : null;
  intent = null;
  return wanted;
};

function leave() {
  live = "";
  guard = null;
  abort?.abort();
  useUI.getState().update({ error: "" });
  set({ leaving: true, split: "" });
  clearTimeout(timer);
  timer = setTimeout(() => set(CLOSED), still() ? 0 : LEAVE);
}

/** Closes the form; `then` runs as soon as the page underneath is back in charge. */
export function dismissAuth(then) {
  const go = () => {
    if (!isAsking()) return then?.();
    const back = marked() === live;
    leave();
    if (!back) return then?.();
    waiting = then || (() => {});
    history.back();
  };
  guard && isAsking() ? guard(go) : go();
}

/** Signed in: `go` moves on and takes the place of the window's history entry; without it the entry is dropped. */
export function finishAuth(go, moves) {
  guard = null;
  if (go) return leave(), go();
  if (moves) return leave();
  dismissAuth();
}

addEventListener("popstate", (e) => {
  const mark = e.state?.[MARK];
  if (waiting) {
    const go = waiting;
    waiting = null;
    return go();
  }
  if (live) {
    if (mark === live) return;
    if (!guard) return leave();
    push();
    return guard(() => ((guard = null), dismissAuth()));
  }
  // Forward, onto a window that was closed: it stays closed.
  if (mark) history.back();
});
// The page was loaded again while the window was open.
if (marked() && history.state.idx > 0) history.back();
