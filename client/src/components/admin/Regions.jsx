// States and districts for the Super Admin; cities, towns and villages for the administrators of a district.
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Ban, Building2, Check, Landmark, Map as MapIcon, MapPin, Pencil, Plus, UserCog } from "lucide-react";
import { useRegions } from "../locations/regions";
import { placeName } from "../locations/search";
import { PlaceForm } from "../super/LocationTools";
import { AddCities, AddDistricts, AddPlaces, AddState } from "../locations/AddPlaces";
import { LocationDetails } from "./ServiceLocations";
import { adminBase } from "../../services/portal";
import { figureLink } from "./FigureList";
import { unattended } from "./groups";
import { useHashRecord, useRouteFilters, useRouteValue } from "./route";
import { Confirm, DataTable, DetailHeader, Dialog, Empty, Fields, Metrics, MiniStats, PageHeader, SearchBox, Section, Select, Status, Tabs, Toolbar, call, cardOpen, matches, uniq } from "./ui";

const KINDS = {
  state: { path: "states", icon: Landmark, add: "Add state", edit: "Edit state", name: "State" },
  district: { path: "districts", icon: MapIcon, add: "Add district", edit: "Edit district", name: "District" },
  city: { path: "cities", icon: Building2, add: "Add city, town or village", edit: "Edit city, town or village", name: "City, town or village" },
};
const TYPES = ["City", "Town", "Village"];
const address = (kind, x, step = "") => (kind === "city" ? "platform/cities/" + (step || "edit") + "?id=" + encodeURIComponent(x.id) : "platform/" + KINDS[kind].path + "/" + x.code + (step && "/" + step));
/** What the row's own switch says, and why it is off all the same when a region above it is off. */
const stateOf = (x) => (x.active ? "Active" : "Inactive");

function RegionForm({ kind, x, parent, regions, send, onClose }) {
  const { t, i18n } = useTranslation();
  const K = KINDS[kind];
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const above = kind === "city" ? regions.districts : [];
  const open = above.filter((p) => p.active || p.code === parent);
  const fixed = kind !== "city" && x && !x.custom;
  const submit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, v.trim()]));
    const body = { name: fixed ? x.name : f.name, te: f.te };
    if (kind === "city") {
      body.district = x ? x.districtCode : f.parent;
      body.type = f.type;
      body.pins = f.pins.split(/[\s,]+/).filter(Boolean);
      if (body.pins.some((p) => !/^[1-9]\d{5}$/.test(p))) return setErr("Each PIN code has 6 digits.");
    }
    setBusy(true);
    setErr("");
    call(send, x ? address(kind, x) : "platform/" + K.path, body).then(() => onClose(body.name), (p) => (setErr(p.message), setBusy(false)));
  };
  return (
    <Dialog open onClose={() => onClose()} size="md" icon={x ? Pencil : Plus} title={x ? K.edit : K.add} subtitle={x ? x.name : "Only for a real place that the list does not have. Its PIN code must belong to the district."}
      footer={<><button type="button" className="ef-btn ef-btn-secondary" onClick={() => onClose()}>{t("Cancel")}</button><button type="submit" form="ef-region" className="ef-btn ef-btn-primary" disabled={busy}>{t(busy ? "Saving…" : x ? "Save changes" : K.add)}</button></>}
    >
      <form id="ef-region" className="ef-form-grid" onSubmit={submit}>
        {err && <p className="ef-note ef-span" data-tone="danger" role="alert">{t(err)}</p>}
        {!x && above.length > 0 && (
          <label className="ef-label ef-span">{t("District")}
            <select name="parent" required defaultValue={parent || (open.length === 1 ? open[0].code : "")}>
              <option value="">{t("Select district")}</option>
              {open.map((p) => <option key={p.code} value={p.code}>{placeName(p, i18n.language) + ", " + p.state}</option>)}
            </select>
          </label>
        )}
        <label className="ef-label">{t("Name")}<input data-autofocus name="name" required minLength={2} maxLength={80} pattern="[^$<>:|.]+" defaultValue={x?.name} disabled={fixed} />{fixed && <span className="ef-muted">{t("This name comes from the government directory and stays as it is.")}</span>}</label>
        <label className="ef-label">{t("Telugu name")}<input name="te" lang="te" maxLength={100} defaultValue={x?.te} /></label>
        {kind === "city" && (
          <>
            <label className="ef-label">{t("Type")}<select name="type" defaultValue={x?.type || "City"}>{TYPES.map((v) => <option key={v} value={v}>{t(v)}</option>)}</select></label>
            <label className="ef-label">{t("PIN codes")}<input name="pins" required={!x} maxLength={420} placeholder={t("Separate several with commas")} defaultValue={(x?.pins || []).join(", ")} /></label>
          </>
        )}
      </form>
    </Dialog>
  );
}

function RegionDetails({ kind, x, regions, d, send, onClose, onEdit, onAdd, onOpen }) {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const [ask, setAsk] = useState(false);
  const [place, setPlace] = useState(null);
  const K = KINDS[kind];
  const may = Boolean(d.user.super) === (kind !== "city");
  const inside = kind === "state" ? regions.districts.filter((y) => y.stateCode === x.code) : kind === "district" ? regions.cities.filter((y) => y.districtCode === x.code) : [];
  const places = (d.areas || []).filter((a) => (kind === "city" ? a.cityId === x.id : kind === "district" && a.districtCode === x.code));
  const above = !x.active && x.enabled;
  const [tab, setTab] = useState("overview");
  const tabs = [
    { id: "overview", label: "Overview", render: () => (
      <>
        <Section title="Details" icon={K.icon}>
          <Fields columns={3} items={[
            ["Name", x.name], ["Telugu name", x.te && <span lang="te">{x.te}</span>],
            kind === "city" && ["Type", x.type && t(x.type)], kind === "city" && ["PIN codes", x.pins.join(", ")], kind === "city" && ["District", x.district],
            kind !== "state" && ["State", x.state], ["Status", <Status value={stateOf(x)} />],
          ].filter(Boolean)} />
          {above && <p className="ef-note" data-tone="warning">{t("This is inactive because a region above it is inactive.")}</p>}
        </Section>
        <MiniStats items={[["Localities", "localities", "Coverage", "locations.total"], ["Active localities", "activeLocalities", "Coverage", "locations.active"], ["Agents", "agents", "Agents", "workforce.agents"], ["Workers", "workers", "Workers", "workforce.workers"], ["Customers", "customers", "Customers", "customers.total"], ["Total bookings", "bookings", "Bookings", "bookings.total"]].map(([label, k, page, of]) => ({ label, value: x[k], to: figureLink(d.user, page, of, { region: kind + ":" + (kind === "city" ? x.id : x.code) }) }))} />
        {kind === "district" && d.user.super && (
          <Section title="Administrators" icon={UserCog}>
            {x.admins.length ? <ul className="ef-list">{x.admins.map((a) => <li key={a.id} className="ef-list-item ef-row-click" {...cardOpen(() => nav(adminBase() + "/Administrators#admin-" + encodeURIComponent(a.id)), a.name)}><b className="ef-cell-main">{a.name}</b><Status value={a.active ? "Active" : "Suspended"} /></li>)}</ul> : <p className="ef-muted">{t("No administrator is assigned to this district. Assign one on the Administrators page.")}</p>}
          </Section>
        )}
      </>
    ) },
    kind !== "city" && { id: "inside", label: kind === "state" ? "Districts" : "Cities, towns and villages", badge: inside.length, render: () => <RegionTable kind={kind === "state" ? "district" : "city"} rows={inside} onOpen={(y) => onOpen(kind === "state" ? "district" : "city", y)} /> },
    kind !== "state" && { id: "places", label: "Localities", badge: places.length, render: () => (
      <DataTable caption="Localities" pageSize={8} rows={places} onRowClick={(a) => setPlace(a._id)} rowLabel={(a) => t("Open") + " " + a._id} empty="No locality has been added here yet." columns={[
        { key: "n", label: "Locality", sort: (a) => a._id, render: (a) => <b>{placeName({ ...a, name: a._id }, i18n.language)}</b> },
        { key: "c", label: "City", render: (a) => a.city }, { key: "p", label: "PIN code", render: (a) => (a.pins || []).join(", ") || "—" }, { key: "s", label: "Status", render: (a) => <Status value={a.active === false ? "Inactive" : "Active"} /> },
      ]} />
    ) },
  ].filter(Boolean);
  const turn = !x.enabled;
  return (
    <>
      <Dialog open onClose={onClose} label={x.name}
        header={<DetailHeader icon={K.icon} eyebrow={K.name} title={placeName(x, i18n.language)} status={<Status value={stateOf(x)} />} meta={[kind === "city" ? x.district + ", " + x.state : kind === "district" ? x.state : ""].filter(Boolean)} />}
        footer={<>
          <div className="ef-foot-sep">
            {may && <button type="button" className={"ef-btn " + (turn ? "ef-btn-secondary" : "ef-btn-danger-outline")} onClick={() => setAsk(true)}>{turn ? <Check size={15} aria-hidden="true" /> : <Ban size={15} aria-hidden="true" />} {t(turn ? "Activate" : "Deactivate")}</button>}
            {may && <button type="button" className="ef-btn ef-btn-secondary" onClick={() => onEdit(kind, x)}><Pencil size={15} aria-hidden="true" /> {t("Edit details")}</button>}
          </div>
          {may && kind !== "district" && x.active && <button type="button" className="ef-btn ef-btn-primary" onClick={() => onAdd(kind, x)}><Plus size={15} aria-hidden="true" /> {t(kind === "state" ? "Add district" : "Add locality")}</button>}
        </>}
      >
        <Tabs tabs={tabs} value={tab} onChange={setTab} label="Region sections" />
      </Dialog>
      <Confirm open={ask} onClose={() => setAsk(false)} tone={turn ? "primary" : "danger"} title={t(turn ? "Activate {{name}}?" : "Deactivate {{name}}?", { name: x.name })} confirmLabel={turn ? "Activate" : "Deactivate"}
        message={turn ? "Its localities become available again, except those that were switched off themselves." : "New registrations, bookings and assignments stop in all of its localities. Bookings already under way, accounts and history are kept."}
        onConfirm={() => call(send, address(kind, x, "status"), { active: turn }).then(regions.again)}
      >
        {!turn && <Fields columns={2} items={[["Active localities", x.activeLocalities], ["Agents", x.agents], ["Workers", x.workers], ["Customers", x.customers]]} />}
      </Confirm>
      {place && <LocationDetails id={place} d={d} send={send} onClose={() => setPlace(null)} />}
    </>
  );
}

function RegionTable({ kind, rows, onOpen, empty }) {
  const { t, i18n } = useTranslation();
  const number = (key, label) => ({ key, label, align: "right", sort: (x) => x[key], render: (x) => x[key] });
  return (
    <DataTable caption={{ state: "States", district: "Districts", city: "Cities, towns and villages" }[kind]} pageSize={12} rows={rows.map((x) => ({ ...x, _id: x.id }))} onRowClick={onOpen} rowLabel={(x) => t("Open") + " " + x.name}
      empty={empty || { state: "No state matches the filters.", district: "No district matches the filters.", city: "No city, town or village has been added yet." }[kind]}
      columns={[
        { key: "n", label: KINDS[kind].name, sort: (x) => x.name, render: (x) => <b>{placeName(x, i18n.language)}</b> },
        kind === "city" && { key: "y", label: "Type", render: (x) => t(x.type || "—") },
        kind === "city" && { key: "d", label: "District", sort: (x) => x.district, render: (x) => x.district },
        kind === "district" && { key: "p", label: "State", sort: (x) => x.state, render: (x) => x.state },
        { key: "s", label: "Status", render: (x) => <Status value={stateOf(x)} /> },
        kind === "district" && rows.some((x) => x.admins?.length) && { key: "a", label: "Administrators", render: (x) => x.admins.map((a) => a.name).join(", ") || "—" },
        kind === "state" && number("districts", "Districts"), kind !== "city" && number("cities", "Cities"),
        number("localities", "Localities"), number("agents", "Agents"), number("workers", "Workers"), number("customers", "Customers"), number("bookings", "Bookings"),
      ].filter(Boolean)}
    />
  );
}

/** The assigned districts at a glance, on the administrator's dashboard. */
export function AssignedDistricts({ d }) {
  const regions = useRegions(d);
  const nav = useNavigate();
  if (!regions.districts.length) return null;
  return (
    <Section title="Assigned districts" icon={MapIcon}>
      <RegionTable kind="district" rows={regions.districts} onOpen={(x) => nav(adminBase() + "/Regions?district=" + encodeURIComponent(x.name))} />
    </Section>
  );
}

export default function Regions({ d, send }) {
  const { t } = useTranslation();
  const boss = Boolean(d.user.super);
  const regions = useRegions(d);
  const [tab, setTab] = useRouteValue("tab", boss ? "states" : "cities");
  const none = { state: "", district: "", status: "", admins: "" };
  const [f, setF] = useRouteFilters(none);
  const [q, setQ] = useState("");
  const [opened, setOpened] = useHashRecord("region");
  const [, kindOf, idOf] = opened?.match(/^(state|district|city)-(.+)$/s) || [];
  const open = kindOf && { kind: kindOf, id: idOf };
  const setOpen = (x) => setOpened(x && x.kind + "-" + x.id);
  const [form, setForm] = useState(null);
  const [place, setPlace] = useState(null);
  const [notice, setNotice] = useState("");
  const here = adminBase() + "/Regions?tab=";
  const fits = (x) => (!f.admins || !x.admins || unattended(x)) && (!f.state || (x.state || x.name) === f.state) && (!f.district || !("districtCode" in x) || x.district === f.district) && (!f.status || stateOf(x) === f.status) && matches(q, x.name, x.te, x.state, x.district, ...(x.pins || []));
  const lists = { state: regions.states, district: regions.districts, city: regions.cities };
  const current = open && lists[open.kind].find((x) => x.id === open.id);
  const show = (kind, x) => setOpen({ kind, id: x.id });
  const add = (kind, x) => (kind === "state" ? setForm({ kind: "district", list: true, parent: x.code }) : setPlace({ city: x.id }));
  const table = (kind) => () => <RegionTable kind={kind} rows={lists[kind].filter(fits)} onOpen={(x) => show(kind, x)} empty={lists[kind].length && kind === "city" ? "No city, town or village matches the filters." : undefined} />;
  const tabs = [
    boss && { id: "states", label: "States", badge: regions.states.length, render: table("state") },
    { id: "districts", label: boss ? "Districts" : "Assigned districts", badge: regions.districts.length, render: table("district") },
    { id: "cities", label: "Cities, towns and villages", badge: regions.cities.length, render: table("city") },
  ].filter(Boolean);
  const added = (names) => (setNotice(names), regions.again());
  const closed = () => (setForm(null), setPlace(null));
  const adding = { onClose: closed, onAdded: (names) => (closed(), names.length > 0 && added(names.join(", ") + " " + t(names.length > 1 ? "are now active." : "is now active."))) };
  return (
    <>
      <PageHeader title={boss ? "States and Districts" : "Cities, Towns and Villages"} description={boss ? "You manage states and districts. The administrators of a district add its cities, towns, villages and localities." : "The places of your assigned districts. Localities are added inside a city, town or village."}
        actions={boss ? <>
          <button type="button" className="ef-btn ef-btn-secondary" onClick={() => setForm({ kind: "state", list: true })}><Plus size={16} aria-hidden="true" /> {t("Add state")}</button>
          <button type="button" className="ef-btn ef-btn-primary" disabled={!regions.states.some((x) => x.active)} onClick={() => setForm({ kind: "district", list: true })}><Plus size={16} aria-hidden="true" /> {t("Add district")}</button>
        </> : <>
          <button type="button" className="ef-btn ef-btn-secondary" disabled={!regions.districts.some((x) => x.active)} onClick={() => setPlace({ city: "" })}><MapPin size={16} aria-hidden="true" /> {t("Add locality")}</button>
          <button type="button" className="ef-btn ef-btn-primary" disabled={!regions.districts.some((x) => x.active)} onClick={() => setForm({ kind: "city", list: true })}><Plus size={16} aria-hidden="true" /> {t("Add city, town or village")}</button>
        </>}
      />
      {notice && <p className="ef-note" data-tone="success" role="status">{notice}</p>}
      {!regions.ready ? (regions.error ? <p className="ef-note" data-tone="danger" role="alert">{t(regions.error)} <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={regions.again}>{t("Try again")}</button></p> : <p className="ef-muted" role="status">{t("Loading…")}</p>) : (
        <>
          <Metrics items={[boss && { label: "States", value: regions.states.length, tone: "lavender", to: here + "states" }, { label: boss ? "Districts" : "Assigned districts", value: regions.districts.length, tone: "steel", to: here + "districts" }, { label: "Cities, towns and villages", value: regions.cities.length, tone: "sage", to: here + "cities" }, { label: "Active localities", value: (d.areas || []).filter((a) => a.active !== false).length, to: adminBase() + "/Coverage?status=Active" }, boss && { label: "Districts without an administrator", value: regions.districts.filter(unattended).length, to: here + "districts&admins=none" }].filter(Boolean)} />
          <Toolbar onReset={() => (setQ(""), setF(none))} resetDisabled={!q && !Object.values(f).some(Boolean)}>
            <SearchBox value={q} onChange={setQ} label="Search regions" placeholder="Search name or PIN code" />
            {regions.states.length > 1 && <Select label="State" all="All states" value={f.state} onChange={(v) => setF({ ...f, state: v, district: "" })} options={uniq(regions.states.map((x) => x.name))} />}
            {tab === "cities" && regions.districts.length > 1 && <Select label="District" all="All districts" value={f.district} onChange={(v) => setF({ ...f, district: v })} options={uniq(regions.districts.filter((x) => !f.state || x.state === f.state).map((x) => x.name))} />}
            <Select label="Status" all="All statuses" value={f.status} onChange={(v) => setF({ ...f, status: v })} options={["Active", "Inactive"]} />
            {boss && tab === "districts" && <Select label="Administrators" all="All districts" value={f.admins} onChange={(v) => setF({ ...f, admins: v })} options={[["none", "Districts without an administrator"]]} />}
          </Toolbar>
          {!regions.districts.length && !boss ? <Empty title="No district is assigned to you yet" /> : <Tabs tabs={tabs} value={tabs.some((x) => x.id === tab) ? tab : tabs[0].id} onChange={setTab} label="Regions" />}
        </>
      )}
      {current && <RegionDetails key={current.id} kind={open.kind} x={current} regions={regions} d={d} send={send} onClose={() => setOpen(null)} onOpen={show} onAdd={add} onEdit={(kind, x) => setForm({ kind, x })} />}
      {form?.list && form.kind === "state" && <AddState send={send} {...adding} />}
      {form?.list && form.kind === "district" && <AddDistricts regions={regions} state={form.parent} send={send} {...adding} />}
      {form?.list && form.kind === "city" && <AddCities regions={regions} send={send} {...adding} onManual={() => setForm({ kind: "city" })} />}
      {form && !form.list && <RegionForm {...form} regions={regions} send={send} onClose={(name) => (setForm(null), name && added(name + " " + t(form.x ? "was saved." : "was added.")))} />}
      {place && !place.manual && <AddPlaces regions={regions} city={place.city} send={send} {...adding} onManual={(city) => setPlace({ city, manual: true })} />}
      {place?.manual && <PlaceForm d={d} city={place.city} send={send} onClose={() => setPlace(null)} onSaved={(name) => added(name + " " + t("is now active."))} />}
    </>
  );
}
