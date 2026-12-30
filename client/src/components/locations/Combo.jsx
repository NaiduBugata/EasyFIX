// A dropdown with a search box. One choice closes it; with `multiple` the list stays open and choices are ticked.
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Search, Square, SquareCheck } from "lucide-react";
import { Status, matches } from "../admin/ui";
import { placeName } from "./search";

const TAGS = { active: ["Added", "success"], inactive: ["Inactive", "neutral"] };

/** Rows are { key, name, te, note, status, locked }. Without `onQuery` the rows are searched here, otherwise by the server. */
export function Combo({ label, placeholder, rows, value, onChange, multiple = false, query, onQuery, busy, error, again, more, total, empty = "No matching location was found.", disabled, focus }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const box = useRef(null);
  const [own, setOwn] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const q = onQuery ? query : own;
  const setQ = (v) => (onQuery ? onQuery(v) : setOwn(v), setAt(-1));
  const list = onQuery ? rows : rows.filter((x) => matches(q, x.name, x.te));
  const picked = (x) => value.some((v) => v.key === x.key);
  const shown = !disabled && (multiple || open);
  const free = list.filter((x) => !x.locked && !picked(x));
  const pick = (x) => {
    if (!x || x.locked) return;
    if (multiple) return onChange(picked(x) ? value.filter((v) => v.key !== x.key) : [...value, x]);
    onChange([x]);
    setQ("");
    setOpen(false);
  };
  const move = (n) => {
    const next = Math.max(0, Math.min(list.length - 1, at + n));
    setOpen(true);
    setAt(next);
    box.current?.querySelectorAll("[role=option]")[next]?.scrollIntoView({ block: "nearest" });
  };
  const keys = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") (e.preventDefault(), move(e.key === "ArrowDown" ? 1 : -1));
    else if (e.key === "Enter") (e.preventDefault(), shown && pick(list[at]));
    else if (e.key === "Escape" && !multiple && open) (e.stopPropagation(), setOpen(false), setQ(""));
  };
  return (
    <div className="ef-combo ef-span" ref={box} onBlur={(e) => !box.current.contains(e.relatedTarget) && open && (setOpen(false), !multiple && setQ(""))}>
      <label className="ef-label" htmlFor={id}>{t(label)}</label>
      <div className="ef-combo-box">
        <Search size={15} aria-hidden="true" />
        <input
          id={id} role="combobox" autoComplete="off" aria-expanded={shown} aria-controls={id + "l"} aria-autocomplete="list" aria-activedescendant={shown && at >= 0 ? id + at : undefined} data-autofocus={focus || undefined}
          placeholder={t(placeholder)} disabled={disabled} maxLength={80} value={shown || !value.length ? q : placeName(value[0], i18n.language)}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={(e) => (setOpen(true), setQ(e.target.value))} onKeyDown={keys}
        />
        {!multiple && <ChevronDown size={16} aria-hidden="true" />}
      </div>
      {shown && multiple && (
        <div className="ef-loc-tools">
          <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={!free.length} onClick={() => onChange([...value, ...free])}>{t("Select All")}</button>
          <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" disabled={!value.length} onClick={() => onChange([])}>{t("Clear Selection")}</button>
        </div>
      )}
      {shown && (
        <div className="ef-loc-results" aria-busy={Boolean(busy)}>
          {error ? <p role="alert">{t(error)} {again && <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={busy} onMouseDown={(e) => e.preventDefault()} onClick={again}>{t("Try again")}</button>}</p> : !list.length && <p role="status">{t(busy ? "Loading…" : empty)}</p>}
          <ul role="listbox" id={id + "l"} aria-label={t(label)} aria-multiselectable={multiple || undefined}>
            {!error && list.map((x, i) => {
              const tag = TAGS[x.status];
              const on = picked(x);
              const Tick = on || (multiple && x.status === "active") ? SquareCheck : Square;
              return (
                <li key={x.key} role="presentation">
                  <button type="button" role="option" id={id + i} tabIndex={-1} aria-selected={on} aria-disabled={Boolean(x.locked)} data-at={i === at || undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(x)}>
                    {multiple && <Tick size={16} aria-hidden="true" />}
                    <span><b>{x.name}{x.te && <> <span lang="te">{x.te}</span></>}</b>{x.note && <small>{x.note}</small>}</span>
                    {tag && <Status value={tag[0]} tone={tag[1]} />}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {shown && total > 0 && !error && (
        <div className="ef-loc-tools">
          <span className="ef-muted" role="status">{busy ? t("Searching…") : t("{{count}} of {{total}} shown", { count: list.length, total })}</span>
          {more && <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={busy} onMouseDown={(e) => e.preventDefault()} onClick={more}>{t("Load more")}</button>}
        </div>
      )}
    </div>
  );
}
