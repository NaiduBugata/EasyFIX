// When the Worker wants service requests: periods that can be added, changed and removed.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarClock, Pencil, Plus, Trash2 } from "lucide-react";
import { Section } from "./admin/ui";
import { send } from "../services/app";

// All times on this page are Indian time, whatever the device is set to.
const field = (at) => new Date(at * 1000 + 19800000).toISOString().slice(0, 16);
const stamp = (text) => (text ? Date.parse(text + "+05:30") / 1000 : 0);
const shown = (at, lang) => new Date(at * 1000).toLocaleString(lang === "te" ? "te-IN" : "en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const same = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];

export default function WorkerSchedule({ w, time }) {
  const { t, i18n } = useTranslation();
  const [form, setForm] = useState({ from: "", until: "" });
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const every = w?.windows || [];
  const rows = every.filter(([, until]) => until > time);
  const save = async (list) => {
    setBusy(true);
    setError("");
    const done = await send("windows", list, null, () => setError("Your availability could not be saved. Try again."));
    setBusy(false);
    return done;
  };
  const clear = () => (setEditing(null), setForm({ from: "", until: "" }), setError(""));
  const submit = async (e) => {
    e.preventDefault();
    const next = [stamp(form.from), stamp(form.until)];
    const others = rows.filter((x) => !same(x, editing));
    if (next[1] <= next[0]) return setError("The end must be after the start.");
    if (next[1] <= time) return setError("Choose an end in the future.");
    if (others.some(([a, b]) => next[0] < b && a < next[1])) return setError("This overlaps another availability period.");
    if (others.length >= 30) return setError("You can save up to 30 availability periods.");
    if (await save([...others, next])) clear();
  };
  const input = (key, label) => (
    <label className="ef-label">
      <span>{t(label)}</span>
      <input required type="datetime-local" name={key} min={field(time)} value={form[key]} onChange={(e) => (setForm({ ...form, [key]: e.target.value }), setError(""))} />
    </label>
  );
  return (
    <Section title={t("Set Your Availability")} description={t(rows.length ? "You receive requests only during these periods, while you are online." : "Without a period, you receive requests whenever you are online.")}>
      <form className="ef-when" onSubmit={submit}>
        {input("from", "Start Date & Time")}
        {input("until", "End Date & Time")}
        <div className="ef-btn-row">
          <button className="ef-btn ef-btn-primary" disabled={busy || !w?.verified}>
            {!editing && <Plus size={16} aria-hidden="true" />} {t(busy ? "Saving…" : editing ? "Save Changes" : "Add Availability")}
          </button>
          {editing && <button type="button" className="ef-btn ef-btn-ghost" onClick={clear}>{t("Cancel")}</button>}
        </div>
      </form>
      {error && <p className="ef-danger-text mt-2" role="alert">{t(error)}</p>}
      {!w?.verified && <p className="ef-muted mt-2">{t("You can set this after your account is approved.")}</p>}
      {!rows.length && every.length > 0 && (
        <p className="ef-note mt-3" data-tone="warning">
          {t("Your availability periods have ended, so you receive no requests now.")}{" "}
          <button type="button" className="ef-link" disabled={busy} onClick={() => save([])}>{t("Receive requests whenever I am online")}</button>
        </p>
      )}
      {rows.length > 0 && (
        <ul className="ef-when-list" aria-label={t("Saved availability")}>
          {rows.map((x) => (
            <li key={x.join()} data-on={same(x, editing) ? "" : undefined}>
              <CalendarClock size={18} aria-hidden="true" />
              <span>
                <b>{shown(x[0], i18n.language)}</b>
                <small>{t("until")} {shown(x[1], i18n.language)}</small>
              </span>
              <button type="button" className="ef-icon-btn" aria-label={t("Edit")} title={t("Edit")} disabled={busy} onClick={() => (setEditing(x), setError(""), setForm({ from: field(x[0]), until: field(x[1]) }))}><Pencil size={15} /></button>
              <button type="button" className="ef-icon-btn" aria-label={t("Remove")} title={t("Remove")} disabled={busy} onClick={async () => (await save(rows.filter((y) => !same(x, y)))) && same(x, editing) && clear()}><Trash2 size={15} /></button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
