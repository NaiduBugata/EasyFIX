// Prices and commission. A rule for one place and one service wins over wider ones; every change is kept with its starting time.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { History, Percent, Plus, ReceiptText } from "lucide-react";
import { useLoaded } from "../admin/ServiceLocations";
import { DataTable, Dialog, Metrics, PageHeader, SearchBox, Section, Select, Status, Tabs, Toolbar, call, inr, matches, when } from "../admin/ui";
import { useRouteFilters } from "../admin/route";

const KINDS = [["commission", "Platform commission", "%"], ["inspection", "Inspection fee", "₹"], ["fixed", "Fixed service price", "₹"], ["cancellation", "Cancellation charge", "₹"], ["discount", "Discount on the inspection fee", "%"]];
const kindOf = Object.fromEntries(KINDS.map((k) => [k[0], k]));
const money = (v) => inr(v).replace(/\.00$/, "");
const amount = (kind, v) => (v == null ? "Ended" : kindOf[kind][2] === "%" ? v + "%" : money(v));

function RuleForm({ data, first, send, onClose }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ kind: data.super ? "commission" : "inspection", scope: "all", location: "", category: "", service: "", value: "", start: "", end: false, ...first });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const percent = kindOf[f.kind][2] === "%";
  const special = f.location || f.scope !== "all";
  const submit = (e) => {
    e.preventDefault();
    setBusy(true);
    call(send, "platform/pricing", {
      kind: f.kind, location: f.location, category: f.scope === "category" ? f.category : "", service: f.scope === "service" ? f.service : "",
      value: f.end && special ? null : Number(f.value), start: f.start ? Math.floor(Date.parse(f.start + "+05:30") / 1000) : 0,
    }).then(() => onClose(true), (x) => (setErr(x.message), setBusy(false)));
  };
  const categories = [...new Set(data.services.map((x) => x.category))];
  return (
    <Dialog open onClose={() => onClose()} size="md" icon={Percent} title="Change a price or rate" subtitle="New bookings use it from the chosen time. Bookings already made keep their own price and commission."
      footer={<><button type="button" className="ef-btn ef-btn-secondary" onClick={() => onClose()}>{t("Cancel")}</button><button type="submit" form="ef-rule" className="ef-btn ef-btn-primary" disabled={busy}>{t(busy ? "Saving…" : "Save change")}</button></>}
    >
      <form id="ef-rule" className="ef-form-grid" onSubmit={submit}>
        {err && <p className="ef-note ef-span" data-tone="danger" role="alert">{t(err)}</p>}
        <label className="ef-label">{t("What changes")}<select value={f.kind} onChange={set("kind")}>{KINDS.filter(([k]) => data.super || k !== "commission").map(([k, name]) => <option key={k} value={k}>{t(name)}</option>)}</select></label>
        <label className="ef-label">{t("Location")}<select value={f.location} required={!data.super} onChange={set("location")}>{data.super ? <option value="">{t("All locations")}</option> : <option value="">{t("Choose a location")}</option>}{data.places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="ef-label">{t("Applies to")}<select value={f.scope} onChange={set("scope")}><option value="all">{t("All services")}</option><option value="category">{t("One category")}</option><option value="service">{t("One service")}</option></select></label>
        {f.scope === "category" && <label className="ef-label">{t("Category")}<select required value={f.category} onChange={set("category")}><option value="">{t("Choose a category")}</option>{categories.map((c) => <option key={c}>{c}</option>)}</select></label>}
        {f.scope === "service" && <label className="ef-label">{t("Service")}<select required value={f.service} onChange={set("service")}><option value="">{t("Choose a service")}</option>{data.services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
        {!(f.end && special) && <label className="ef-label">{t(percent ? "Percentage" : "Amount in rupees")}<input data-autofocus type="number" required min={0} max={percent ? 100 : 100000} step={percent ? 0.01 : 1} value={f.value} onChange={set("value")} /></label>}
        <label className="ef-label">{t("Starts")}<input type="datetime-local" value={f.start} onChange={set("start")} /><span className="ef-muted">{t("Leave empty to start now. Times are India time.")}</span></label>
        {special && <label className="ef-check ef-span"><input type="checkbox" checked={f.end} onChange={set("end")} /> {t("End this special rule, so that the wider rule applies again")}</label>}
      </form>
    </Dialog>
  );
}

export default function Pricing({ d, send }) {
  const { t } = useTranslation();
  const [f, setF] = useRouteFilters({ location: "", category: "", tab: "prices", special: "" });
  const [q, setQ] = useState("");
  const [turn, setTurn] = useState(0);
  const [edit, setEdit] = useState(null);
  const only = !d.user.super && d.myLocations?.length === 1 ? d.myLocations[0].id : "";
  const place = f.location || only;
  const { data, error } = useLoaded("/platform/pricing", place ? { location: place } : {}, turn);
  if (!data) return <><PageHeader title="Pricing and commission" />{error ? <p className="ef-note" data-tone="danger" role="alert">{t(error)}</p> : <p className="ef-muted" role="status">{t("Loading…")}</p>}</>;
  const names = { service: Object.fromEntries(data.services.map((s) => [s.id, s.name])), place: Object.fromEntries(data.places.map((p) => [p.id, p.name])) };
  const special = new Set(data.history.filter((r) => r.locationId || r.category || r.service).map((r) => r._id));
  const ruled = (x) => Object.values(x.rules).some((id) => special.has(id));
  const rows = data.services.filter((x) => (!f.special || ruled(x)) && (!f.category || x.category === f.category) && matches(q, x.name, x.te, x.category)).map((x) => ({ ...x, _id: x.id }));
  const scope = (r) => [r.service ? names.service[r.service] || t("Removed service") : r.category || t("All services"), r.locationId ? names.place[r.locationId] : t("All locations")].join(", ");
  const now = Date.now() / 1000;
  const tabs = [
    { id: "prices", label: "Prices now", icon: ReceiptText, render: () => (
      <>
        <Toolbar onReset={() => (setQ(""), setF({ ...f, location: "", category: "", special: "" }))} resetDisabled={!q && !f.location && !f.category && !f.special}>
          <SearchBox value={q} onChange={setQ} label="Search prices" placeholder="Search service" />
          {!only && <Select label="Location" all="Standard prices" value={f.location} onChange={(location) => setF({ ...f, location })} options={data.places.map((p) => [p.id, p.name])} />}
          <Select label="Category" all="All categories" value={f.category} onChange={(category) => setF({ ...f, category })} options={[...new Set(data.services.map((x) => x.category))]} />
        </Toolbar>
        <DataTable caption="Service prices" pageSize={15} rows={rows} onRowClick={data.canEdit ? (x) => setEdit({ scope: "service", service: x.id, location: place, kind: "inspection" }) : undefined} rowLabel={(x) => t("Change the price of") + " " + x.name} columns={[
          { key: "n", label: "Service", sort: (x) => x.name, render: (x) => <b>{x.name}</b> },
          { key: "c", label: "Category", sort: (x) => x.category, render: (x) => x.category },
          { key: "i", label: "Inspection fee", align: "right", sort: (x) => x.price.inspection, render: (x) => (x.price.discount ? <><s className="ef-muted">{money(x.price.listed)}</s> {money(x.price.inspection)}</> : money(x.price.inspection)) },
          { key: "b", label: "Service price", align: "right", render: (x) => (x.price.type === "fixed" ? money(x.price.base) + " " + t("fixed") : x.price.type === "starting" ? t("from") + " " + money(x.price.base) : t("By quotation")) },
          { key: "x", label: "Cancellation", align: "right", render: (x) => (x.price.cancellation ? money(x.price.cancellation) : t("None")) },
          { key: "m", label: "Commission", align: "right", sort: (x) => x.commission, render: (x) => <b>{x.commission}%</b> },
        ]} />
      </>
    ) },
    { id: "history", label: "Changes", icon: History, badge: data.history.length, render: () => (
      <DataTable caption="Price and commission changes" pageSize={15} rows={data.history} empty="No price or rate has been changed yet." columns={[
        { key: "k", label: "Change", render: (r) => <b>{t(kindOf[r.kind][1])}</b> }, { key: "s", label: "Applies to", render: scope },
        { key: "v", label: "Value", align: "right", render: (r) => t(amount(r.kind, r.value)) }, { key: "f", label: "Starts", sort: (r) => r.from, render: (r) => when(r.from) },
        { key: "u", label: "State", render: (r) => <Status value={r.from > now ? "Scheduled" : "Recorded"} tone={r.from > now ? "info" : "neutral"} /> }, { key: "b", label: "Changed by", render: (r) => r.byName || "EasyFIX" },
      ]} />
    ) },
  ];
  return (
    <>
      <PageHeader title="Pricing and commission" description={data.canEdit ? "Prices for new bookings. Bookings already made keep the price and commission they were made with." : "Prices and commission in your locations. The Super Admin sets them."}
        actions={data.canEdit && <button type="button" className="ef-btn ef-btn-primary" onClick={() => setEdit({ location: place })}><Plus size={16} aria-hidden="true" /> {t("Change a price or rate")}</button>} />
      <Metrics items={[{ label: "Standard commission", value: data.commission + "%", tone: "lavender", onClick: () => setF({ ...f, tab: "history" }) }, { label: "Services", value: data.services.length, tone: "steel", onClick: () => (setQ(""), setF({ ...f, category: "", special: "", tab: "prices" })) }, { label: "Services with a special rule", value: data.services.filter(ruled).length, tone: "sage", on: Boolean(f.special), onClick: () => (setQ(""), setF({ ...f, category: "", special: "1", tab: "prices" })) }]} />
      <Section title="Which rule applies"><p className="ef-muted">{t("The most exact rule wins: a service in a location, a category in a location, a location, then a service, a category and the standard for all locations.")}</p></Section>
      <Tabs tabs={tabs} value={f.tab} onChange={(tab) => setF({ ...f, tab })} label="Pricing sections" />
      {edit && <RuleForm data={data} first={edit} send={send} onClose={(saved) => (saved && setTurn((n) => n + 1), setEdit(null))} />}
    </>
  );
}
