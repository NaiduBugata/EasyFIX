// Adding regions from the master data: states and districts for the Super Admin, cities and localities for the Admins of a district.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Plus } from "lucide-react";
import { Dialog, call } from "../admin/ui";
import { useLoaded } from "../admin/ServiceLocations";
import { Combo } from "./Combo";
import { DistrictPicker, districtOf } from "./regions";
import { placeName, useLocationSearch } from "./search";

function Window({ title, subtitle, icon = Plus, err, save, busy, ready, action, onManual, onClose, children }) {
  const { t } = useTranslation();
  return (
    <Dialog open onClose={onClose} size="md" icon={icon} title={title} subtitle={subtitle}
      footer={<>
        {onManual && <div className="ef-foot-sep"><button type="button" className="ef-btn ef-btn-ghost" onClick={onManual}>{t("Not in the list? Add it by hand")}</button></div>}
        <button type="button" className="ef-btn ef-btn-secondary" onClick={onClose}>{t("Cancel")}</button>
        <button type="button" className="ef-btn ef-btn-primary" disabled={busy || !ready} onClick={save}><Check size={16} aria-hidden="true" /> {busy ? t("Saving…") : action}</button>
      </>}
    >
      <div className="ef-form-grid">
        {err && <p className="ef-note ef-span" data-tone="danger" role="alert">{t(err)}</p>}
        {children}
      </div>
    </Dialog>
  );
}

/** Runs one change; the window closes only when it succeeded. */
function useSave(run, onAdded) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      onAdded(await run());
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  };
  return { busy, err, save };
}

const master = (rows) => (rows || []).map((x) => ({ ...x, key: x.code, status: !x.added ? "" : x.active ? "active" : "inactive", locked: x.added }));

export function AddState({ send, onClose, onAdded }) {
  const { t } = useTranslation();
  const { data, error, again, busy: loading } = useLoaded("/platform/region-options", { kind: "state" });
  const [value, setValue] = useState([]);
  const act = useSave(() => call(send, "platform/states", { code: value[0].code }).then((r) => r.added), onAdded);
  return (
    <Window title="Add state" subtitle="States come from the government directory." {...act} ready={value.length} action={t("Add state")} onClose={onClose}>
      <Combo focus label="State" placeholder="Search state" rows={master(data)} value={value} onChange={setValue} busy={loading} error={error} again={again} empty="No matching state was found." />
    </Window>
  );
}

function DistrictOptions({ state, value, onChange }) {
  const { data, error, again, busy } = useLoaded("/platform/region-options", { kind: "district", state });
  return <Combo multiple label="Districts" placeholder="Search districts" rows={master(data)} value={value} onChange={onChange} busy={busy} error={error} again={again} total={data?.length} empty="No matching district was found." />;
}

export function AddDistricts({ regions, state = "", send, onClose, onAdded }) {
  const { t, i18n } = useTranslation();
  const states = regions.states.filter((x) => x.active).map((x) => ({ ...x, key: x.code }));
  const [chosen, setChosen] = useState(() => states.filter((x) => (state ? x.code === state : states.length === 1)));
  const [value, setValue] = useState([]);
  const code = chosen[0]?.code;
  const act = useSave(() => call(send, "platform/districts", { state: code, codes: value.map((x) => x.code) }).then((r) => r.added), onAdded);
  return (
    <Window title="Add districts" subtitle="Added districts can be assigned to administrators at once." {...act} ready={value.length} action={t("Add districts") + (value.length ? " (" + value.length + ")" : "")} onClose={onClose}>
      <Combo focus={!code} label="State" placeholder="Search state" rows={states} value={chosen} onChange={(v) => (setChosen(v), setValue([]))} empty="Add and activate a state first." />
      {code ? <DistrictOptions key={code} state={code} value={value} onChange={setValue} /> : <p className="ef-muted ef-span">{t("Choose a state to see its districts.")}</p>}
      {value.length > 0 && <p className="ef-muted ef-span" role="status">{t("Selected:")} {value.map((x) => placeName(x, i18n.language)).join(", ")}</p>}
    </Window>
  );
}

/** One page of the server's list for a district, or for one city, town or village of it. */
function usePlaces(params, ready, pinned) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const found = useLocationSearch(ready ? { ...params, q: q.trim() } : {}, { page: 50, path: "/service-locations/options" });
  const pins = (x) => (x.pins?.length ? (x.pins.length > 4 ? x.pins.slice(0, 4).join(", ") + ", …" : x.pins.join(", ")) : t("PIN code not known"));
  const rows = found.rows.map((x) => ({
    ...x,
    locked: params.kind === "city" ? (pinned ? x.status === "inactive" : x.status !== "none") : x.status === "active" || x.needsCity || !x.place,
    note: [t(x.type), x.mandal && x.mandal !== x.name && x.mandal, pins(x), x.near && t("Same PIN code"), x.needsCity && t("Choose its city, town or village first"), x.uninhabited && t("No residents listed")].filter(Boolean).join(", "),
  }));
  return { rows, query: q, onQuery: setQ, busy: found.busy, error: found.error, again: found.again, total: found.total, more: found.more };
}

const SEARCH = "Name or PIN code, in English or Telugu";

export function AddCities({ regions, send, onClose, onAdded, onManual }) {
  const { t } = useTranslation();
  const [where, setWhere] = useState({ state: "", district: "" });
  const district = districtOf(regions, where);
  const [value, setValue] = useState([]);
  const list = usePlaces({ kind: "city", district }, Boolean(district));
  const act = useSave(() => call(send, "platform/cities/add", { district, places: value.map((x) => x.place) }).then((r) => r.added), onAdded);
  return (
    <Window title="Add cities, towns and villages" subtitle="Only the places you select are added." {...act} ready={value.length > 0 && value.length <= 100} action={t("Add selected") + (value.length ? " (" + value.length + ")" : "")} onManual={onManual} onClose={onClose}>
      <DistrictPicker regions={regions} value={where} onChange={(v) => (setWhere(v), setValue([]))} />
      <Combo multiple label="Cities, towns and villages" placeholder={SEARCH} {...list} value={value} onChange={setValue} disabled={!district} />
      {value.length > 100 && <p className="ef-note ef-span" data-tone="warning">{t("Select at most 100 at a time.")}</p>}
      <Chosen rows={value} />
    </Window>
  );
}

function Chosen({ rows }) {
  const { t, i18n } = useTranslation();
  if (!rows.length) return null;
  return <p className="ef-muted ef-span" role="status">{t("Selected:")} {rows.map((x) => placeName(x, i18n.language) + (x.pins?.length ? " (" + x.pins.slice(0, 3).join(", ") + (x.pins.length > 3 ? ", …" : "") + ")" : "")).join(", ")}</p>;
}

/** Localities of one city, town or village. A city that is new is added together with them. */
export function AddPlaces({ regions, city = "", send, onClose, onAdded, onManual }) {
  const { t } = useTranslation();
  const preset = regions.cities.find((x) => x.id === city);
  const [where, setWhere] = useState({ state: "", district: preset?.districtCode || "" });
  const district = districtOf(regions, where);
  const [town, setTown] = useState(preset ? [{ ...preset, key: "own:" + preset.id, city: preset.id, place: "" }] : []);
  const [value, setValue] = useState([]);
  const own = town[0];
  const cities = usePlaces({ kind: "city", district }, Boolean(district), true);
  const places = usePlaces({ kind: "locality", district, city: own?.city || "", town: own && !own.city ? own.place : "" }, Boolean(district));
  const act = useSave(async () => {
    const ids = value.map((x) => x.place);
    if (!ids.length) return (await call(send, "platform/cities/add", { district, places: [own.place] })).added;
    const names = [];
    for (let i = 0; i < ids.length; i += 100) {
      const r = await call(send, "service-locations/activate", { places: ids.slice(i, i + 100), city: own?.city || "", town: own && !own.city ? own.place : "" });
      names.push(...r.activated, ...r.reactivated);
    }
    return names;
  }, onAdded);
  return (
    <Window title="Add locality" subtitle="Only selected localities become available." {...act} ready={value.length || (own && !own.city)} action={value.length ? t("Add and activate") + " (" + value.length + ")" : t(own && !own.city ? "Add city, town or village" : "Add and activate")} onManual={onManual && (() => onManual(own?.city || ""))} onClose={onClose}>
      <DistrictPicker regions={regions} value={where} onChange={(v) => (setWhere(v), setTown([]), setValue([]))} />
      <Combo label="City, town or village" placeholder={SEARCH} {...cities} value={town} onChange={(v) => (setTown(v), setValue([]))} disabled={!district} />
      {own && (
        <p className="ef-muted ef-span">
          {[t(own.type), own.mandal, own.pins?.length ? t("PIN codes") + " " + own.pins.join(", ") : ""].filter(Boolean).join(", ")}{" "}
          <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" onClick={() => (setTown([]), setValue([]))}>{t("Show the whole district")}</button>
        </p>
      )}
      <Combo key={own?.key || district} multiple label={own ? "Localities of the chosen place" : "Localities of the district"} placeholder={SEARCH} {...places} value={value} onChange={setValue} disabled={!district} />
      <p className="ef-muted ef-span">{t("Small colonies may be missing from the source data.")}</p>
      <Chosen rows={value} />
    </Window>
  );
}
