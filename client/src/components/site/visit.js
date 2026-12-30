// Which page of the marketplace an address shows, how it was reached, and where on it the reader was.
import { useLayoutEffect, useRef } from "react";
import { useNavigationType } from "react-router-dom";

/** What an address shows: a service, a category, or one of the pages they are opened from. */
const read = ({ pathname, search }) => {
  const path = pathname.replace(/(.)\/$/, "$1");
  const id = path.match(/^\/services\/([^/]+)$/)?.[1];
  if (id) return { kind: "service", id: decodeURIComponent(id) };
  const category = path === "/services" && new URLSearchParams(search).get("category");
  if (category) return { kind: "category", id: category };
  return { kind: { "/": "landing", "/services": "home", "/categories": "categories", "/all-services": "all" }[path] || path };
};
const scrolls = new Map();

/** How the page on the screen was reached. */
export const arrival = { type: "POP" };

/** The name of the page. It stays the same while a list is searched or filtered. */
export function useVisit(location) {
  const type = useNavigationType();
  arrival.type = type;
  // A list changes in place while it is filtered.
  const quiet = type === "REPLACE" && location.state?.quiet;

  // A new page starts at its top; going back returns to where the page was left.
  useLayoutEffect(() => {
    const before = history.scrollRestoration;
    history.scrollRestoration = "manual";
    return () => {
      history.scrollRestoration = before;
    };
  }, []);
  const path = useRef(null);
  const { kind, id } = read(location);
  const page = kind + (id || "");
  useLayoutEffect(() => {
    const kept = type === "POP" && scrolls.get(location.key);
    const target = location.hash && document.getElementById(location.hash.slice(1));
    if (kept) window.scrollTo(0, kept);
    else if (target) target.scrollIntoView();
    else if (path.current !== page && !quiet) window.scrollTo(0, 0);
    path.current = page;
    const keep = () => scrolls.set(location.key, scrollY);
    addEventListener("scroll", keep, { passive: true });
    return () => removeEventListener("scroll", keep);
  }, [location.key, page, location.hash]);
  return page;
}
