// The Admins, the locations and permissions each of them has, and what happens there.
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Activity, ClipboardList, IdCard, LayoutGrid, MapPin, Pencil, UserCog, UserPlus, Users } from "lucide-react";
import { DistrictChooser, useRegions } from "../locations/regions";
import PasswordInput from "../PasswordInput";
import PhoneNumberInput from "../PhoneNumberInput";
import { AccountSecurity } from "../admin/DetailParts";
import { useLoaded } from "../admin/ServiceLocations";
import { unattended } from "../admin/groups";
import { FigureNote, useFigureList } from "../admin/FigureList";
import { useHashRecord, useRouteFilters, useRouteFlag } from "../admin/route";
import { adminRoute } from "./parts";
import { jobTitle } from "../catalogPrice";
import { Avatar, Confirm, DataTable, DetailHeader, Dialog, Empty, Fields, Metrics, PageHeader, SearchBox, Section, Select, Status, Tabs, Timeline, Toolbar, call, cardOpen, matches, shortRef, when } from "../admin/ui";
import { BookingFigures, MoneyFigures } from "./SuperOverview";
import { readAdmin, readAdmins, useStamp } from "./parts";

export const PERMISSIONS = [
  ["agents", "Agents", "Create and suspend agents, and assign their localities"],
  ["workers", "Workers", "Allocate, suspend and follow the verification of workers"],
  ["customers", "Customers", "Help customers with their accounts"],
  ["bookings", "Bookings", "Cancel and reassign bookings"],
  ["disputes", "Disputes", "Resolve disputes"],
  ["finance", "Finance", "Record settlements and decide refunds"],
  ["pricing", "Local prices", "Change prices in the assigned locations, never the commission"],
  ["availability", "Service availability", "Switch services on or off in the assigned locations"],
];
const START = ["agents", "workers", "customers", "bookings", "disputes"];

function AdminForm({ x, d, send, onClose }) {
  const { t } = useTranslation();
  const regions = useRegions(d);
  const [districts, setDistricts] = useState(() => (x ? x.districts.map((y) => y.code) : []));
  const [picked, setPicked] = useState("");
  const active = regions.states.filter((s) => s.active);
  const state = picked || regions.districts.find((y) => districts.includes(y.code))?.stateCode || (active.length === 1 ? active[0].code : "");
  const [allowed, setAllowed] = useState(x ? x.permissions || [] : START);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = (e) => {
    e.preventDefault();
    const data = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, k === "password" ? v : v.trim()]));
    setBusy(true);
    setErr("");
    call(send, "platform/admins" + (x ? "/" + x._id : ""), { ...data, permissions: allowed, districts, ...(!x && { state }) })
      .then(() => onClose(true), (p) => (setErr(p.message), setBusy(false)));
  };
  return (
    <Dialog open onClose={() => onClose()} size="md" icon={x ? Pencil : UserPlus} title={x ? "Edit administrator" : "Add administrator"} subtitle="An administrator manages only the districts chosen here."
      footer={<><button type="button" className="ef-btn ef-btn-secondary" onClick={() => onClose()}>{t("Cancel")}</button><button type="submit" form="ef-admin-form" className="ef-btn ef-btn-primary" disabled={busy || !districts.length}>{t(busy ? "Saving…" : x ? "Save changes" : "Create administrator")}</button></>}
    >
      <form id="ef-admin-form" className="ef-form-grid" onSubmit={submit}>
        {err && <p className="ef-note ef-span" data-tone="danger" role="alert">{t(err)}</p>}
        <label className="ef-label">{t("Full name")}<input data-autofocus name="name" required minLength={2} maxLength={100} defaultValue={x?.name} /></label>
        <label className="ef-label">{t("Mobile number")}<PhoneNumberInput name="phone" required autoComplete="off" defaultValue={x?.phone} /></label>
        <label className="ef-label">{t("Email")}<input type="email" name="email" maxLength={254} defaultValue={x?.email} /></label>
        {!x && <label className="ef-label">{t("Username")}<input name="username" required pattern="[A-Za-z][A-Za-z0-9_.\-]{2,39}" title={t("3 to 40 characters, starting with a letter")} autoComplete="off" /></label>}
        {!x && <label className="ef-label ef-span">{t("Temporary password")}<PasswordInput name="password" autoComplete="new-password" minLength={12} maxLength={128} required placeholder={t("At least 12 characters")} /><span className="ef-muted">{t("They choose their own password when they first sign in.")}</span></label>}
        <DistrictChooser regions={regions} state={state} onState={setPicked} value={districts} onChange={setDistricts} />
        <fieldset className="perm-list ef-span">
          <legend>{t("What they may do there")}</legend>
          {PERMISSIONS.map(([id, name, note]) => (
            <label key={id}>
              <input type="checkbox" checked={allowed.includes(id)} onChange={() => setAllowed(allowed.includes(id) ? allowed.filter((k) => k !== id) : [...allowed, id])} />
              <span><b>{t(name)}</b><small>{t(note)}</small></span>
            </label>
          ))}
        </fieldset>
      </form>
    </Dialog>
  );
}

function AdminDetails({ id, d, send, stamp, onClose, onEdit }) {
  const { t } = useTranslation();
  const { data: x, error } = useLoaded("/platform/admins/" + id, undefined, stamp, readAdmin);
  const [tab, setTab] = useState("overview");
  const [ask, setAsk] = useState(false);
  const nav = useNavigate();
  if (!x) return <Dialog open onClose={onClose} icon={UserCog} title="Administrator">{error ? <p className="ef-note" data-tone="danger" role="alert">{t(error)}</p> : <p className="ef-muted" role="status">{t("Loading…")}</p>}</Dialog>;
  const on = x.active !== false;
  const scope = { user: d.user, params: { admin: id } };
  const go = (page, prefix, key = "_id") => ({ onRowClick: (r) => nav(adminRoute(page) + "#" + prefix + "-" + encodeURIComponent(r[key])), rowLabel: (r) => t("Open") + " " + (r.name || shortRef(r._id)) });
  const tabs = [
    { id: "overview", label: "Overview", icon: LayoutGrid, render: () => (
      <>
        <Section title="Account" icon={IdCard}><Fields items={[["Username", x.username], ["Mobile number", x.phone], ["Email address", x.email], ["Created", x.created && when(x.created)], ["Password", x.mustChange ? "Must be changed at the next sign-in" : "Set by the administrator"], ["Assigned districts", x.districts.map((y) => y.name + ", " + y.state).join("; ")], ["Permissions", PERMISSIONS.filter(([p]) => x.permissions?.includes(p)).map(([, name]) => t(name)).join(", ") || t("View only")]]} /></Section>
        <BookingFigures b={x.bookings} scope={scope} />
        <MoneyFigures m={x.finance} scope={scope} />
        <AccountSecurity target={x._id} name={x.name} />
      </>
    ) },
    { id: "locations", label: "Locations", icon: MapPin, badge: x.locations.length, render: () => (
      <DataTable {...go("Coverage", "location", "name")} caption="Locations" rows={x.places.map((p) => ({ ...p, _id: p.id }))} empty="No locality has been added to the assigned districts yet." columns={[
        { key: "n", label: "Location", render: (p) => <b>{p.name}</b> }, { key: "s", label: "Status", render: (p) => <Status value={p.active ? "Active" : "Inactive"} /> },
        { key: "b", label: "Bookings", align: "right", render: (p) => p.bookings }, { key: "w", label: "Approved workers", align: "right", render: (p) => p.workers },
      ]} />
    ) },
    { id: "people", label: "People", icon: Users, badge: x.agents.length + x.workers.length, render: () => (
      <>
        <Section title="Agents"><DataTable {...go("Agents", "agent")} caption="Agents" pageSize={6} rows={x.agents} empty="No agent is assigned to these locations." columns={[{ key: "n", label: "Name", render: (a) => a.name }, { key: "p", label: "Mobile number", render: (a) => a.phone }, { key: "s", label: "Account", render: (a) => <Status value={a.active ? "Active" : "Suspended"} /> }]} /></Section>
        <Section title="Workers"><DataTable {...go("Workers", "worker")} caption="Workers" pageSize={6} rows={x.workers} empty="No worker is registered in these locations." columns={[{ key: "n", label: "Name", render: (w) => w.name }, { key: "l", label: "Locality", render: (w) => w.area }, { key: "p", label: "Profession", render: (w) => w.requested }, { key: "s", label: "Status", render: (w) => <Status value={w.application || "Pending"} /> }]} /></Section>
      </>
    ) },
    { id: "bookings", label: "Bookings", icon: ClipboardList, badge: x.bookings.total, render: () => (
      <DataTable {...go("Bookings", "booking")} caption="Latest bookings" rows={x.recent} empty="No booking was made in these locations." columns={[{ key: "r", label: "Booking ID", render: (j) => shortRef(j._id) }, { key: "s", label: "Service", render: jobTitle }, { key: "l", label: "Locality", render: (j) => j.area }, { key: "c", label: "Booked", render: (j) => when(j.created) }, { key: "x", label: "Status", render: (j) => <Status value={j.status} /> }]} />
    ) },
    { id: "activity", label: "Activity", icon: Activity, render: () => <Timeline empty="This administrator has not changed anything yet." items={x.activity.map((h, i) => ({ key: h._id || i, time: when(h.at), title: t(h.action), note: h.locality }))} /> },
  ];
  return (
    <>
      <Dialog open onClose={onClose} label={x.name} header={<DetailHeader avatar={x.name} eyebrow="Administrator" title={x.name} status={<Status value={on ? "Active" : "Suspended"} />} meta={[x.districts.map((y) => y.name).slice(0, 3).join(", ") || t("No district assigned")]} />}
        footer={<><div className="ef-foot-sep"><button type="button" className={"ef-btn " + (on ? "ef-btn-danger-outline" : "ef-btn-secondary")} onClick={() => setAsk(true)}>{t(on ? "Suspend account" : "Reactivate account")}</button></div><button type="button" className="ef-btn ef-btn-primary" onClick={() => onEdit(x)}><Pencil size={15} aria-hidden="true" /> {t("Edit access")}</button></>}
      >
        <Tabs tabs={tabs} value={tab} onChange={setTab} label="Administrator sections" />
      </Dialog>
      <Confirm open={ask} onClose={() => setAsk(false)} title={on ? "Suspend this administrator?" : "Reactivate this administrator?"} message={on ? "They are signed out at once and cannot sign in. Their districts and history are kept." : "They can sign in again with their earlier districts and permissions."} tone={on ? "danger" : "primary"} confirmLabel={on ? "Suspend" : "Reactivate"} onConfirm={() => call(send, "action/" + x._id, { action: on ? "Suspend" : "Reactivate" })} />
    </>
  );
}

export default function Administrators({ d, send }) {
  const { t } = useTranslation();
  const [turn, setTurn] = useState(0);
  const stamp = useStamp(d) + turn;
  const { data, error } = useLoaded("/platform/admins", undefined, stamp, readAdmins);
  const [q, setQ] = useState("");
  const [open, setOpen] = useHashRecord("admin");
  const [f, setF] = useRouteFilters({ status: "" });
  const list = useFigureList(stamp);
  const [edit, setEdit] = useState(null);
  const [adding, setAdding] = useRouteFlag("add");
  const kinds = { Active: (x) => x.active !== false, Suspended: (x) => x.active === false, none: (x) => !x.districts.length };
  const rows = (data || []).filter((x) => list.has(x._id) && (!kinds[f.status] || kinds[f.status](x)) && matches(q, x.name, x.username, x.phone, ...x.districts.map((y) => y.name), ...x.locations.map((l) => l.name)));
  const without = (data || []).filter((x) => x.active !== false && !x.districts.length);
  const done = (saved) => (saved && setTurn((n) => n + 1), setEdit(null), adding && setAdding(false));
  const regions = useRegions(d);
  return (
    <>
      <PageHeader title="Administrators" count={data?.length} description="Each administrator manages the cities, localities, agents and bookings of the districts assigned here." actions={<button type="button" className="ef-btn ef-btn-primary" onClick={() => setAdding(true)}><UserPlus size={16} aria-hidden="true" /> {t("Add administrator")}</button>} />
      {data && <Metrics items={[{ label: "Administrators", value: data.length, tone: "lavender", to: adminRoute("Administrators") }, { label: "Active accounts", value: data.filter(kinds.Active).length, tone: "sage", to: adminRoute("Administrators", { status: "Active" }) }, { label: "Without a district", value: data.filter(kinds.none).length, tone: "steel", to: adminRoute("Administrators", { status: "none" }) }, { label: "Districts without an administrator", value: regions.ready ? regions.districts.filter(unattended).length : "—", to: adminRoute("Regions", { tab: "districts", admins: "none" }) }]} />}
      {without.length > 0 && (
        <div className="ef-note adm-without" data-tone="warning" role="status">
          <span>{t("These administrators have no district and see nothing in their portal:")}</span>
          {without.map((x) => <button key={x._id} type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setEdit(x)}><MapPin size={14} aria-hidden="true" /> {x.name + ": " + t("Assign district")}</button>)}
        </div>
      )}
      <FigureNote list={list} />
      <Toolbar onReset={() => (setQ(""), setF({}))} resetDisabled={!q && !f.status}><SearchBox value={q} onChange={setQ} label="Search administrators" placeholder="Search name, mobile or district" /><Select label="Status" all="All statuses" value={f.status} onChange={(status) => setF({ status })} options={["Active", "Suspended", ["none", "Without a district"]]} /></Toolbar>
      {!data ? (error ? <p className="ef-note" data-tone="danger" role="alert">{t(error)}</p> : <p className="ef-muted" role="status">{t("Loading…")}</p>) : !rows.length ? <Empty title={data.length ? "No administrator matches your search" : "No administrator has been added yet"} /> : (
        <div className="ef-card-grid" role="list" aria-label={t("Administrators")}>
          {rows.map((x) => (
            <article key={x._id} role="listitem" className="ef-record ef-row-click adm-card" {...cardOpen(() => setOpen(x._id), x.name)}>
              <div className="adm-head"><Avatar name={x.name} size={42} /><div><h3 className="ef-card-title">{x.name}</h3><small className="ef-muted">{x.phone}</small></div><Status value={x.active !== false ? "Active" : "Suspended"} /></div>
              <p><MapPin size={14} aria-hidden="true" /> {x.districts.length ? x.districts.slice(0, 3).map((y) => y.name).join(", ") + (x.districts.length > 3 ? ", +" + (x.districts.length - 3) : "") : t("No district assigned")}</p>
            </article>
          ))}
        </div>
      )}
      {open && <AdminDetails id={open} d={d} send={send} stamp={stamp} onClose={() => setOpen(null)} onEdit={setEdit} />}
      {(edit || adding) && <AdminForm key={edit?._id || "new"} x={edit} d={d} send={send} onClose={done} />}
    </>
  );
}
