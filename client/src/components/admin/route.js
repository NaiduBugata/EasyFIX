// Filters that live in the address, so the sidebar, a refresh and the browser's Back button all agree.
import { useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";

function useQuery() {
  const { search, pathname } = useLocation();
  const navigate = useNavigate();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const write = (change, replace = true) => {
    const next = new URLSearchParams(window.location.search);
    change(next);
    const text = next.toString();
    navigate(pathname + (text ? "?" + text : ""), { replace });
  };
  return [params, write];
}

export function useRouteFilters(blank) {
  const [params, write] = useQuery();
  const text = Object.keys(blank).map((k) => (params.has(k) ? params.get(k) : blank[k])).join("\u0000");
  const value = useMemo(() => Object.fromEntries(Object.keys(blank).map((k, i) => [k, text.split("\u0000")[i]])), [text]);
  const set = (next) => write((p) => Object.keys(blank).forEach((k) => (next[k] === blank[k] || next[k] == null ? p.delete(k) : p.set(k, next[k]))));
  return [value, set];
}

export function useRouteValue(key, fallback = "") {
  const [f, set] = useRouteFilters({ [key]: fallback });
  return [f[key], (v) => set({ [key]: v })];
}

/** The record that is open, named in the address (#worker-…). Opening adds a step, so the browser's Back button closes it and the filters stay. */
export function useHashRecord(prefix) {
  const location = useLocation();
  const navigate = useNavigate();
  const m = location.hash.match(new RegExp("^#" + prefix + "-(.+)$"));
  const id = m ? decodeURIComponent(m[1]) : null;
  return [id, (next) => {
    if (next) navigate({ search: location.search, hash: prefix + "-" + encodeURIComponent(next) }, { replace: Boolean(id), state: { opened: !id || Boolean(location.state?.opened) } });
    else if (location.state?.opened) navigate(-1);
    else if (location.hash) navigate(location.pathname + location.search, { replace: true });
  }];
}

export function useRouteFlag(key) {
  const [params, write] = useQuery();
  return [params.has(key), (on) => write((p) => (on ? p.set(key, "1") : p.delete(key)))];
}
