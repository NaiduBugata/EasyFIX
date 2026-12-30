// Service Locations: the places of the location directory in which the Admin has made EasyFIX available.
import { jobTitle } from "../catalogPrice";
import { listed } from "../../locales";
import i18n from "i18next";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Ban, Check, MapPin, Pencil, Plus, Users } from "lucide-react";
import { ring } from "../maps/mapConfig";
import { LocationAdmins, LocationFigures, LocationServices, PlaceForm } from "../super/LocationTools";
import { api } from "../../services/api";
import OpsMap, { MARKER } from "../maps/OpsMap";
import { AddPlaces } from "../locations/AddPlaces";
import { useRegions } from "../locations/regions";
import { useLocationSearch, placeWhere, problem } from "../locations/search";
import { WorkerDetails } from "./AdminWorkers";
import { useNavigate } from "react-router-dom";
import { adminBase, may } from "../../services/portal";
import { BOOKING_GROUPS, FINISHED } from "./groups";
import { FigureNote, useFigureList } from "./FigureList";
import { useHashRecord, useRouteFilters, useRouteFlag } from "./route";
import {
  Confirm,
  DataTable,
  DetailHeader,
  Dialog,
  Empty,
  Fields,
  Metrics,
  MiniStats,
  PageHeader,
  RecordCards,
  SearchBox,
  Section,
  Select,
  Status,
  Tabs,
  Timeline,
  Toolbar,
  call,
  day,
  shortRef,
  uniq,
  when,
} from "./ui";

const PAGE = 24;
const active = (x) => x.active !== false;

/** `read` checks and prepares the answer before a page sees it. */
export function useLoaded(path, params, stamp, read = (data) => data) {
  const [state, setState] = useState({ data: null, error: "", busy: true });
  const [turn, setTurn] = useState(0);
  const key = path + JSON.stringify(params);
  useEffect(() => {
    if (!path) return;
    const stop = new AbortController();
    setState((s) => ({ ...s, busy: true }));
    const timer = setTimeout(() => {
      api.get(path, { params, signal: stop.signal }).then(read).then(
        (data) => setState({ data, error: "", busy: false }),
        (e) => !stop.signal.aborted && setState((s) => ({ ...s, error: problem(e), busy: false })),
      );
    }, 200);
    return () => (clearTimeout(timer), stop.abort());
  }, [key, stamp, turn]);
  return { ...state, again: () => setTurn((n) => n + 1) };
}

function AddHere({ d, ...rest }) {
  const { t } = useTranslation();
  const regions = useRegions(d);
  if (regions.ready) return <AddPlaces regions={regions} {...rest} />;
  return <p className="ef-note" data-tone={regions.error ? "danger" : "info"} role="status">{t(regions.error || "Loading…")}</p>;
}

// The bookings behind the counts of one location (services/locations.py, counts).
const WAITING = ["Requested", "Searching", "Acknowledgement required", "Unassigned", "Awaiting Worker"];
const PLACE_GROUPS = {
  Active: (j) => j.worker && ![...FINISHED, ...WAITING].includes(j.status),
  Pending: (j) => WAITING.includes(j.status),
  Scheduled: BOOKING_GROUPS["Upcoming visits"],
  Completed: (j) => j.status === "Completed",
  Cancelled: (j) => j.status === "Cancelled",
};
const CREW = {
  approved: (w) => w.verified,
  pending: (w) => !w.verified && !["Approved", "Rejected", "Cancelled"].includes(w.application),
  online: (w) => w.verified && w.state === "online",
};
// ---------------- Location detail ----------------
export function LocationDetails({ id, d, send, onClose, initialTab = "overview" }) {
  const { data: x, error } = useLoaded("/service-locations/detail", { locality: id }, d);
  const [tab, setTab] = useState(initialTab);
  const [change, setChange] = useState(false);
  const [remove, setRemove] = useState(null);
  const [assign, setAssign] = useState("");
  const [workerId, setWorkerId] = useState(null);
  const [editing, setEditing] = useState(false);
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [only, setOnly] = useState("");
  const [crew, setCrew] = useState("");
  const pick = (name) => ({ on: only === name, onClick: () => setOnly(only === name ? "" : name) });
  if (!x)
    return (
      <Dialog open onClose={onClose} icon={MapPin} eyebrow="Service location" title={id}>
        {error ? <p className="ef-note" data-tone="danger" role="alert">{error}</p> : <p className="ef-muted" role="status">{t("Loading…")}</p>}
      </Dialog>
    );
  const loc = x.locality, c = x.counts, on = active(loc);
  const worker = workerId && (d.workers || []).find((w) => w._id === workerId);
  const free = (d.accounts || []).filter((a) => a.role === "agent" && a.active && !x.agents.some((y) => y._id === a._id));
  const boss = Boolean(d.user.super);
  // Localities belong to the administrators of their district; the Super Admin watches.
  const own = !boss;
  const above = !on && loc.enabled;
  const pinShapes = x.boundaries.filter((b) => b.kind === "pin");
  const point = loc.location?.coordinates;
  const reach = loc.radiusKm && point ? [{ name: id, shape: ring(point, loc.radiusKm) }] : [];
  const outlines = reach.length ? reach : pinShapes.length ? pinShapes : x.boundaries;
  const tabs = [
    {
      id: "overview",
      label: "Overview",
      render: () => (
        <>
          <Section title="Location" icon={MapPin}>
            <Fields
              columns={3}
              missing="Not listed"
              items={[
                ["Telugu name", loc.te && <span lang="te">{loc.te}</span>],
                ["Type", loc.type],
                ["PIN code", (loc.pins || []).join(", ")],
                ["City, town or village", loc.city],
                ["Coverage radius", loc.radiusKm && loc.radiusKm + " km"],
                ["Mandal", loc.mandal],
                ["Municipality", loc.municipality],
                ["District", loc.district],
                ["State", loc.state],
                ["Other names", (x.place?.alt || []).join(", ")],
                ["Post offices", (x.place?.offices || []).join(", ")],
              ]}
            />
          </Section>
          <Section title="Service availability">
            <Fields
              columns={3}
              items={[
                ["Status", <Status value={on ? "Active" : "Inactive"} />],
                ["Activated", loc.activatedAt ? when(loc.activatedAt) : "Before activation dates were recorded"],
                ["Activated by", loc.activatedByName || "Not recorded"],
                !on && ["Deactivated", when(loc.deactivatedAt)],
                !on && ["Deactivated by", loc.deactivatedByName],
              ]}
            />
          </Section>
          {above && <p className="ef-note" data-tone="warning">{t("This is inactive because a region above it is inactive.")}</p>}
          <MiniStats
            items={[
              { label: "Assigned agents", value: c.agents, onClick: () => setTab("agents") },
              { label: "Approved workers", value: c.approvedWorkers, onClick: () => (setCrew("approved"), setTab("workers")) },
              { label: "Pending workers", value: c.pendingWorkers, onClick: () => (setCrew("pending"), setTab("workers")) },
              { label: "Online workers", value: c.onlineWorkers, onClick: () => (setCrew("online"), setTab("workers")) },
              { label: "Registered customers", value: c.customers, onClick: () => setTab("customers") },
              { label: "Total bookings", value: c.totalBookings, onClick: () => (setOnly(""), setTab("bookings")) },
            ]}
          />
          {on && !c.agents && <p className="ef-note" data-tone="warning">{t("No agent is assigned. New workers wait until an agent is assigned to this location.")}</p>}
          {on && !c.approvedWorkers && <p className="ef-note" data-tone="warning">{t("No approved worker covers this location yet, so bookings may stay unassigned.")}</p>}
        </>
      ),
    },
    {
      id: "agents",
      label: "Agents",
      badge: c.agents,
      render: () => (
        <Section title="Assigned agents" icon={Users}>
          {x.agents.length ? (
            <ul className="ef-list">
              {x.agents.map((a) => (
                <li key={a._id} className="ef-list-item">
                  <span className="ef-cell-main">
                    <b>{a.name}</b>
                    <small className="ef-muted block">{[a.phone, a.since && i18n.t("Assigned") + " " + day(a.since)].filter(Boolean).join(", ")}</small>
                  </span>
                  <button type="button" className="ef-btn ef-btn-danger-outline ef-btn-sm" onClick={() => setRemove(a)}>
                    {t("Remove")}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ef-muted">{t("No agent is assigned.")}</p>
          )}
          {on ? (
            <form
              className="ef-inline-form mt-3"
              onSubmit={(e) => {
                e.preventDefault();
                call(send, "agent-assignments", { agent: assign, locality: id, action: "add" }).then(() => setAssign(""), () => {});
              }}
            >
              <label className="ef-label">
                {t("Assign agent")}
                <select required value={assign} onChange={(e) => setAssign(e.target.value)}>
                  <option value="">{t("Choose an agent")}</option>
                  {free.map((a) => (
                    <option key={a._id} value={a._id}>
                      {a.name} ({a.username})
                    </option>
                  ))}
                </select>
              </label>
              <button className="ef-btn ef-btn-primary">{t("Assign")}</button>
            </form>
          ) : (
            <p className="ef-muted mt-3">{t("Agents cannot be assigned while this location is inactive.")}</p>
          )}
        </Section>
      ),
    },
    {
      id: "workers",
      label: "Workers",
      badge: x.workers.length,
      render: () => (
        <DataTable
          caption="Workers"
          pageSize={8}
          empty={crew ? undefined : "No worker is registered in this location or covers it."}
          rows={x.workers.filter(CREW[crew] || (() => true))}
          onRowClick={(w) => setWorkerId(w._id)}
          rowLabel={(w) => i18n.t("Open") + " " + w.name}
          columns={[
            { key: "n", label: "Name", render: (w) => w.name },
            { key: "p", label: "Professions", render: (w) => (w.skills?.length ? listed(w.skills) : w.requested && listed([w.requested])) || "—" },
            { key: "h", label: "Registered in", render: (w) => w.area },
            { key: "v", label: "Verification", render: (w) => <Status value={w.verified ? "Approved" : w.application || "Pending"} /> },
            { key: "s", label: "Availability", render: (w) => <Status value={w.verified ? w.state : "offline"} /> },
          ]}
        />
      ),
    },
    {
      id: "customers",
      label: "Customers",
      badge: x.customers.length,
      render: () => (
        <DataTable
          caption="Customers"
          pageSize={8}
          empty="No customer is registered in this location."
          rows={x.customers}
          onRowClick={may(d.user, "customers") ? (u) => navigate(adminBase() + "/Customers#customer-" + encodeURIComponent(u._id)) : undefined}
          rowLabel={(u) => i18n.t("Open") + " " + u.name}
          columns={[
            { key: "n", label: "Name", render: (u) => u.name },
            { key: "p", label: "Mobile number", render: (u) => u.phone },
            { key: "c", label: "Registered", render: (u) => day(u.created) },
            { key: "s", label: "Account", render: (u) => <Status value={u.active === false ? "Inactive" : "Active"} /> },
          ]}
        />
      ),
    },
    {
      id: "services",
      label: "Services",
      render: () => <LocationServices key={(loc.disabledServices || []).join() + (loc.disabledCategories || []).join()} x={x} on={on} d={d} send={send} />,
    },
    {
      id: "bookings",
      label: "Bookings",
      badge: c.totalBookings,
      render: () => (
        <>
          <MiniStats
            items={[
              { label: "Active", value: c.activeBookings, ...pick("Active") },
              { label: "Pending", value: c.pendingBookings, ...pick("Pending") },
              { label: "Scheduled", value: c.scheduledBookings, ...pick("Scheduled") },
              { label: "Completed", value: c.completedBookings, ...pick("Completed") },
              { label: "Cancelled", value: c.cancelledBookings, ...pick("Cancelled") },
            ]}
          />
          <DataTable
            caption="Bookings"
            pageSize={8}
            empty={only ? undefined : "No booking was made in this location."}
            rows={only ? x.bookings.filter(PLACE_GROUPS[only]) : x.bookings}
            onRowClick={may(d.user, "bookings") ? (j) => navigate(adminBase() + "/Bookings#booking-" + encodeURIComponent(j._id)) : undefined}
            rowLabel={(j) => i18n.t("Open booking") + " " + shortRef(j._id)}
            columns={[
              { key: "r", label: "Reference", render: (j) => shortRef(j._id) },
              { key: "s", label: "Service", render: (j) => jobTitle(j) },
              { key: "c", label: "Booked", render: (j) => when(j.created) },
              { key: "t", label: "Service time", render: (j) => (j.scheduled ? when(j.scheduled) : "Immediate") },
              { key: "x", label: "Status", render: (j) => <Status value={j.status} /> },
            ]}
          />
        </>
      ),
    },
    { id: "figures", label: "Performance", render: () => <LocationFigures loc={loc} d={d} /> },
    ...(boss ? [{ id: "admins", label: "Administrators", render: () => <LocationAdmins loc={loc} d={d} /> }] : []),
    {
      id: "map",
      label: "Map",
      render: () =>
        point || outlines.length ? (
          <>
            <p className="ef-muted">
              {reach.length
                ? t("The circle is the coverage radius of {{n}} km.", { n: loc.radiusKm })
                : !outlines.length
                ? "No published boundary is available for this location."
                : pinShapes.length
                  ? i18n.t("The outline is the published boundary of PIN code {{name}}, not of the locality itself.", { name: pinShapes.map((b) => b.name).join(", ") })
                  : i18n.t("The outline is the boundary of {{name}} mandal, not of the locality itself.", { name: outlines[0].name })}
              {!point && " " + i18n.t("The exact position of this location is not in the source data.")}
            </p>
            <OpsMap points={point ? [{ id, location: point, color: MARKER.locality, shape: "pin", title: id, subtitle: placeWhere(loc) }] : []} outlines={outlines} height={420} label={i18n.t("Map of") + " " + id} emptyText="" />
          </>
        ) : (
          <Empty title="No position is known for this location">{t("Its coordinates and boundary are not in the source data.")}</Empty>
        ),
    },
    {
      id: "history",
      label: "Activity History",
      render: () => (
        <Timeline
          empty="No activity has been recorded for this location."
          items={x.history.map((h) => ({ time: when(h.at), title: h.action + (h.agent ? ": " + h.agent : h.note && h.action.startsWith("Service") ? ": " + h.note : ""), note: [i18n.t("By") + " " + h.by, h.note && !h.action.startsWith("Service") ? h.note : ""].filter(Boolean).join(". ") }))}
        />
      ),
    },
  ];
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        label={i18n.t("Service location:") + " " + id}
        header={
          <DetailHeader
            icon={MapPin}
            eyebrow="Service location"
            title={id}
            status={<Status value={on ? "Active" : "Inactive"} />}
            meta={[placeWhere(loc) || loc.city, (loc.pins || []).length ? i18n.t("PIN code") + " " + loc.pins.join(", ") : null].filter(Boolean)}
            stats={[
              { label: "Workers", value: c.workers },
              { label: "Customers", value: c.customers },
            ]}
          />
        }
        footer={
          <>
            <div className="ef-foot-sep">
              {own && !above && <button type="button" className={on ? "ef-btn ef-btn-danger-outline" : "ef-btn ef-btn-secondary"} onClick={() => setChange(true)}>
                {on ? <Ban size={15} /> : <Check size={15} />} {on ? t("Deactivate Location") : t("Reactivate Location")}
              </button>}
              {own && <button type="button" className="ef-btn ef-btn-secondary" onClick={() => setEditing(true)}><Pencil size={15} /> {t("Edit details")}</button>}
            </div>
            <button type="button" className="ef-btn ef-btn-primary" onClick={onClose}>
              {t("Done")}
            </button>
          </>
        }
      >
        <Tabs tabs={tabs} value={tab} onChange={(id) => (setTab(id), setOnly(""), setCrew(""))} label="Location sections" />
      </Dialog>
      {worker && <WorkerDetails w={worker} d={d} send={send} onClose={() => setWorkerId(null)} />}
      {editing && <PlaceForm x={loc} d={d} send={send} onClose={() => setEditing(false)} onSaved={(name) => name !== id && onClose()} />}
      <Confirm
        open={change}
        onClose={() => setChange(false)}
        tone={on ? "danger" : "primary"}
        title={(on ? "Deactivate " : "Reactivate ") + id + "?"}
        message={
          on
            ? "New registrations, bookings, agent assignments and dispatch stop in this location. Accounts, history and bookings already under way are kept."
            : "Registrations, bookings and dispatch start again. Earlier agent assignments and worker approvals apply as before."
        }
        confirmLabel={on ? "Deactivate" : "Reactivate"}
        reason={on}
        optional
        onConfirm={(text) => call(send, "service-locations/status", { locality: id, active: !on, reason: text })}
      >
        {on && (
          <Fields
            columns={2}
            items={[
              ["Registered customers", c.customers],
              ["Registered workers", c.workers],
              ["Assigned agents", c.agents],
              ["Pending verifications", c.pendingWorkers],
              ["Active bookings", c.activeBookings],
              ["Pending bookings", c.pendingBookings],
              ["Scheduled bookings", c.scheduledBookings],
            ]}
          />
        )}
      </Confirm>
      <Confirm
        open={!!remove}
        onClose={() => setRemove(null)}
        title={i18n.t("Remove {{name}} from {{area}}?", { name: remove?.name || "", area: id })}
        message="Open applications in this locality are reallocated to another eligible agent."
        confirmLabel="Remove agent"
        onConfirm={() => call(send, "agent-assignments", { agent: remove._id, locality: id, action: "remove" })}
      />
    </>
  );
}

// ---------------- Mapping questions raised by an import ----------------
function ReviewDialog({ r, send, onClose }) {
  const { t } = useTranslation();
  const [q, setQ] = useState(r.locality);
  const [place, setPlace] = useState("");
  const [err, setErr] = useState("");
  const found = useLocationSearch({ q: r.kind === "unlinked" && q.trim().length > 1 ? q.trim() : "" }, { page: 30 });
  const finish = (data) => call(send, "service-locations/review", { review: r._id, ...data }).then(onClose, (e) => setErr(e.message));
  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      icon={MapPin}
      eyebrow="Location to check"
      title={r.locality}
      footer={
        <>
          <button type="button" className="ef-btn ef-btn-secondary" onClick={() => finish({})}>
            {t("Keep as it is")}
          </button>
          {r.kind === "unlinked" && (
            <button type="button" className="ef-btn ef-btn-primary" disabled={!place} onClick={() => finish({ place })}>
              {t("Link to selected place")}
            </button>
          )}
        </>
      }
    >
      <p>{r.text}</p>
      {err && <p className="ef-note" data-tone="danger" role="alert">{err}</p>}
      {r.kind === "unlinked" && (
        <div className="ef-loc-panel">
          <p className="ef-muted">{t("Linking adds its PIN code, mandal, district and map position. The location keeps its name, agents and history.")}</p>
          <SearchBox value={q} onChange={setQ} label="Search location name" />
          <div className="ef-loc-results" aria-busy={found.busy}>
            {!found.busy && !found.rows.length && <p>{t("No matching location was found.")}</p>}
            <ul>
              {found.rows
                .filter((x) => x.id)
                .map((x) => (
                  <li key={x.id}>
                    <label>
                      <input type="radio" name="place" disabled={x.status !== "none"} checked={place === x.id} onChange={() => setPlace(x.id)} />
                      <span>
                        <b>{x.name}</b>
                        <small>{[placeWhere(x), (x.pins || []).join(", ")].join(", ")}</small>
                      </span>
                      {x.status !== "none" && <Status value={i18n.t("Used by") + " " + x.area} tone="neutral" />}
                    </label>
                  </li>
                ))}
            </ul>
          </div>
        </div>
      )}
    </Dialog>
  );
}

// ---------------- Page ----------------
export function ServiceLocations({ d, send }) {
  const none = { state: "", district: "", pin: "", status: "", agent: "" };
  const [q, setQ] = useState("");
  const [f, setF] = useRouteFilters(none);
  const [page, setPage] = useState(0);
  const [tab, setTab] = useState("list");
  const [open, setOpen] = useHashRecord("location");
  const list = useFigureList(d.areas);
  const [adding, setAdding] = useRouteFlag("add");
  const [review, setReview] = useState(null);
  const [workerId, setWorkerId] = useState(null);
  const [notice, setNotice] = useState("");
  const [creating, setCreating] = useState(false);
  const [fixing, setFixing] = useState(null);
  const { t } = useTranslation();
  const boss = Boolean(d.user.super);
  useEffect(() => {
    setPage(0);
  }, [q, f]);
  const { data, error } = useLoaded("/service-locations", { q, ...f, ...(list.on && { of: list.of, by: list.by }), limit: PAGE, offset: page * PAGE }, d);
  const agents = (d.accounts || []).filter((a) => a.role === "agent");
  const unassigned = (d.applications || []).filter((a) => !a.agent && !a.closed);
  const worker = workerId && (d.workers || []).find((w) => w._id === workerId);
  const set = (k) => (v) => setF({ ...f, [k]: v, ...(k === "state" ? { district: "" } : {}) });
  const places = (d.areas || []).filter((x) => x.location?.coordinates);
  const total = data?.total ?? 0;
  const here = adminBase() + "/Coverage";
  const first = () => setTab("list");
  const tabs = [
    {
      id: "list",
      label: "Service locations",
      render: () =>
        !data ? (
          error ? <p className="ef-note" data-tone="danger" role="alert">{error}</p> : <p className="ef-muted" role="status">{t("Loading…")}</p>
        ) : (
          <>
            <RecordCards
              caption="Service locations"
              icon={MapPin}
              rows={data.rows}
              pageSize={PAGE}
              onOpen={(x) => setOpen(x._id)}
              rowLabel={(x) => i18n.t("Open") + " " + x._id}
              empty={data.configured ? "No service location matches the current filters." : "No service location has been added yet."}
              columns={[
                { key: "name", label: "Locality", slot: "title", render: (x) => x._id },
                { key: "pin", label: "PIN code", slot: "subtitle", render: (x) => (x.pins?.length ? i18n.t("PIN code") + " " + (x.pins.length > 2 ? i18n.t("{{pins}} and {{n}} more", { pins: x.pins[0], n: x.pins.length - 1 }) : x.pins.join(", ")) : i18n.t("PIN code not known")) },
                { key: "status", label: "Status", slot: "tag", render: (x) => <Status value={active(x) ? "Active" : "Inactive"} /> },
                { key: "m", more: true, label: "City, town or village", render: (x) => x.city || x.municipality || x.mandal },
                { key: "d", more: true, label: "District", render: (x) => x.district || i18n.t("Not linked") },
                { key: "s", more: true, label: "State", render: (x) => x.state || i18n.t("Not linked") },
                { key: "a", label: "Agents", slot: "stat", render: (x) => x.agents },
                { key: "w", label: "Workers", slot: "stat", render: (x) => x.workers },
                { key: "c", label: "Customers", slot: "stat", render: (x) => x.customers },
              ]}
            />
            {total > PAGE && (
              <div className="ef-pager">
                <span>
                  {t("Showing")}{" "}{page * PAGE + 1}–{Math.min(total, page * PAGE + PAGE)}{" "}{t("of")}{" "}{total}
                </span>
                <div className="ef-btn-row">
                  <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={!page} onClick={() => setPage(page - 1)}>
                    {t("Previous")}
                  </button>
                  <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={(page + 1) * PAGE >= total} onClick={() => setPage(page + 1)}>
                    {t("Next")}
                  </button>
                </div>
              </div>
            )}
          </>
        ),
    },
    {
      id: "map",
      label: "Map",
      render: () => (
        <OpsMap
          points={places.map((x) => ({ id: x._id, location: x.location.coordinates, color: active(x) ? MARKER.worker : MARKER.locality, title: x._id, subtitle: placeWhere({ ...x, name: x._id }) }))}
          height={480}
          legend={[{ label: "Active", color: MARKER.worker }, { label: "Inactive", color: MARKER.locality }]}
          emptyText="No service location has a known position yet."
          label="Service locations map"
        />
      ),
    },
    {
      id: "waiting",
      label: "Awaiting an agent",
      badge: unassigned.length,
      render: () => (
        <RecordCards
          caption="Applications awaiting agent allocation"
          avatar={(a) => a.workerName}
          onOpen={(a) => ((d.workers || []).some((w) => w._id === a.worker) ? setWorkerId(a.worker) : false)}
          detail={{ eyebrow: "Worker application", icon: Users }}
          rowLabel={(a) => i18n.t("Open application of") + " " + (a.workerName || "worker")}
          empty="No application is waiting for an agent."
          rows={unassigned}
          columns={[
            { key: "w", label: "Worker", slot: "title", render: (a) => a.workerName },
            { key: "l", label: "Locality", render: (a) => a.locality },
            { key: "s", label: "Submitted", render: (a) => when(a.submittedAt || a.at) },
          ]}
        />
      ),
    },
  ];
  if (data?.reviews.length)
    tabs.push({
      id: "reviews",
      label: "Needs checking",
      badge: data.reviews.length,
      render: () => (
        <RecordCards
          caption="Locations to check"
          icon={MapPin}
          rows={data.reviews}
          onOpen={(r) => (r.kind === "city" && !boss ? setFixing((d.areas || []).find((a) => a._id === r.locality)) : setReview(r))}
          rowLabel={(r) => i18n.t("Check") + " " + r.locality}
          columns={[
            { key: "n", label: "Locality", slot: "title", render: (r) => r.locality },
            { key: "t", label: "Reason", slot: "text", render: (r) => r.text },
          ]}
        />
      ),
    });
  const directory = data?.directory;
  return (
    <>
      <PageHeader
        title="Service Locations"
        count={data?.configured}
        description={boss ? "Localities added by the administrators of each district. Registrations and bookings are accepted only in active locations." : "Places where EasyFIX is available. Registrations, agent assignments and bookings are accepted only in active locations."}
        actions={
          !boss && (
            <>
              <button type="button" className="ef-btn ef-btn-secondary" onClick={() => (setNotice(""), setCreating({ city: "" }))}><MapPin size={16} /> {t("Create a location")}</button>
              <button type="button" className="ef-btn ef-btn-primary" onClick={() => (setNotice(""), setAdding(true))}><Plus size={16} /> {t("Add from directory")}</button>
            </>
          )
        }
      />
      {notice && <p className="ef-note" data-tone="success" role="status">{notice}</p>}
      <Metrics
        items={[
          { label: "Configured locations", value: data?.configured ?? "—", tone: "lavender", to: here, onClick: first },
          { label: "Active", value: data?.activeCount ?? "—", tone: "sage", to: here + "?status=Active", onClick: first },
          { label: "Inactive", value: data?.inactiveCount ?? "—", to: here + "?status=Inactive", onClick: first },
          { label: "Without an agent", value: data?.withoutAgent ?? "—", tone: "steel", to: here + "?agent=__none__", onClick: first },
        ]}
      />
      <Toolbar onReset={() => (setQ(""), setF(none))} resetDisabled={!q && !Object.values(f).some(Boolean)}>
        <SearchBox value={q} onChange={setQ} label="Search service locations" placeholder="Search locality, mandal or town" />
        <Select label="State" all="All states" value={f.state} onChange={set("state")} options={data?.states || []} />
        <Select label="District" all="All districts" value={f.district} onChange={set("district")} options={uniq((data?.districts || []).map((x) => x[0]))} />
        <label className="ef-select">
          <span className="sr-only">{t("PIN code")}</span>
          <input aria-label={t("Filter by PIN code")} inputMode="numeric" maxLength={6} placeholder={t("PIN code")} value={f.pin} onChange={(e) => set("pin")(e.target.value.replace(/\D/g, ""))} />
        </label>
        <Select label="Service status" all="All statuses" value={f.status} onChange={set("status")} options={["Active", "Inactive"]} />
        <Select label="Assigned agent" all="All agents" value={f.agent} onChange={set("agent")} options={[["__none__", "No agent"], ...agents.map((a) => [a._id, a.name])]} />
      </Toolbar>
      <FigureNote list={list} />
      <Tabs value={tabs.some((t) => t.id === tab) ? tab : "list"} onChange={setTab} label="Service location views" tabs={tabs} />
      {directory && !boss && (
        <p className="ef-muted">
          {t("Location directory:")}{" "}{directory.counts.places.toLocaleString("en-IN")}{" "}{t("places in Andhra Pradesh and Telangana, updated")}{" "}{day(directory.at)}{t(". Sources: Local Government Directory, India Post, © OpenStreetMap contributors (ODbL). Neighbourhood and colony coverage is incomplete.")}
        </p>
      )}
      {open && <LocationDetails id={open} d={d} send={send} onClose={() => setOpen(null)} />}
      {worker && <WorkerDetails w={worker} d={d} send={send} onClose={() => setWorkerId(null)} initialTab="allocation" />}
      {review && <ReviewDialog r={review} send={send} onClose={() => setReview(null)} />}
      {!boss && creating && <PlaceForm d={d} city={creating.city} send={send} onClose={() => setCreating(false)} onSaved={(name) => setNotice(name + " " + t("is now active."))} />}
      {fixing && <PlaceForm x={fixing} d={d} send={send} onClose={() => setFixing(null)} />}
      {!boss && adding && <AddHere d={d} send={send} onClose={() => setAdding(false)} onManual={(city) => (setAdding(false), setCreating({ city }))} onAdded={(names) => (setAdding(false), setNotice(names.length ? names.join(", ") + " " + t(names.length > 1 ? "are now active." : "is now active.") : t("The selected locations were already active.")))} />}
    </>
  );
}
