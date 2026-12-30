// The one top bar of every portal: the role's own control on the left, one search in the middle, bell and profile on the right.
import { useEffect, useLayoutEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Bell, Menu, Search, X } from "lucide-react";
import { useUI } from "../../stores/ui";
import { usePageSearch } from "../../stores/pageSearch";
import "./topbar.css";

/** Back to the page before, or to `home` when there is none in EasyFIX. */
export function BackButton({ home }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  return (
    <button type="button" className="top-key" aria-label={t("Back")} title={t("Back")} onClick={() => (history.state?.idx > 0 ? nav(-1) : nav(home))}>
      <ArrowLeft size={19} aria-hidden="true" />
    </button>
  );
}

export function BellButton({ unread = 0 }) {
  const { t } = useTranslation();
  return (
    <button type="button" className="top-key top-bell" aria-haspopup="dialog" title={t("Notifications")} aria-label={t("Notifications") + ": " + unread} onClick={() => useUI.getState().update({ centre: true })}>
      <Bell size={19} aria-hidden="true" />
      {unread > 0 && <b aria-hidden="true">{unread > 99 ? "99+" : unread}</b>}
    </button>
  );
}

/** `results` turns the field into a list to choose from. A page's own search, when there is one, takes the field over and filters that page as well. */
export function SearchField({ value, onChange, onSubmit, label, results, children }) {
  const { t } = useTranslation();
  const entry = usePageSearch((s) => s.entry);
  const [own, setOwn] = useState("");
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => usePageSearch.getState().mount(), []);
  // The text belongs to the page: it starts with what the page already searches for and is cleared together with its filters.
  useEffect(() => setOwn(entry?.value || ""), [entry?.id]);
  useEffect(() => {
    if (entry && !entry.value) setOwn("");
  }, [entry?.value]);
  const q = entry ? own : value;
  const change = (text) => {
    if (entry) (setOwn(text), entry.change(text));
    onChange(text);
    setActive(entry ? -1 : 0);
    setOpen(true);
  };
  const text = entry ? entry.placeholder || entry.label : label;
  const list = results && open && q.trim() ? results : null;
  const choose = (r) => {
    setOpen(false);
    change("");
    setOpen(false);
    r.go();
  };
  return (
    <form
      role="search"
      className="top-search"
      onSubmit={(e) => {
        e.preventDefault();
        if (list?.[active]) return choose(list[active]);
        setOpen(false);
        if (!entry) onSubmit?.();
      }}
    >
      <Search size={17} aria-hidden="true" />
      <input
        type="search"
        aria-label={text}
        placeholder={text}
        title={text}
        value={q}
        {...(results && { role: "combobox", "aria-expanded": Boolean(list?.length), "aria-controls": "top-results", "aria-autocomplete": "list" })}
        onChange={(e) => change(e.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (!list?.length || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
          e.preventDefault();
          setActive((a) => Math.min(Math.max(a + (e.key === "ArrowDown" ? 1 : -1), 0), list.length - 1));
        }}
      />
      {q && <button type="button" className="top-clear" aria-label={t("Clear search")} title={t("Clear search")} onClick={() => (change(""), setOpen(false))}><X size={16} aria-hidden="true" /></button>}
      {children}
      {list && (list.length > 0 || !entry) && (
        <div className="top-results" id="top-results" role="listbox" aria-label={t("Search results")}>
          {list.length ? list.map((r, i) => (
            <button type="button" role="option" key={r.key} aria-selected={i === active} tabIndex={-1} onMouseDown={(e) => (e.preventDefault(), choose(r))}>
              <span>{r.label}</span>
              <small>{r.hint}</small>
            </button>
          )) : <p>{t("No matches")}</p>}
        </div>
      )}
    </form>
  );
}

/** The frame. `drawer` opens the sidebar on small screens, `back` is the page to fall back on, `lead` the role's own control. */
export default function TopBar({ className = "", drawer, back, lead, search, children }) {
  const { t } = useTranslation();
  return (
    <header className={"top-bar " + className} data-live-nav>
      <div className="top-row">
        <div className="top-lead">
          {drawer && (
            <button type="button" className="top-key top-menu" aria-label={t("Open navigation")} title={t("Open navigation")} aria-controls="ef-admin-sidebar" aria-expanded={drawer.mobileOpen} onClick={() => drawer.setMobileOpen(true)}>
              <Menu size={20} aria-hidden="true" />
            </button>
          )}
          {back && <BackButton home={back} />}
          {lead}
        </div>
        {search}
        <div className="top-end">{children}</div>
      </div>
    </header>
  );
}
