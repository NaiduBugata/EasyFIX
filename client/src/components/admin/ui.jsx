// Shared Admin building blocks: page header, toolbar, data table, status labels, dialogs, tabs, menus.
import "./tiles.css";
import "./compact.css";
import "./kpi.css";
import React, { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { usePageSearch } from "../../stores/pageSearch";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, ArrowUpDown, Ban, CalendarClock, Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheckBig, CircleX, Clock, Copy, MapPin, MoreHorizontal, Navigation, Search, ShieldCheck, SlidersHorizontal, UserRoundCheck, Wifi, WifiOff, Wrench, X } from "lucide-react";
import { enter } from "../PageTransition";

// ---------- formatting ----------
export const inr = (rupees) =>
  rupees == null || Number.isNaN(Number(rupees))
    ? "—"
    : "₹" + Number(rupees).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const inrPaise = (paise) => (paise == null ? "—" : inr(Number(paise) / 100));
export const when = (ts, opts = {}) =>
  ts ? new Date(ts * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short", ...opts }) : "—";
export const day = (ts) => (ts ? new Date(ts * 1000).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }) : "—");
export const shortRef = (id) => (id ? String(id).slice(-6).toUpperCase() : "—");
export const initials = (name = "") =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((x) => x[0].toUpperCase())
    .join("") || "?";
export const titleCase = (s = "") => String(s).replace(/(^|\s)\S/g, (c) => c.toUpperCase());

// ---------- status ----------
const TONES = {
  success: ["completed", "verified", "approved", "mobile verified", "closed: approved", "paid", "online", "active", "resolved", "confirmed", "settled", "available", "upheld", "enabled", "verification completed"],
  warning: ["pending", "quotation pending", "supplement pending", "awaiting worker", "correction required", "correction", "scheduled", "awaiting payment", "cash received", "requested", "searching", "acknowledgement required", "finding replacement", "submitted", "agent allocated", "resubmitted", "occupied", "awaiting agent allocation", "pending settlement", "reconciliation required", "open", "pending verification", "mobile not verified", "unavailable", "on a break", "pending review"],
  info: ["assigned", "in progress", "on the way", "arrived", "inspection", "busy", "quotation approved", "otp verified", "document verification", "physical verification", "final approval", "allocated", "site visit scheduled", "current", "work in progress"],
  danger: ["rejected", "cancelled", "suspended", "unassigned", "failed", "disputed", "agent record missing"],
  neutral: ["offline", "inactive", "archived", "closed", "read", "unread"],
};
export function toneOf(status = "") {
  const s = String(status).toLowerCase();
  for (const [tone, list] of Object.entries(TONES)) if (list.includes(s)) return tone;
  return "neutral";
}
// One icon for each kind of status. A neutral label, such as a type or "Optional", is clear without one.
const STATUS_ICONS = [
  [/^online$/, Wifi], [/^offline$/, WifiOff],
  [/not verified|correction|disputed|missing|. required$/, CircleAlert],
  [/verified|verification completed/, ShieldCheck],
  [/^(completed|paid|settled|resolved|closed: approved)$/, Check],
  [/scheduled/, CalendarClock],
  [/^(suspended|on a break|unavailable)$/, Ban],
  [/cancelled|rejected/, CircleX], [/^quotation approved$/, CircleCheckBig],
  [/^on the way$/, Navigation], [/^arrived$/, MapPin],
  [/in progress$|^(inspection|busy|occupied)$/, Wrench],
  [/^(assigned|allocated|agent allocated|professional assigned)$/, UserRoundCheck],
];
const TONE_ICONS = { success: CircleCheckBig, warning: Clock, info: Clock, danger: CircleX };
const statusIcon = (value, tone) => STATUS_ICONS.find(([rule]) => rule.test(String(value).toLowerCase()))?.[1] || TONE_ICONS[tone];

export function Status({ value, tone, label }) {
  const { t } = useTranslation();
  if (value == null || value === "") return <span className="ef-muted">—</span>;
  const shade = tone || toneOf(value);
  const Icon = statusIcon(value, shade);
  return (
    <span className="ef-status" data-tone={shade}>
      {Icon && <Icon size={13} strokeWidth={2.25} aria-hidden="true" />}
      {label || t(String(value).toLowerCase() === "unavailable" ? "On a break" : titleCase(value), { context: "status" })}
    </span>
  );
}

// ---------- layout ----------
export function PageHeader({ title, description, count, actions }) {
  const { t } = useTranslation();
  return (
    <div className="ef-page-head">
      <div className="min-w-0">
        <h1>
          {typeof title === "string" ? t(title) : title}
          {count != null && <span className="ef-count">{count}</span>}
        </h1>
        {description && <p className="ef-page-desc">{typeof description === "string" ? t(description) : description}</p>}
      </div>
      {actions && <div className="ef-page-actions">{actions}</div>}
    </div>
  );
}
/** The outer card of a section. */
export function SectionCard({ title, description, actions, children, className = "", icon: Icon, id }) {
  const { t } = useTranslation();
  return (
    <section id={id} className={"ef-panel " + className}>
      {(title || actions) && (
        <div className="ef-panel-head">
          <div className="min-w-0">
            {title && (
              <h2>
                {Icon && <Icon size={16} className="ef-panel-icon" aria-hidden="true" />}
                {typeof title === "string" ? t(title) : title}
              </h2>
            )}
            {description && <p className="ef-panel-desc">{typeof description === "string" ? t(description) : description}</p>}
          </div>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
export const Section = SectionCard;

/** Compact semantic KPI card: centered icon, prominent value, and descriptive label. Entire card is clickable. */
export function KpiCard({ icon: Icon, value, label, color = "purple", to, onClick, hint, className = "" }) {
  const { t } = useTranslation();
  const text = typeof label === "string" ? t(label) : label;
  const shown = typeof value === "string" ? t(value) : (value ?? "—");
  const title = hint ? (typeof hint === "string" ? t(hint) : hint) : undefined;
  const body = (
    <>
      {Icon && (
        <span className="ef-kpi-icon" aria-hidden="true">
          <Icon size={19} strokeWidth={2} />
        </span>
      )}
      <strong className="ef-kpi-value">{shown}</strong>
      <span className="ef-kpi-label">{text}</span>
    </>
  );
  const cls = "ef-kpi-card" + (className ? " " + className : "");
  if (to) {
    return (
      <Link className={cls} data-semantic={color} to={to} onClick={onClick} title={title} aria-label={typeof label === "string" ? text + ": " + String(shown) : undefined}>
        {body}
      </Link>
    );
  }
  // A figure without a list of its own, or one this person may not open, is no button.
  if (!onClick) return <div className={cls} data-semantic={color} data-still="" title={title}>{body}</div>;
  return (
    <button type="button" className={cls} data-semantic={color} onClick={onClick} title={title} aria-label={typeof label === "string" ? text + ": " + String(shown) : undefined}>
      {body}
    </button>
  );
}

/** Responsive equal-width grid of semantic KPI cards, optionally wrapped with a clean section heading and icon. */
export function KpiGrid({ title, icon: Icon, items, columns, note, actions, className = "", children }) {
  const { t } = useTranslation();
  const list = items ? items.filter(Boolean) : [];
  const cols = columns || (list.length === 3 || list.length === 6 ? 3 : list.length === 5 ? 5 : list.length === 2 ? 2 : 4);
  const grid = (
    <div className={"ef-kpi-grid" + (className ? " " + className : "")} data-cols={cols}>
      {items
        ? list.map((item) => (
            <KpiCard
              key={item.key || item.label}
              icon={item.icon}
              value={item.value}
              label={item.label}
              color={item.color || "purple"}
              to={item.to}
              onClick={item.onClick}
              hint={item.hint}
            />
          ))
        : children}
    </div>
  );
  if (!title && !note && !actions) return grid;
  return (
    <section className="ef-kpi-section">
      {(title || actions) && (
        <div className="ef-kpi-head">
          {title && (
            <h2 className="ef-kpi-heading">
              {Icon && <Icon size={18} strokeWidth={2} aria-hidden="true" />}
              {typeof title === "string" ? t(title) : title}
            </h2>
          )}
          {actions}
        </div>
      )}
      {grid}
      {note && <p className="ef-kpi-note">{typeof note === "string" ? t(note) : note}</p>}
    </section>
  );
}

/** Brings the list a figure was counted from, below it on the same page or window, into view. */
export const toList = (e) => {
  const group = e.currentTarget.closest(".ef-metrics, .ef-kpi-grid");
  const next = [...document.querySelectorAll(".ef-card-grid, .ef-table-card, .ef-empty, .ef-records")].find((x) => group.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING && (!group.closest(".ef-dialog") || group.closest(".ef-dialog").contains(x)));
  next?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
};
/** One figure. The whole tile opens its records: `to` an address, or `onClick` something on the same page. */
export function Metric({ label, value, hint, tone, to, onClick, on, children }) {
  const { t } = useTranslation();
  const say = (x) => (typeof x === "string" ? t(x) : x);
  const body = children || (
    <>
      <span className="ef-metric-label">{say(label)}</span>
      <strong className="ef-metric-value">{say(value)}</strong>
      {hint && <span className="ef-metric-hint">{say(hint)}</span>}
    </>
  );
  const rest = { className: "ef-metric", "data-tone": tone };
  if (to) return <Link {...rest} to={to} onClick={onClick}>{body}</Link>;
  return onClick ? <button type="button" {...rest} aria-pressed={on} onClick={onClick}>{body}</button> : <div {...rest}>{body}</div>;
}
export function Metrics({ items }) {
  return <div className="ef-metrics">{items.filter(Boolean).map((x) => <Metric key={x.label} {...x} />)}</div>;
}
// Labelled read-only fields in an aligned grid.
/** One piece of information with its label. In the Agent portal it is drawn as a small box inside its section (tiles.css). */
export function InformationTile({ label, value, missing = "Not provided", className = "ef-field" }) {
  const { t } = useTranslation();
  const empty = value == null || value === "";
  return (
    <div className={className + " info-tile"} data-wide={typeof value === "string" && (value.length > 38 || /\S{17}/.test(value)) ? "" : undefined}>
      <dt>{t(label)}</dt>
      <dd data-missing={empty ? "" : undefined}>{empty ? <span className="ef-missing">{t(missing)}</span> : sayValue(t, value)}</dd>
    </div>
  );
}
export function Fields({ items, columns = 2, missing = "Not provided" }) {
  return (
    <dl className="ef-fields" data-columns={columns}>
      {items
        .filter((x) => x && x[0])
        .map(([label, value]) => <InformationTile key={label} label={label} value={value} missing={missing} />)}
    </dl>
  );
}
export function Empty({ title = "Nothing to show", children }) {
  const { t } = useTranslation();
  return (
    <div className="ef-empty" role="status">
      <strong>{typeof title === "string" ? t(title) : title}</strong>
      {children && <p>{sayValue(t, children)}</p>}
    </div>
  );
}
export function Avatar({ name, size = 40, photo }) {
  if (photo) return <img src={photo} alt="" className="ef-avatar" style={{ width: size, height: size, objectFit: "cover" }} />;
  return (
    <span className="ef-avatar" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
/** A fixed text in the chosen language; names, elements and numbers stay as they are. */
const say = (t, x) => (typeof x === "string" ? t(x) : x);
/** The same for a value that a person may have typed: only a text of EasyFIX itself is changed. */
const sayValue = (t, x) => (typeof x === "string" ? t(x, { postProcess: [] }) : x);
/** A short reference that can be copied. "named" writes "Booking ID" before it, where nothing else says what it is. */
export function Ref({ id, label, named }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  if (!id) return <span className="ef-muted">—</span>;
  return (
    <span className="ef-ref">
      <span title={String(id)}>{named && t("Booking ID") + ": "}{label || shortRef(id)}</span>
      <button
        type="button"
        className="ef-ref-copy"
        aria-label={t("Copy full reference")}
        title={t("Copy full reference")}
        onClick={(e) => {
          e.stopPropagation();
          navigator.clipboard?.writeText(String(id)).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          });
        }}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </button>
    </span>
  );
}

// ---------- toolbar ----------
export function Toolbar({ children, secondary, onReset, resetDisabled }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const items = React.Children.toArray(children);
  const active = resetDisabled === false;
  const shown = useContext(InWindow);
  const above = usePageSearch((s) => s.bars > 0) && !shown;
  // With the search in the top bar nothing else may be left of this row.
  if (above && !secondary && items.every((x) => x.type === SearchBox)) return items;
  const resetBtn = onReset && (
    <button type="button" className="ef-btn ef-btn-ghost ef-btn-reset" onClick={onReset} disabled={resetDisabled}>
      {t("Reset filters")}
    </button>
  );
  return (
    <div className="ef-toolbar" role="search" data-open={open ? "true" : undefined}>
      <div className="ef-toolbar-row">
        {items[0]}
        {(items.length > 1 || secondary) && (
          <button type="button" className="ef-btn ef-btn-secondary ef-filter-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <SlidersHorizontal size={15} /> {t(open ? "Hide filters" : "Filters")}
            {active && !open && <span className="ef-filter-dot" aria-label={t("Filters applied")} />}
          </button>
        )}
        {items.slice(1)}
        {!secondary && resetBtn}
      </div>
      {secondary && (
        <div className="ef-toolbar-secondary">
          {secondary}
          {resetBtn}
        </div>
      )}
    </div>
  );
}
export function DateField({ label, value, onChange }) {
  const { t } = useTranslation();
  return (
    <label className="ef-date">
      <span>{t(label)}</span>
      <input type="date" aria-label={t(label)} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
export function DateRangeFields({ fromLabel = "From", toLabel = "Through", from, to, onFromChange, onToChange }) {
  return (
    <div className="ef-date-group">
      <DateField label={fromLabel} value={from} onChange={onFromChange} />
      <DateField label={toLabel} value={to} onChange={onToChange} />
    </div>
  );
}
/** A page's search is the field in the top bar, so a page has only one. In a window, or without a top bar, it is shown where it stands. */
const InWindow = createContext(false);
export function SearchBox({ value, onChange, label = "Search", placeholder }) {
  const { t } = useTranslation();
  const id = useId();
  const shown = useContext(InWindow);
  const above = usePageSearch((s) => s.bars > 0) && !shown;
  const taken = usePageSearch((s) => Boolean(s.entry) && s.entry.id !== id);
  const change = useRef(onChange);
  change.current = onChange;
  const lifted = above && !taken;
  useLayoutEffect(() => {
    if (lifted) usePageSearch.getState().put({ id, label: t(label), placeholder: placeholder && t(placeholder), value, change: (text) => change.current(text) });
  }, [lifted, value, label, placeholder, t]);
  useLayoutEffect(() => () => usePageSearch.getState().drop(id), []);
  if (lifted) return null;
  return (
    <label className="ef-search-box">
      <Search size={16} aria-hidden="true" />
      <input type="search" aria-label={t(label)} placeholder={t(placeholder || label)} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
export function Select({ label, value, onChange, options, all = "All" }) {
  const { t } = useTranslation();
  return (
    <label className="ef-select">
      <span className="sr-only">{t(label)}</span>
      <select aria-label={t(label)} value={value} onChange={(e) => onChange(e.target.value)}>
        {all != null && <option value="">{t(all)}</option>}
        {options.map((o) => {
          const [v, l] = Array.isArray(o) ? o : [o, o];
          return (
            <option key={v} value={v}>
              {typeof l === "string" ? t(l) : l}
            </option>
          );
        })}
      </select>
    </label>
  );
}
export const uniq = (xs) => [...new Set(xs.filter((x) => x != null && x !== ""))].sort((a, b) => String(a).localeCompare(String(b)));
export const matches = (needle, ...fields) => !needle || fields.join(" ").toLowerCase().includes(needle.trim().toLowerCase());

// ---------- table ----------
export function DataTable({ columns, rows, onRowClick, rowLabel, pageSize = 10, empty = "No records match the current filters.", initialSort, caption, totals }) {
  const { t } = useTranslation();
  const [sort, setSort] = useState(initialSort || null); // {key, dir}
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sort) return rows;
    const val = (r) => {
      const v = col.sort(r);
      return v == null ? "" : v;
    };
    return [...rows].sort((a, b) => {
      const x = val(a), y = val(b);
      const r = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { numeric: true });
      return sort.dir === "asc" ? r : -r;
    });
  }, [rows, sort, columns]);
  const last = Math.max(0, Math.ceil(sorted.length / pageSize) - 1);
  const index = Math.min(page, last);
  useEffect(() => {
    setPage(0);
  }, [rows.length]);
  const shown = sorted.slice(index * pageSize, index * pageSize + pageSize);
  return (
    <div className="ef-table-card">
      <div className="ef-table-wrap">
        <table className="ef-table">
          {caption && <caption className="sr-only">{t(caption)}</caption>}
          <thead>
            <tr>
              {columns.map((c) => {
                const active = sort?.key === c.key;
                return (
                  <th key={c.key} scope="col" style={c.width ? { width: c.width } : undefined} className={c.align === "right" ? "text-right" : ""} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                    {c.sort ? (
                      <button
                        type="button"
                        className="ef-sort"
                        onClick={() => setSort(active ? { key: c.key, dir: sort.dir === "asc" ? "desc" : "asc" } : { key: c.key, dir: "asc" })}
                      >
                        {typeof c.label === "string" ? t(c.label) : c.label}
                        {active ? sort.dir === "asc" ? <ArrowUp size={13} /> : <ArrowDown size={13} /> : <ArrowUpDown size={13} className="opacity-40" />}
                      </button>
                    ) : typeof c.label === "string" ? (
                      t(c.label)
                    ) : (
                      c.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.length ? (
              shown.map((r, i) => (
                <tr
                  key={r._id || i}
                  id={r._rowId}
                  className={onRowClick ? "ef-row-click" : ""}
                  onClick={onRowClick ? (e) => !e.target.closest("button,a,input,select,label,form") && onRowClick(r) : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  aria-label={onRowClick && rowLabel ? t(rowLabel(r)) : undefined}
                  onKeyDown={onRowClick ? (e) => e.key === "Enter" && e.target === e.currentTarget && onRowClick(r) : undefined}
                >
                  {columns.map((c) => (
                    <td key={c.key} className={(c.align === "right" ? "text-right " : "") + (c.nowrap === false ? "" : "ef-nowrap")}>
                      {c.render ? c.render(r) : r[c.key] ?? "—"}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={columns.length} className="ef-table-empty">
                  {typeof empty === "string" ? t(empty) : empty}
                </td>
              </tr>
            )}
          </tbody>
          {totals && rows.length > 1 && (
            <tfoot>
              <tr>
                {columns.map((c, i) => (
                  <td key={c.key} className={c.align === "right" ? "text-right" : ""}>
                    {i ? totals[c.key]?.(rows) : t("Total")}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {sorted.length > pageSize && (
        <div className="ef-pager">
          <span>
            {t("Showing {{from}} to {{to}} of {{n}}", { from: index * pageSize + 1, to: Math.min(sorted.length, index * pageSize + pageSize), n: sorted.length })}
          </span>
          <div className="flex gap-1">
            <button type="button" className="ef-icon-btn" aria-label={t("Previous page")} disabled={!index} onClick={() => setPage(index - 1)}>
              <ChevronLeft size={16} />
            </button>
            <span className="ef-pager-num">
              {t("Page {{page}} of {{pages}}", { page: index + 1, pages: last + 1 })}
            </span>
            <button type="button" className="ef-icon-btn" aria-label={t("Next page")} disabled={index === last} onClick={() => setPage(index + 1)}>
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- record cards ----------
const INTERACTIVE = "button,a,input,select,textarea,label,form,summary,details,option,[role=menu],[role=dialog]";
// Makes a whole card open its record. Controls inside the card keep their own behaviour.
export const cardOpen = (onOpen, label) =>
  onOpen
    ? {
        tabIndex: 0,
        "aria-label": label,
        onClick: (e) => {
          const control = e.target.closest(INTERACTIVE);
          if (!e.currentTarget.contains(e.target) || (control && e.currentTarget.contains(control))) return;
          if (String(window.getSelection?.() || "").trim()) return;
          onOpen();
        },
        onKeyDown: (e) => {
          if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
          e.preventDefault();
          onOpen();
        },
      }
    : { "aria-label": label };

// Directory cards for any record list, in the same arrangement as the Agents and Workers cards.
// Columns match DataTable plus `slot`: title, subtitle, tag, stat, text, foot or menu. Columns without a slot are labelled rows.
// Without onOpen (or when it returns false) a card opens a window with the record's fields, described by `detail`.
const WIDE = "(min-width: 1240px)";
export function useWide() {
  return useSyncExternalStore((f) => {
    const m = matchMedia(WIDE);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, () => matchMedia(WIDE).matches);
}
// The Admin and Super Admin portals use small cards: the status stands at the top right, and a column marked `more` is left for the details.
const inAdministration = () => /^\/(super-)?admin(\/|$)/.test(window.location.pathname);

export function RecordCards({ table, columns, rows, onOpen, rowLabel, avatar, icon: Icon, detail, pageSize = 24, empty = "No records match the current filters.", initialSort, caption }) {
  const { t } = useTranslation();
  const [sort, setSort] = useState(initialSort || null); // {key, dir}
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState(null);
  const sortable = columns.filter((c) => c.sort);
  const sorted = useMemo(() => {
    const col = sort && columns.find((c) => c.key === sort.key);
    if (!col?.sort) return rows;
    return [...rows].sort((a, b) => {
      const x = col.sort(a) ?? "", y = col.sort(b) ?? "";
      const r = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { numeric: true });
      return sort.dir === "asc" ? r : -r;
    });
  }, [rows, sort, columns]);
  const last = Math.max(0, Math.ceil(sorted.length / pageSize) - 1);
  const index = Math.min(page, last);
  useEffect(() => {
    setPage(0);
  }, [rows.length]);
  const asTable = useWide() && table;
  if (!rows.length) return <Empty title={empty} />;
  const cell = (c, r) => (c.render ? c.render(r) : r[c.key] ?? "—");
  const compact = inAdministration();
  const slot = (name) => columns.filter((c) => c.slot === name && !(compact && c.more));
  const [title, subtitle, tags, bars, stats, texts, foot, menu, meta] = ["title", "subtitle", "tag", "bar", "stat", "text", "foot", "menu", undefined].map(slot);
  const idOf = (r) => r._id ?? rows.indexOf(r);
  const current = openId != null && rows.find((r) => idOf(r) === openId);
  const canOpen = Boolean(onOpen || detail);
  const show = (r) => {
    if (onOpen && onOpen(r) !== false) return;
    if (detail) setOpenId(idOf(r));
  };
  return (
    <>
      {asTable && (
        <DataTable
          caption={caption}
          rows={rows}
          pageSize={15}
          initialSort={initialSort}
          rowLabel={rowLabel}
          onRowClick={canOpen ? show : undefined}
          totals={table.totals}
          columns={columns.filter((c) => c.slot !== "menu").map((c) => (c.slot === "stat" ? { align: "right", ...c } : c))}
        />
      )}
      {!asTable && sortable.length > 0 && rows.length > 1 && (
        <div className="ef-btn-row justify-end">
          <Select
            label="Sort by"
            all={sort ? null : "Sort by"}
            value={sort?.key || ""}
            onChange={(key) => setSort(key ? { key, dir: sort?.dir || "asc" } : null)}
            options={sortable.map((c) => [c.key, t("Sort by {{field}}", { field: t(c.label).toLowerCase() })])}
          />
          <button
            type="button"
            className="ef-btn ef-btn-secondary"
            disabled={!sort}
            aria-label={sort?.dir === "desc" ? t("Sorted descending, change to ascending") : t("Sorted ascending, change to descending")}
            onClick={() => setSort({ ...sort, dir: sort.dir === "asc" ? "desc" : "asc" })}
          >
            {sort?.dir === "desc" ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
          </button>
        </div>
      )}
      {!asTable && <div className="ef-card-grid" role="list" aria-label={caption && t(caption)}>
        {sorted.slice(index * pageSize, index * pageSize + pageSize).map((r) => (
          <article key={idOf(r)} id={r._rowId} className={"ef-card" + (canOpen ? " ef-row-click" : "")} role="listitem" {...cardOpen(canOpen && (() => show(r)), rowLabel && t(rowLabel(r)))}>
            <div className="ef-card-head">
              {avatar ? <Avatar name={avatar(r)} /> : Icon ? <span className="ef-stat-icon flex-none" aria-hidden="true"><Icon size={17} /></span> : null}
              <div className="min-w-0 flex-1">
                <h3 className="ef-card-title">{title.map((c) => <React.Fragment key={c.key}>{cell(c, r)}</React.Fragment>)}</h3>
                {subtitle.map((c) => (
                  <div key={c.key} className="ef-muted truncate">{c.label === "Booking ID" && t(c.label) + ": "}{cell(c, r)}</div>
                ))}
              </div>
              {compact && tags.map((c) => <React.Fragment key={c.key}>{cell(c, r)}</React.Fragment>)}
              {menu.map((c) => <React.Fragment key={c.key}>{cell(c, r)}</React.Fragment>)}
            </div>
            {!compact && tags.length > 0 && <div className="ef-tags">{tags.map((c) => <React.Fragment key={c.key}>{cell(c, r)}</React.Fragment>)}</div>}
            {bars.map((c) => <React.Fragment key={c.key}>{cell(c, r)}</React.Fragment>)}
            {texts.map((c) => (
              <div key={c.key} className="ef-clamp text-sm">{cell(c, r)}</div>
            ))}
            {meta.length > 0 && (
              <dl className="ef-card-meta">
                {meta.map((c) => {
                  const value = cell(c, r);
                  return value == null || value === "" ? null : (
                    <div key={c.key}>
                      <dt>{t(c.label)}</dt>
                      <dd>{value}</dd>
                    </div>
                  );
                })}
              </dl>
            )}
            {stats.length > 0 && (
              <dl className="ef-card-stats">
                {stats.map((c) => (
                  <div key={c.key}>
                    <dt>{t(c.label)}</dt>
                    <dd>{cell(c, r)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {foot.map((c) => {
              const node = cell(c, r);
              return node ? <div key={c.key} className="ef-card-foot flex-wrap">{node}</div> : null;
            })}
          </article>
        ))}
      </div>}
      {!asTable && sorted.length > pageSize && (
        <div className="ef-pager">
          <span>
            {t("Showing {{from}} to {{to}} of {{n}}", { from: index * pageSize + 1, to: Math.min(sorted.length, index * pageSize + pageSize), n: sorted.length })}
          </span>
          <div className="ef-btn-row">
            <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={!index} onClick={() => setPage(index - 1)}>
              {t("Previous")}
            </button>
            <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={index === last} onClick={() => setPage(index + 1)}>
              {t("Next")}
            </button>
          </div>
        </div>
      )}
      {current && (
        <Dialog
          open
          onClose={() => setOpenId(null)}
          size="md"
          icon={detail.icon || Icon}
          eyebrow={detail.eyebrow}
          title={detail.title ? detail.title(current) : cell(title[0], current)}
          label={detail.eyebrow}
          footer={
            <button type="button" className="ef-btn ef-btn-primary" onClick={() => setOpenId(null)}>
              {t("Done")}
            </button>
          }
        >
          <Section title={detail.heading || "Details"} icon={detail.icon || Icon}>
            <Fields columns={2} items={columns.filter((c) => c.label && !["foot", "menu", "bar"].includes(c.slot)).map((c) => [c.label, cell(c, current)])} />
          </Section>
          {detail.render?.(current, () => setOpenId(null))}
        </Dialog>
      )}
    </>
  );
}

// ---------- movement (Admin, Agent and Worker) ----------
// A window grows out of the card, row or button that opened it, and goes back there when it closes.
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const lively = () => Boolean(document.body.dataset.portal) && !calm();
let pressed = null;
if (typeof document !== "undefined")
  for (const kind of ["pointerdown", "keydown"])
    document.addEventListener(kind, (e) => {
      if (kind === "keydown" && e.key !== "Enter" && e.key !== " ") return;
      const el = e.target.closest?.("article, li, tr, button, a, .ef-row-click");
      if (el && !el.closest(".ef-dialog")) pressed = { at: Date.now(), box: el.getBoundingClientRect() };
      else if (el) pressed = null;
    }, true);
function flight(panel, from) {
  const box = panel.getBoundingClientRect();
  const base = getComputedStyle(panel).transform === "none" ? "" : "translate(-50%, -50%)";
  const x = from ? from.left + from.width / 2 - box.left - box.width / 2 : 0;
  const y = from ? from.top + from.height / 2 - box.top - box.height / 2 : 26;
  const size = from ? Math.min(0.9, Math.max(0.24, from.width / box.width)) : 0.95;
  return [
    { opacity: 0, transform: `perspective(1500px) translate(${x}px, ${y}px) ${base} rotateX(${from ? 14 : 5}deg) scale(${size})` },
    { opacity: 1, transform: `perspective(1500px) translate(0px, 0px) ${base} rotateX(0deg) scale(1)` },
  ];
}
function flyBack(panel, from) {
  const layer = panel.parentElement.cloneNode(true);
  layer.querySelectorAll("iframe, video, script").forEach((x) => x.remove());
  layer.querySelectorAll("[id]").forEach((x) => x.removeAttribute("id"));
  layer.querySelectorAll('[role], [aria-label]').forEach((x) => (x.removeAttribute("role"), x.removeAttribute("aria-label")));
  layer.setAttribute("aria-hidden", "true");
  layer.inert = true;
  layer.style.pointerEvents = "none";
  const scrolled = panel.querySelector(".ef-dialog-body")?.scrollTop;
  document.body.append(layer);
  const ghost = layer.querySelector(".ef-dialog");
  const veil = layer.querySelector(".ef-backdrop");
  for (const el of [ghost, veil]) el && (el.style.animation = "none", el.style.pointerEvents = "none");
  if (scrolled) ghost.querySelector(".ef-dialog-body").scrollTop = scrolled;
  veil?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, fill: "forwards" });
  const move = ghost.animate(flight(ghost, from).reverse(), { duration: 260, easing: "cubic-bezier(0.4, 0, 0.8, 0.4)", fill: "forwards" });
  move.onfinish = move.oncancel = () => layer.remove();
  setTimeout(() => layer.remove(), 600);
}

// ---------- dialog ----------
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
let openDialogs = 0;
export function Dialog({ open, onClose, title, subtitle, header, children, footer, size = "lg", label, icon, eyebrow, sticky = false, leaving = false, scene, beside = false }) {
  const { t } = useTranslation();
  const panel = useRef(null);
  const returnTo = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    if (!open) return;
    returnTo.current = document.activeElement;
    const node = panel.current;
    const from = pressed && Date.now() - pressed.at < 900 ? pressed.box : null;
    if (lively() && !leaving) node.animate(flight(node, from), { duration: 420, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
    openDialogs += 1;
    document.body.style.overflow = "hidden";
    const first = panel.current?.querySelector("[data-autofocus]") || panel.current?.querySelector(".ef-dialog-close");
    first?.focus();
    const onKey = (e) => {
      if (!panel.current || panel.current.dataset.depth != openDialogs) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current?.();
      } else if (e.key === "Tab") {
        // Next to an open sign-in panel the page's navbar stays in use, so the keyboard reaches it as well.
        const nodes = [...(beside ? document.querySelectorAll("[data-live-nav]") : []), panel.current].flatMap((x) => [...x.querySelectorAll(FOCUSABLE)]).filter((n) => n.offsetParent !== null && n.tabIndex >= 0 && getComputedStyle(n).visibility !== "hidden");
        if (!nodes.length) return;
        const [a, b] = [nodes[0], nodes[nodes.length - 1]];
        if (e.shiftKey && document.activeElement === a) (e.preventDefault(), b.focus());
        else if (!e.shiftKey && document.activeElement === b) (e.preventDefault(), a.focus());
      }
    };
    document.addEventListener("keydown", onKey);
    if (panel.current) panel.current.dataset.depth = openDialogs;
    return () => {
      if (lively() && node.isConnected) flyBack(node, from);
      document.removeEventListener("keydown", onKey);
      openDialogs -= 1;
      if (!openDialogs) document.body.style.overflow = "";
      // Back to where it was opened from, unless something else on the page was chosen meanwhile.
      const target = returnTo.current;
      const at = document.activeElement;
      if (target && document.contains(target) && (!at || at === document.body || node.contains(at))) setTimeout(() => target.focus?.({ preventScroll: true }), 0);
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <InWindow.Provider value>
    <div className="admin-portal-layer" data-window={size} data-leaving={leaving || undefined} data-scene={scene}>
      {/* A window with a form in it is closed on purpose only, not by a click beside it. */}
      <div className="ef-backdrop" onMouseDown={() => sticky || onClose?.()} />
      <div className="ef-dialog" data-size={size} role="dialog" aria-modal={!beside} aria-label={label ? t(label) : typeof title === "string" ? t(title) : undefined} ref={panel}>
        <div className="ef-dialog-head">
          {header || <DetailHeader icon={icon} eyebrow={eyebrow} title={title} meta={[subtitle]} />}
          {onClose && (
            <button type="button" className="ef-icon-btn ef-dialog-close" aria-label={t("Close")} onClick={() => onClose?.()}>
              <X size={18} />
            </button>
          )}
        </div>
        <div className="ef-dialog-body">{children}</div>
        {footer && <div className="ef-dialog-foot">{footer}</div>}
      </div>
    </div>
    </InWindow.Provider>,
    document.body,
  );
}

// Confirmation for consequential actions; optional required reason.
export function Confirm({ open, onClose, title, message, confirmLabel = "Confirm", tone = "danger", reason, optional = false, reasonLabel = "Reason", onConfirm, children }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (open) setText(""), setErr("");
  }, [open]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <button type="button" className="ef-btn ef-btn-secondary" onClick={onClose}>
            {t("Cancel")}
          </button>
          <button
            type="button"
            className={"ef-btn " + (tone === "danger" ? "ef-btn-danger" : "ef-btn-primary")}
            disabled={busy || (reason && !optional && text.trim().length < 2)}
            onClick={async () => {
              setBusy(true);
              setErr("");
              try {
                await onConfirm(text.trim());
                onClose();
              } catch (e) {
                setErr(e?.message || t("The action could not be completed."));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? t("Working…") : say(t, confirmLabel)}
          </button>
        </>
      }
    >
      {message && <p>{say(t, message)}</p>}
      {children}
      {err && (
        <p className="ef-note" data-tone="danger" role="alert">
          {t(err)}
        </p>
      )}
      {reason && (
        <label className="ef-label">
          <span>
            {say(t, reasonLabel)} {!optional && <span className="ef-req">*</span>}
          </span>
          <textarea data-autofocus rows={3} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
      )}
    </Dialog>
  );
}

// ---------- detail windows ----------
// Summary header for record windows: identity on the left, a few real statistics on the right.
export function DetailHeader({ avatar, photo, icon: Icon, title, eyebrow, meta = [], status, stats = [] }) {
  const { t } = useTranslation();
  const shownMeta = meta.filter((m) => m != null && m !== "" && m !== false);
  const shownStats = stats.filter(Boolean);
  return (
    <div className="ef-detail-head">
      <div className="ef-detail-id">
        {avatar ? <Avatar name={avatar} size={52} photo={photo} /> : Icon ? <span className="ef-detail-icon" aria-hidden="true"><Icon size={22} /></span> : null}
        <div className="min-w-0">
          {eyebrow && <p className="ef-detail-eyebrow">{say(t, eyebrow)}</p>}
          <h2 className="ef-detail-title">{say(t, title)}</h2>
          {(shownMeta.length > 0 || status) && (
            <div className="ef-detail-meta">
              {status}
              {shownMeta.map((m, i) => (
                <span key={i}>{sayValue(t, m)}</span>
              ))}
            </div>
          )}
        </div>
      </div>
      {shownStats.length > 0 && (
        <dl className="ef-detail-stats">
          {shownStats.map(({ label, value }) => (
            <div key={label}>
              <dt>{say(t, label)}</dt>
              <dd>{value == null || value === "" ? "—" : sayValue(t, value)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
// Compact statistics inside a detail window (same KPI styling, smaller).
export function MiniStats({ items }) {
  return <div className="ef-metrics ef-metrics-compact">{items.filter(Boolean).map((x) => <Metric key={x.label} {...x} />)}</div>;
}
/** Where something stands: done stages in green, the present one in purple, the rest quiet. `at` is the index of the present stage. */
export function Stages({ steps, at, label }) {
  const { t } = useTranslation();
  return (
    <ol className="stages" aria-label={t(label)}>
      {steps.map((x, i) => (
        <li key={x} data-state={i < at ? "done" : i === at ? "now" : undefined} aria-current={i === at ? "step" : undefined}>
          <i aria-hidden="true">{i < at && <Check size={11} strokeWidth={3} />}</i>
          <span>{t(x)}</span>
        </li>
      ))}
    </ol>
  );
}
// Compact chronological list: newest last unless the caller sorts otherwise.
export function Timeline({ items, empty = "No events recorded" }) {
  const { t } = useTranslation();
  const shown = items.filter(Boolean);
  if (!shown.length) return <Empty title={empty} />;
  return (
    <ol className="ef-timeline">
      {shown.map((x, i) => (
        <li key={x.key || i}>
          <div className="ef-timeline-row">
            <b>{say(t, x.title)}</b>
            {x.time && <time>{x.time}</time>}
          </div>
          {x.note && <span>{sayValue(t, x.note)}</span>}
        </li>
      ))}
    </ol>
  );
}

// ---------- tabs ----------
export function Tabs({ tabs, value, onChange, label = "Sections" }) {
  const { t: tr } = useTranslation();
  const id = useId();
  const refs = useRef([]);
  const bar = useRef(null);
  const index = Math.max(0, tabs.findIndex((t) => t.id === value));
  const current = tabs[index].id;
  // Inside a detail window every section starts at its top.
  useEffect(() => {
    const body = bar.current?.parentElement;
    if (body?.classList.contains("ef-dialog-body")) body.scrollTop = 0;
    if (lively()) enter(bar.current?.nextElementSibling);
  }, [current]);
  return (
    <>
      <div className="ef-tabs" role="tablist" aria-label={tr(label)} ref={bar}>
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={(n) => void (refs.current[i] = n)}
            role="tab"
            type="button"
            id={id + t.id}
            aria-selected={i === index}
            aria-controls={id + t.id + "-panel"}
            tabIndex={i === index ? 0 : -1}
            className="ef-tab"
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => {
              const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
              if (!k) return;
              e.preventDefault();
              const n = (i + k + tabs.length) % tabs.length;
              onChange(tabs[n].id);
              refs.current[n]?.focus();
            }}
          >
            {t.icon && <t.icon size={15} aria-hidden="true" className="ef-tab-icon" />}
            {tr(t.label)}
            {t.badge != null && t.badge !== 0 && <span className="ef-tab-badge">{t.badge}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={id + tabs[index].id + "-panel"} aria-labelledby={id + tabs[index].id} className="ef-tabpanel">
        {tabs[index].render()}
      </div>
    </>
  );
}

// ---------- action menu ----------
export function ActionMenu({ items, label = "More actions" }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return;
    const off = (e) => !box.current?.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", off);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const shown = items.filter(Boolean);
  if (!shown.length) return null;
  return (
    <div className="ef-menu" ref={box}>
      <button type="button" className="ef-icon-btn" aria-label={t(label)} aria-haspopup="menu" aria-expanded={open} onClick={(e) => (e.stopPropagation(), setOpen(!open))}>
        <MoreHorizontal size={18} />
      </button>
      {open && (
        <div className="ef-menu-list" role="menu">
          {shown.map((it) => (
            <button
              key={it.label}
              role="menuitem"
              type="button"
              className={it.tone === "danger" ? "ef-danger-text" : ""}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                it.onClick();
              }}
            >
              {t(it.label)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Promise wrapper around the app's send() so dialogs can await and show errors.
// Resolves only once the refreshed records have arrived, so a dialog cannot be submitted twice.
export const callSaved = async (send, path, data) => {
  let message;
  if (!(await send(path, data, undefined, (m) => (message = m)))) throw new Error(message || "This action is already in progress.");
};
export const call = (send, path, data) =>
  new Promise((resolve, reject) => {
    let settled = false;
    Promise.resolve(
      send(path, data, (r) => ((settled = true), resolve(r)), (m) => ((settled = true), reject(new Error(m)))),
    ).then((ok) => !settled && (ok ? resolve() : reject(new Error("This action is already in progress."))));
  });
