// The state of the services behind EasyFIX, what is stuck, and the history of administrative changes.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Activity, History, RefreshCw } from "lucide-react";
import { useLoaded } from "../admin/ServiceLocations";
import { useNavigate } from "react-router-dom";
import { useRouteValue } from "../admin/route";
import { adminRoute } from "./parts";
import { jobTitle } from "../catalogPrice";
import { DataTable, Fields, Metrics, PageHeader, Section, Status, Tabs, shortRef, when } from "../admin/ui";

const ROLES = { super_admin: "Super Admin", admin: "Administrators", agent: "Agents", worker: "Workers", customer: "Customers" };

function Services() {
  const { t } = useTranslation();
  const [turn, setTurn] = useState(0);
  const { data: x, error, busy } = useLoaded("/platform/monitoring", undefined, turn);
  const nav = useNavigate();
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && setTurn((n) => n + 1), 20000);
    return () => clearInterval(timer);
  }, []);
  if (!x) return error ? <p className="ef-note" data-tone="danger" role="alert">{t(error)}</p> : <p className="ef-muted" role="status">{t("Loading…")}</p>;
  const see = (id) => document.getElementById(id)?.scrollIntoView({ block: "center", behavior: "smooth" });
  const bad = x.checks.filter((c) => !c.ok);
  return (
    <>
      <Section title="Service status" description={bad.length ? undefined : "Everything is working."} actions={<button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={busy} onClick={() => setTurn(turn + 1)}><RefreshCw size={14} aria-hidden="true" /> {t("Check again")}</button>}>
        <div className="sys-grid">
          {x.checks.map((c) => (
            <article key={c.name} className="sys-card" data-bad={c.ok ? undefined : ""}>
              <div><h3>{t(c.name)}</h3><Status value={c.ok ? "Working" : "Problem"} tone={c.ok ? "success" : "danger"} /></div>
              <p>{t("Last worked")}: {c.lastOk ? when(c.lastOk) : t("Not since the backend started")}</p>
              {c.error && <p>{t(c.error)}</p>}
              {c.ms != null && <p>{t("Answered in {{n}} ms", { n: c.ms })}</p>}
              {c.since && <p>{t("Running since")} {when(c.since)}</p>}
              {c.connections != null && <p>{t("{{n}} open connections", { n: c.connections })}</p>}
              {c.late > 0 && <p>{t("{{n}} bookings are late", { n: c.late })}</p>}
            </article>
          ))}
        </div>
      </Section>
      <Metrics items={[{ label: "Bookings without a worker", value: x.dispatch.length, tone: "lavender", onClick: () => see("Dispatch failures") }, { label: "Upcoming scheduled bookings", value: x.upcoming, tone: "steel", to: adminRoute("Bookings", { stage: "Upcoming visits" }) }, { label: "Verifications over 3 days old", value: x.waiting.length, tone: "sage", onClick: () => see("Waiting verifications") }, { label: "Late browser alerts", value: x.pushEnabled ? x.pushWaiting : "Off" }]} />
      <div className="ef-split">
        <Section title="Dispatch failures" id="Dispatch failures"><DataTable onRowClick={(j) => nav(adminRoute("Bookings") + "#booking-" + encodeURIComponent(j._id))} rowLabel={(j) => t("Open booking") + " " + shortRef(j._id)} caption="Dispatch failures" pageSize={6} rows={x.dispatch} empty="Every booking found a worker or is still being offered." columns={[{ key: "r", label: "Booking ID", render: (j) => shortRef(j._id) }, { key: "s", label: "Service", render: jobTitle }, { key: "l", label: "Locality", render: (j) => j.area }, { key: "c", label: "Booked", render: (j) => when(j.created) }]} /></Section>
        <Section title="Waiting verifications" id="Waiting verifications"><DataTable onRowClick={(a) => nav(adminRoute("Workers") + "#worker-" + encodeURIComponent(a.worker))} rowLabel={(a) => t("Open") + " " + a.workerName} caption="Waiting verifications" pageSize={6} rows={x.waiting} empty="No verification has waited longer than 3 days." columns={[{ key: "w", label: "Worker", render: (a) => a.workerName }, { key: "l", label: "Locality", render: (a) => a.locality }, { key: "a", label: "Agent", render: (a) => a.agentName || t("Not assigned") }, { key: "s", label: "Submitted", render: (a) => when(a.submittedAt) }]} /></Section>
      </div>
      <div className="ef-split">
        <Section title="Failed background jobs"><DataTable caption="Failed background jobs" pageSize={6} rows={x.failures.map((e, i) => ({ ...e, _id: i }))} empty="No background job has failed." columns={[{ key: "t", label: "Job", render: (e) => e.task }, { key: "e", label: "Problem", render: (e) => e.error }, { key: "a", label: "Time", render: (e) => when(e.at) }]} /></Section>
        <Section title="Portals" description="Active accounts, and how many people are signed in."><Fields items={x.portals.map((p) => [ROLES[p.role], t("{{n}} accounts, {{m}} signed in", { n: p.accounts, m: p.signedIn })])} /></Section>
      </div>
    </>
  );
}

const PAGE = 50;
const show = (v) => (v == null || v === "" || (Array.isArray(v) && !v.length) ? "—" : typeof v === "object" ? (Array.isArray(v) ? v.join(", ") : JSON.stringify(v)) : String(v));
function Changes({ d }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const { data, error } = useLoaded("/platform/history", { offset: page * PAGE, limit: PAGE }, d.audit?.[0]?._id);
  if (!data) return error ? <p className="ef-note" data-tone="danger" role="alert">{t(error)}</p> : <p className="ef-muted" role="status">{t("Loading…")}</p>;
  return (
    <Section title="Administrative history" description="Changes to administrators, locations, prices, permissions and accounts. Nobody can edit or remove them.">
      <DataTable caption="Administrative history" pageSize={PAGE} rows={data.rows.map((x) => ({ ...x, _id: x.id }))} empty="No administrative change has been recorded yet." columns={[
        { key: "a", label: "Time", render: (x) => when(x.at) }, { key: "w", label: "Action", render: (x) => <b>{t(x.action)}</b> }, { key: "t", label: "Record", render: (x) => x.target || "—" }, { key: "b", label: "By", render: (x) => x.by || "EasyFIX" },
        { key: "c", label: "Change", render: (x) => (x.changes || []).map((c) => t(c.field) + ": " + (c.before != null ? show(c.before) + " " + t("to") + " " : "") + show(c.after)).join("; ") || "—" },
      ]} />
      {data.total > PAGE && <div className="ef-btn-row"><button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={!page} onClick={() => setPage(page - 1)}>{t("Previous")}</button><button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={(page + 1) * PAGE >= data.total} onClick={() => setPage(page + 1)}>{t("Next")}</button></div>}
    </Section>
  );
}

export default function Monitoring({ d }) {
  const [tab, setTab] = useRouteValue("tab", "status");
  return (
    <>
      <PageHeader title="System monitoring" description="Live checks of the services behind EasyFIX." />
      <Tabs value={tab} onChange={setTab} label="Monitoring sections" tabs={[{ id: "status", label: "Service status", icon: Activity, render: () => <Services /> }, { id: "history", label: "Administrative history", icon: History, render: () => <Changes d={d} /> }]} />
    </>
  );
}
