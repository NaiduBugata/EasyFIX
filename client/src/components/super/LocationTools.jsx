// One service location besides switching it on: its details, services, administrators and figures.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MapPin, Pencil, UserCog } from "lucide-react";
import MapView from "../MapView";
import { figureLink } from "../admin/FigureList";
import { Dialog, MiniStats, SearchBox, Section, Status, call, matches } from "../admin/ui";
import { useLoaded } from "../admin/ServiceLocations";
import { may } from "../../services/portal";
import { BookingFigures, MoneyFigures } from "./SuperOverview";
import { useStamp } from "./parts";
import { CityPicker, districtOf, useRegions } from "../locations/regions";
import { Choice, useDivisions } from "../locations/search";

/** Creates a locality in a city, town or village, or changes the details of an existing one. */
export function PlaceForm({ x, d, city = "", send, onClose, onSaved }) {
  const { t } = useTranslation();
  const regions = useRegions(d);
  const [where, setWhere] = useState({ state: "", district: "", city: x?.cityId || city });
  const district = x?.districtCode || districtOf(regions, where);
  const mandals = useDivisions("mandal", { district }, Boolean(!x && district));
  const [mandal, setMandal] = useState("");
  const [spot, setSpot] = useState(x?.location?.coordinates || null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const field = (name, label, more = {}) => <label className="ef-label">{t(label)}<input name={name} maxLength={100} defaultValue={x?.[name] || ""} {...more} /></label>;
  const submit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, v.trim()]));
    if (!where.city) return setErr("Choose a city, town or village.");
    const pins = f.pins.split(/[\s,]+/).filter(Boolean);
    if (pins.some((p) => !/^[1-9]\d{5}$/.test(p))) return setErr("Each PIN code has 6 digits.");
    if (f.radiusKm && !spot) return setErr("Mark the centre on the map to use a coverage radius.");
    setBusy(true);
    setErr("");
    const body = { name: f.name, te: f.te, city: where.city, mandal: x ? f.mandal : mandals.find((m) => m.code === mandal)?.name || "", pins, radiusKm: f.radiusKm ? Number(f.radiusKm) : null, ...(spot && { lng: spot[0], lat: spot[1] }) };
    call(send, "platform/locations" + (x ? "/" + x.lid : ""), body).then(() => (onSaved?.(f.name), onClose()), (p) => (setErr(p.message), setBusy(false)));
  };
  return (
    <Dialog open onClose={onClose} size="md" icon={x ? Pencil : MapPin} title={x ? t("Edit {{name}}", { name: x._id }) : "Create a location"} subtitle={x ? "Its agents and history stay the same. A location already in use keeps its name." : "Only for a real place that the list does not have. Its PIN code must belong to the district. It becomes active at once."}
      footer={<><button type="button" className="ef-btn ef-btn-secondary" onClick={onClose}>{t("Cancel")}</button><button type="submit" form="ef-place" className="ef-btn ef-btn-primary" disabled={busy}>{t(busy ? "Saving…" : x ? "Save changes" : "Create location")}</button></>}
    >
      <form id="ef-place" className="ef-form-grid" onSubmit={submit}>
        {err && <p className="ef-note ef-span" data-tone="danger" role="alert">{t(err)}</p>}
        {!regions.ready && <p className="ef-muted ef-span" role="status">{t(regions.error || "Loading…")}</p>}
        <CityPicker regions={regions} value={where} onChange={(v) => (v.district !== district && setMandal(""), setWhere(v))} fixed={x?.districtCode || ""} />
        {field("name", "Locality", { required: true, minLength: 2, defaultValue: x?._id })}
        {field("te", "Telugu name", { lang: "te" })}
        {x ? field("mandal", "Mandal") : <label className="ef-label">{t("Mandal")}<Choice label={t("Mandal")} placeholder={t("Optional")} options={mandals} value={mandal} disabled={!district} onChange={setMandal} /></label>}
        {field("pins", "PIN codes", { required: !x, defaultValue: (x?.pins || []).join(", "), maxLength: 300, placeholder: t("Separate several with commas") })}
        {field("radiusKm", "Coverage radius (km)", { type: "number", min: 0.5, max: 100, step: 0.5, defaultValue: x?.radiusKm || "" })}
        <div className="ef-span"><p className="ef-muted">{t("Select the centre of the location on the map.")}</p><MapView center={spot || undefined} centerLabel={spot ? "Centre" : null} pick={(lng, lat) => setSpot([lng, lat])} height={280} label="Location centre" /></div>
      </form>
    </Dialog>
  );
}

export function LocationServices({ x, on, d, send }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const loc = x.locality;
  const [off, setOff] = useState(() => ({ s: loc.disabledServices || [], c: loc.disabledCategories || [] }));
  const [busy, setBusy] = useState(false);
  const change = may(d.user, "availability");
  const flip = (k, id) => setOff({ ...off, [k]: off[k].includes(id) ? off[k].filter((v) => v !== id) : [...off[k], id] });
  const dirty = off.s.join() !== (loc.disabledServices || []).join() || off.c.join() !== (loc.disabledCategories || []).join();
  const groups = [...new Set(x.services.map((s) => s.category))];
  const save = () => (setBusy(true), call(send, "platform/locations/" + loc.lid + "/services", { disabledServices: off.s, disabledCategories: off.c }).catch(() => {}).finally(() => setBusy(false)));
  return (
    <>
      <div className="ef-btn-row"><SearchBox value={q} onChange={setQ} label="Search services" placeholder="Search service" />{change && <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" disabled={!dirty || busy} onClick={save}>{t(busy ? "Saving…" : "Save availability")}</button>}</div>
      {groups.map((c) => {
        const rows = x.services.filter((s) => s.category === c && matches(q, s.name, s.te, c));
        const closed = off.c.includes(c);
        return rows.length > 0 && (
          <Section key={c} title={c} actions={change && <label className="ef-check"><input type="checkbox" checked={!closed} onChange={() => flip("c", c)} /> {t("Offered here")}</label>}>
            <ul className="ef-list">
              {rows.map((s) => {
                const own = s.reason && s.reason !== "Switched off in this location";
                return (
                  <li key={s.id} className="ef-list-item">
                    <span className="ef-cell-main"><b>{s.name}</b><small className="ef-muted block">{!on ? t("Location inactive") : own ? t(s.reason) : s.workers ? t("{{n}} approved workers", { n: s.workers }) : t("No approved worker yet")}</small></span>
                    {change ? <label className="ef-check"><input type="checkbox" aria-label={t("Offered here") + ": " + s.name} disabled={closed} checked={!closed && !off.s.includes(s.id)} onChange={() => flip("s", s.id)} /></label> : <Status value={s.available ? "Available" : "Not available"} tone={s.available ? "success" : "neutral"} />}
                  </li>
                );
              })}
            </ul>
          </Section>
        );
      })}
    </>
  );
}

export function LocationAdmins({ loc, d }) {
  const { t } = useTranslation();
  const regions = useRegions(d);
  if (!regions.ready) return <p className="ef-muted" role="status">{t(regions.error || "Loading…")}</p>;
  const here = regions.districts.find((x) => x.code === loc.districtCode)?.admins || [];
  return (
    <Section title="Administrators" icon={UserCog}>
      {here.length ? <ul className="ef-list">{here.map((a) => <li key={a.id} className="ef-list-item"><b className="ef-cell-main">{a.name}</b><Status value={a.active ? "Active" : "Suspended"} /></li>)}</ul> : <p className="ef-muted">{t(loc.districtCode ? "No administrator is assigned to this district. Assign one on the Administrators page." : "This location has no district yet, so no administrator can manage it.")}</p>}
    </Section>
  );
}

export function LocationFigures({ loc, d }) {
  const { t } = useTranslation();
  const { data: x, error } = useLoaded("/platform/overview", { location: loc.lid }, useStamp(d));
  if (!x) return error ? <p className="ef-note" data-tone="danger" role="alert">{t(error)}</p> : <p className="ef-muted" role="status">{t("Loading…")}</p>;
  const scope = { user: d.user, params: { location: loc.lid } };
  return (
    <>
      <BookingFigures b={x.bookings} scope={scope} />
      <MoneyFigures m={x.finance} scope={scope} />
      <Section title="Customers"><MiniStats items={[["Registered customers", "total"], ["Active customers", "active"], ["Returning customers", "returning"]].map(([label, k]) => ({ label, value: x.customers[k], to: figureLink(d.user, "Customers", "customers." + k, scope.params) }))} /></Section>
    </>
  );
}
