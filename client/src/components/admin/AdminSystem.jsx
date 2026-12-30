// Admin Audit log, Settings and Profile.
import { useState } from "react";
import { useRouteValue } from "./route";
import { useTranslation } from "react-i18next";
import { FileText, History } from "lucide-react";
import { PasswordForm } from "../Workspace";
import CustomerProfile from "../CustomerProfile";
import i18n from "i18next";
import { LANGUAGES } from "../../locales";
import { usePreferencesStore } from "../../stores/preferences";
import { Dialog, Fields, PageHeader, RecordCards, Ref, SearchBox, Section, Select, Tabs, Toolbar, call, matches, titleCase, uniq, when } from "./ui";

// ---------------- Audit ----------------
const pretty = (v) => JSON.stringify(v, null, 2);
export function AdminAudit({ d }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [actor, setActor] = useState("");
  const [action, setAction] = useState("");
  const [sel, setSel] = useState(null);
  const who = (id) => {
    if (!id) return "System";
    if (id === "system") return "System";
    const a = (d.accounts || []).find((x) => x._id === id) || (d.workers || []).find((x) => x._id === id);
    return a ? a.name : i18n.t("Account ID:") + " " + String(id).slice(-6).toUpperCase();
  };
  const role = (id) => (d.accounts || []).find((x) => x._id === id)?.role;
  const entity = (x) => x.worker || x.job || x.target || x.entity;
  const rows = (d.audit || []).filter((x) => (!actor || x.actor === actor) && (!action || x.action === action) && matches(q, x.action, who(x.actor), who(entity(x)), entity(x)));
  const item = sel && (d.audit || []).find((x) => x._id === sel);
  return (
    <>
      <PageHeader title="Audit" description="The latest 100 administrative and system actions. Entries cannot be edited or removed." />
      <Toolbar onReset={() => (setQ(""), setActor(""), setAction(""))} resetDisabled={!q && !actor && !action}>
        <SearchBox value={q} onChange={setQ} label="Search audit log" placeholder="Search action, actor or record" />
        <Select label="Actor" all="All actors" value={actor} onChange={setActor} options={uniq((d.audit || []).map((x) => x.actor)).map((id) => [id, who(id)])} />
        <Select label="Action" all="All actions" value={action} onChange={setAction} options={uniq((d.audit || []).map((x) => x.action))} />
      </Toolbar>
      <RecordCards
        caption="Audit log"
        icon={History}
        rows={rows}
        onOpen={(x) => setSel(x._id)}
        rowLabel={() => "Open audit entry"}
        initialSort={{ key: "at", dir: "desc" }}
        columns={[
          { key: "at", label: "Time", slot: "subtitle", sort: (x) => x.at, render: (x) => when(x.at) },
          {
            key: "actor",
            label: "Actor",
            sort: (x) => who(x.actor),
            render: (x) => who(x.actor) + (role(x.actor) ? ", " + titleCase(role(x.actor)) : ""),
          },
          { key: "action", label: "Action", slot: "title", sort: (x) => x.action, render: (x) => x.action },
          { key: "entity", label: "Record", render: (x) => (entity(x) ? who(entity(x)) : "—") },
        ]}
      />
      {item && (
        <Dialog open onClose={() => setSel(null)} size="md" icon={History} eyebrow="Audit entry" title={item.action} subtitle={when(item.at)} footer={<button type="button" className="ef-btn ef-btn-primary" onClick={() => setSel(null)}>{t("Done")}</button>}>
          <Section title="Entry details" icon={FileText}>
          <Fields
            columns={2}
            items={[
              ["Actor", who(item.actor)],
              ["Actor role", role(item.actor) ? titleCase(role(item.actor)) : "—"],
              ["Record", entity(item) ? who(entity(item)) : "—"],
              ["Record reference", entity(item) ? <Ref id={entity(item)} /> : "—"],
              ["Entry reference", <Ref id={item._id} />],
            ]}
          />
          </Section>
          {(item.before || item.after) && (
            <div className="ef-split">
              {item.before && (
                <Section title="Before">
                  <pre className="ef-code">{pretty(item.before)}</pre>
                </Section>
              )}
              {item.after && (
                <Section title="After">
                  <pre className="ef-code">{pretty(item.after)}</pre>
                </Section>
              )}
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}

// ---------------- Settings ----------------
const WEIGHTS = ["Ratings", "Completion", "Arrival", "Response", "Cancellation", "Complaints", "Conduct"];

function DispatchSettings({ d, send }) {
  const { t } = useTranslation();
  const s = d.settings || {};
  const [v, setV] = useState({ ...s, weights: [...(s.weights || [])], radii: [...(s.radii || [])] });
  const [msg, setMsg] = useState({});
  const total = (v.weights || []).reduce((t, x) => t + Number(x || 0), 0);
  const save = (e) => {
    e.preventDefault();
    setMsg({});
    const { _id, ...rest } = v;
    call(send, "settings", { ...rest, weights: v.weights.map(Number), radii: v.radii.map(Number) }).then(
      () => setMsg({ tone: "success", text: "Dispatch settings saved." }),
      (x) => setMsg({ tone: "danger", text: x.message }),
    );
  };
  const num = (k, label, hint, min, max) => (
    <label className="ef-label" key={k}>
      {label}
      <input type="number" min={min} max={max} required value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
      {hint && <span className="ef-muted">{hint}</span>}
    </label>
  );
  return (
    <form onSubmit={save}>
      <Section title="Dispatch">
        <div className="ef-form-grid">
          {num("seconds", "Offer acceptance window (seconds)", "How long each professional has to accept an offer.", 5, 300)}
          {num("fresh", "Location freshness (seconds)", "GPS positions older than this are not used for dispatch.", 30, 600)}
          {num("speed", "Travel speed estimate (km/h)", "Used to estimate straight-line travel time.", 1, 100)}
          {num("cohort", "Workers offered per round", null, 2, 100)}
          <fieldset className="ef-span ef-fieldset">
            <legend>{t("Search radii (km), smallest first")}</legend>
            <div className="ef-form-grid ef-grid-3">
              {(v.radii || []).map((r, i) => (
                <label key={i} className="ef-label">
                  {t("Radius")}{" "}{i + 1}
                  <input type="number" step="0.1" min="0.1" max="100" required value={r} onChange={(e) => setV({ ...v, radii: v.radii.map((x, j) => (j === i ? e.target.value : x)) })} />
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </Section>
      <div className="ef-form-actions">
        <button className="ef-btn ef-btn-primary" disabled={total !== 100}>
          {t("Save dispatch settings")}
        </button>
        {msg.text && (
          <span className="ef-note" data-tone={msg.tone} role="status">
            {msg.text}
          </span>
        )}
      </div>
    </form>
  );
}

export function AdminSettings({ d, send }) {
  const { t } = useTranslation();
  const [tab, setTab] = useRouteValue("tab", d.user.super ? "dispatch" : "preferences");
  const lang = usePreferencesStore((s) => s.lang);
  const setLanguage = usePreferencesStore((s) => s.setLanguage);
  return (
    <>
      <PageHeader title="Settings" description={d.user.super ? "Dispatch rules, your language and password. The appearance is in your profile." : "Your language and password. The appearance is in your profile."} />
      <Tabs
        value={tab}
        onChange={setTab}
        label="Settings sections"
        tabs={[
          ...(d.user.super ? [{ id: "dispatch", label: "Dispatch", render: () => <DispatchSettings d={d} send={send} /> }] : []),
          {
            id: "preferences",
            label: "Language",
            render: () => (
              <>
                <Section title={t("Language")}>
                  <div className="ef-btn-row" role="radiogroup" aria-label={t("Interface language")}>
                    {LANGUAGES.map(([code, label]) => (
                      <button
                        key={code}
                        type="button"
                        role="radio"
                        aria-checked={lang === code}
                        className={"ef-btn " + (lang === code ? "ef-btn-primary" : "ef-btn-secondary")}
                        onClick={() => setLanguage(code)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </Section>
              </>
            ),
          },
          {
            id: "security",
            label: "Security",
            render: () => (
              <Section title="Change your password" description="You are signed out after changing it.">
                <div className="ef-password-reset">
                  <PasswordForm />
                </div>
              </Section>
            ),
          },
        ]}
      />
    </>
  );
}

// ---------------- Profile ----------------
export const AdminProfile = (props) => <CustomerProfile {...props} />;
