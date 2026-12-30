// Admin operations workspace: filters, live summary, map with clustering, and active requests / worker availability.
import { adminBase } from "../../services/portal";
import { listed } from "../../locales";
import i18n from "i18next";
import { useTranslation } from "react-i18next";
import { jobTitle } from "../catalogPrice";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ClipboardList, RefreshCw } from "lucide-react";
import OpsMap, { MARKER } from "../maps/OpsMap";
import { bookingRoute } from "../maps/useRoute";
import { inStage } from "./groups";
import { useRouteFilters, useRouteValue } from "./route";
import { BookingDetails, FINISHED, bookingType } from "./AdminBookings";
import { WorkerDetails } from "./AdminWorkers";
import { DateRangeFields, Empty, Fields, Metrics, PageHeader, RecordCards, Ref, SearchBox, Section, Select, Status, Tabs, Toolbar, matches, shortRef, uniq, when } from "./ui";

const EMPTY = { area: "", service: "", status: "", availability: "", from: "", to: "", group: "" };
const GROUPS = { unassigned: (j) => !j.worker, ongoing: (j) => inStage(j, "Ongoing") };
const dayStart = (v) => (v ? Date.parse(v + "T00:00:00+05:30") / 1000 : null);

export default function AdminOperations({ d, send, refresh }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [f, setF] = useRouteFilters(EMPTY);
  const [tab, setTab] = useRouteValue("tab", "requests");
  const [sel, setSel] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [workerId, setWorkerId] = useState(null);
  const openWorker = workerId && d.workers.find((w) => w._id === workerId);
  const [busy, setBusy] = useState(false);
  const active = (d.jobs || []).filter((j) => !FINISHED.includes(j.status));
  const from = dayStart(f.from), to = dayStart(f.to);
  const jobs = useMemo(
    () =>
      active.filter(
        (j) =>
          (!f.group || GROUPS[f.group]?.(j)) &&
          (!f.area || j.area === f.area) &&
          (!f.service || j.service === f.service) &&
          (!f.status || j.status === f.status) &&
          (from == null || j.created >= from) &&
          (to == null || j.created < to + 86400) &&
          matches(q, j._id, j.service, j.serviceName, j.area, j.customerName, j.workerName, j.status),
      ),
    [active, f, q],
  );
  const workers = useMemo(
    () =>
      d.workers.filter(
        (w) =>
          w.verified &&
          (!f.area || w.area === f.area || (w.areas || []).includes(f.area)) &&
          (!f.service || (w.skills || []).includes(f.service)) &&
          (!f.availability || w.state === f.availability) &&
          matches(q, w.name, w.area, w.state),
      ),
    [d.workers, f, q],
  );
  const travelling = new Set(active.filter((j) => j.status === "On the way" && j.worker).map((j) => j.worker));
  const points = [
    ...jobs
      .filter((j) => j.location?.coordinates)
      .map((j) => ({ id: "job:" + j._id, ref: j, kind: "booking", location: j.location.coordinates, shape: "pin", color: j.worker ? MARKER.booking : MARKER.unassigned, title: jobTitle(j) + " " + "#" + j._id.slice(-6).toUpperCase() })),
    ...workers
      .filter((w) => w.location?.coordinates && w.locationSource !== "locality" && w.state !== "offline")
      .map((w) => ({ id: "worker:" + w._id, ref: w, kind: "worker", location: w.location.coordinates, color: travelling.has(w._id) ? MARKER.travelling : w.state === "busy" ? MARKER.busy : MARKER.worker, title: w.name + " (" + w.state + ")" })),
  ];
  const selected = sel && points.find((p) => p.id === sel);
  // Only the selected booking, or the selected professional's current booking, shows its route.
  const routed = selected && (selected.kind === "booking" ? selected.ref : active.find((j) => j.worker === selected.ref._id && j.tracking));
  const show = (id, filter) => (e) => (setQ(""), setTab(id), setF({ ...EMPTY, ...filter }), document.querySelector(".ef-ops-side")?.scrollIntoView({ block: "nearest" }));
  const summary = [
    { label: "Active bookings", value: active.length, tone: "lavender", onClick: show("requests") },
    { label: "Unassigned bookings", value: active.filter((j) => !j.worker).length, onClick: show("requests", { group: "unassigned" }), on: f.group === "unassigned" },
    { label: "Available workers", value: d.workers.filter((w) => w.verified && w.state === "online").length, tone: "sage", onClick: show("workers", { availability: "online" }), on: f.availability === "online" },
    { label: "Ongoing jobs", value: active.filter(GROUPS.ongoing).length, tone: "steel", onClick: show("requests", { group: "ongoing" }), on: f.group === "ongoing" },
  ];
  const card = (p) => {
    if (!p) return null;
    if (p.kind === "booking") {
      const j = p.ref;
      return (
        <div className="space-y-3">
          <div>
            <b>{jobTitle(j)}</b>
            <div className="ef-muted"><Ref id={j._id} named /></div>
          </div>
          <Fields columns={1} items={[["Status", <Status value={j.status} />], ["Customer", j.customerName], ["Locality", j.area], ["Assigned worker", j.workerName || "Unassigned"], ["Booked", when(j.created)]]} />
          <button type="button" className="ef-btn ef-btn-primary ef-btn-sm w-full" onClick={() => setOpenId(j._id)}>
            {t("View details")}
          </button>
        </div>
      );
    }
    const w = p.ref;
    const job = active.find((j) => j.worker === w._id);
    return (
      <div className="space-y-3">
        <b>{w.name}</b>
        <Fields columns={1} items={[["Availability", <Status value={travelling.has(w._id) ? "On the way" : w.state} />], ["Professions", listed(w.skills)], ["Locality", w.area], ["Current booking", job ? job.service + " " + "#" + job._id.slice(-6).toUpperCase() : "None"]]} />
        {job ? (
          <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm w-full" onClick={() => setOpenId(job._id)}>
            {t("View current booking")}
          </button>
        ) : (
          <Link className="ef-btn ef-btn-secondary ef-btn-sm w-full" to={adminBase() + "/Workers#worker-" + w._id}>
            {t("Open worker profile")}
          </Link>
        )}
      </div>
    );
  };
  const open = openId && (d.jobs || []).find((j) => j._id === openId);
  return (
    <>
      <PageHeader
        title="Operations"
        description="Live view of open service requests and professionals in the field."
        actions={
          <button
            type="button"
            className="ef-btn ef-btn-secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await refresh?.();
              } finally {
                setBusy(false);
              }
            }}
          >
            <RefreshCw size={15} className={busy ? "animate-spin" : ""} />{" "}{t("Refresh")}
          </button>
        }
      />
      <Toolbar
        onReset={() => (setQ(""), setF(EMPTY))}
        resetDisabled={!q && !Object.values(f).some(Boolean)}
        secondary={
          <DateRangeFields
            fromLabel="Booked from"
            toLabel="Booked through"
            from={f.from}
            to={f.to}
            onFromChange={(v) => setF({ ...f, from: v })}
            onToChange={(v) => setF({ ...f, to: v })}
          />
        }
      >
        <SearchBox value={q} onChange={setQ} label="Search operations" placeholder="Search booking, customer, worker" />
        <Select label="Locality" all="All localities" value={f.area} onChange={(v) => setF({ ...f, area: v })} options={uniq([...active.map((j) => j.area), ...d.workers.map((w) => w.area)])} />
        <Select label="Service category" all="All categories" value={f.service} onChange={(v) => setF({ ...f, service: v })} options={uniq(active.map((j) => j.service).concat((d.allServices || []).map((s) => s._id)))} />
        <Select label="Booking status" all="All statuses" value={f.status} onChange={(v) => setF({ ...f, status: v })} options={uniq(active.map((j) => j.status))} />
        <Select label="Worker availability" all="All availability" value={f.availability} onChange={(v) => setF({ ...f, availability: v })} options={[["online", "Online"], ["busy", "Busy"], ["offline", "Offline"], ["unavailable", "Unavailable"]]} />
      </Toolbar>
      <Metrics items={summary} />
      <div className="ef-workspace">
        <OpsMap
          points={points}
          selectedId={sel}
          onSelect={(p) => setSel(p?.cluster ? null : p?.id || null)}
          renderSelected={() => card(selected)}
          {...(routed?.tracking ? bookingRoute(routed, "admin").props : {})}
          legend={[
            { label: "Booking, assigned", color: MARKER.booking, shape: "pin" },
            { label: "Booking, unassigned", color: MARKER.unassigned, shape: "pin" },
            { label: "Available worker", color: MARKER.worker },
            { label: "Busy worker", color: MARKER.busy },
            { label: "Travelling to customer", color: MARKER.travelling },
          ]}
          emptyText="No open requests or live professionals with a location match these filters."
        />
        <Section className="ef-ops-side">
          <Tabs
            value={tab}
            onChange={setTab}
            label="Operations lists"
            tabs={[
              {
                id: "requests",
                label: "Active requests",
                badge: jobs.length,
                render: () =>
                  jobs.length ? (
                    <div className="ef-list-scroll">
                      <RecordCards
                        caption="Active requests"
                        icon={ClipboardList}
                        rows={jobs}
                        onOpen={(j) => setOpenId(j._id)}
                        rowLabel={(j) => i18n.t("Open booking") + " " + shortRef(j._id)}
                        columns={[
                          { key: "service", label: "Service", slot: "title", render: (j) => jobTitle(j) },
                          { key: "ref", label: "Booking ID", slot: "subtitle", render: (j) => <Ref id={j._id} /> },
                          { key: "status", label: "Status", slot: "tag", render: (j) => <Status value={j.status} /> },
                          { key: "customer", label: "Customer", render: (j) => j.customerName || "—" },
                          { key: "area", more: true, label: "Locality", render: (j) => j.area },
                          { key: "worker", label: "Worker", render: (j) => j.workerName || "Unassigned" },
                          { key: "time", more: true, label: "Time", render: (j) => (bookingType(j) === "Scheduled" ? i18n.t("Scheduled") + " " + when(j.scheduled) : i18n.t("Booked") + " " + when(j.created)) },
                        ]}
                      />
                    </div>
                  ) : (
                    <Empty title="No active requests">{t("Nothing matches the current filters.")}</Empty>
                  ),
              },
              {
                id: "workers",
                label: "Worker availability",
                badge: workers.filter((w) => w.state !== "offline").length,
                render: () =>
                  workers.length ? (
                    <div className="ef-list-scroll">
                      <RecordCards
                        caption="Worker availability"
                        avatar={(w) => w.name}
                        rows={workers}
                        onOpen={(w) => setWorkerId(w._id)}
                        rowLabel={(w) => i18n.t("Open worker") + " " + w.name}
                        columns={[
                          { key: "name", label: "Worker", slot: "title", render: (w) => w.name },
                          { key: "skills", label: "Professions", slot: "subtitle", render: (w) => listed(w.skills) || "No approved profession" },
                          { key: "state", label: "Availability", slot: "tag", render: (w) => <Status value={travelling.has(w._id) ? "On the way" : w.state} /> },
                          { key: "area", label: "Locality", render: (w) => w.area },
                          {
                            key: "act",
                            slot: "foot",
                            render: (w) =>
                              w.location?.coordinates && w.state !== "offline" && w.locationSource !== "locality" && (
                                <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" onClick={() => setSel("worker:" + w._id)}>
                                  {t("Locate")}
                                </button>
                              ),
                          },
                        ]}
                      />
                    </div>
                  ) : (
                    <Empty title="No approved workers match these filters" />
                  ),
              },
            ]}
          />
        </Section>
      </div>
      {openWorker && <WorkerDetails w={openWorker} d={d} send={send} onClose={() => setWorkerId(null)} />}
      {open && <BookingDetails j={open} d={d} send={send} onClose={() => setOpenId(null)} />}
    </>
  );
}
