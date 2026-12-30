// The hierarchy an administrator may see: states, districts and cities with their figures, and the lists to choose from it.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLoaded } from "../admin/ServiceLocations";
import { readRegions, useStamp } from "../super/parts";
import { Combo } from "./Combo";
import { placeName } from "./search";

const NONE = { states: [], districts: [], cities: [] };

export function useRegions(d) {
  const [turn, setTurn] = useState(0);
  const { data, error } = useLoaded("/platform/regions", undefined, useStamp(d) + turn, readRegions);
  return { ...(data || NONE), ready: Boolean(data), error, again: () => setTurn((n) => n + 1) };
}

/** State and district. A single choice is made by itself, and inactive regions are not offered. */
export function DistrictPicker({ regions, value, onChange, fixed = "" }) {
  const { t, i18n } = useTranslation();
  const districts = regions.districts.filter((x) => x.active || x.code === value.district || x.code === fixed);
  const states = regions.states.filter((s) => districts.some((x) => x.stateCode === s.code));
  const only = districts.find((x) => x.code === (value.district || fixed)) || (districts.length === 1 ? districts[0] : null);
  const state = only?.stateCode || value.state || (states.length === 1 ? states[0].code : "");
  const list = (rows) => rows.map((x) => <option key={x.code} value={x.code}>{placeName(x, i18n.language)}</option>);
  return (
    <>
      <label className="ef-label">{t("State")}
        <select required value={state} disabled={Boolean(fixed) || states.length < 2} onChange={(e) => onChange({ state: e.target.value, district: "", city: "" })}><option value="">{t("Select state")}</option>{list(states)}</select>
      </label>
      <label className="ef-label">{t("District")}
        <select required value={only?.code || ""} disabled={Boolean(fixed) || !state || districts.length < 2} onChange={(e) => onChange({ state, district: e.target.value, city: "" })}><option value="">{t("Select district")}</option>{list(districts.filter((x) => x.stateCode === state))}</select>
      </label>
    </>
  );
}

/** State, district and one of the cities, towns and villages that were added. */
export function CityPicker({ regions, value, onChange, fixed = "" }) {
  const { t } = useTranslation();
  const own = regions.cities.find((x) => x.id === value.city);
  const code = value.district || own?.districtCode || fixed || districtOf(regions, value);
  const cities = regions.cities.filter((x) => x.districtCode === code && (x.active || x.id === value.city)).map((x) => ({ ...x, key: x.id }));
  return (
    <>
      <DistrictPicker regions={regions} value={{ ...value, district: value.district || own?.districtCode || "" }} fixed={fixed} onChange={onChange} />
      <Combo label="City, town or village" placeholder="Select city, town or village" rows={cities} value={own ? [{ ...own, key: own.id }] : []} disabled={!code} empty={cities.length ? undefined : "This district has no active city, town or village yet. Add one first."}
        onChange={([x]) => onChange({ state: x.stateCode, district: code, city: x.id })} />
    </>
  );
}
export const districtOf = (regions, value) => value.district || regions.cities.find((x) => x.id === value.city)?.districtCode || (regions.districts.filter((x) => x.active).length === 1 ? regions.districts.find((x) => x.active).code : "");

/** The state and districts of an administrator, only added and active ones. Another state clears the districts of the earlier one. */
export function DistrictChooser({ regions, state, value, onState, onChange }) {
  const { t, i18n } = useTranslation();
  const states = regions.states.filter((x) => x.active || x.code === state).map((x) => ({ ...x, key: x.code }));
  const chosen = regions.districts.filter((x) => value.includes(x.code));
  const rows = regions.districts.filter((x) => x.stateCode === state && (x.active || value.includes(x.code))).map((x) => ({
    ...x, key: x.code, status: x.active ? "" : "inactive", note: x.admins.length ? t("Managed by {{names}}", { names: x.admins.map((a) => a.name).join(", ") }) : "",
  }));
  const wait = { busy: !regions.ready, error: regions.error, again: regions.again };
  const pickState = ([x]) => x.code !== state && (onState(x.code), onChange(chosen.filter((y) => y.stateCode === x.code).map((y) => y.code)));
  return (
    <>
      <Combo label="State" placeholder="Search state" rows={states} value={states.filter((x) => x.code === state)} onChange={pickState} {...wait} empty="Add and activate a state first." />
      {state ? (
        <Combo key={state} multiple label="Assigned districts" placeholder="Search districts" rows={rows} value={chosen.map((x) => ({ ...x, key: x.code }))} onChange={(list) => onChange(list.map((x) => x.code))} {...wait} empty={rows.length ? undefined : "Add and activate a district of this state first."} />
      ) : <p className="ef-muted ef-span">{t("Choose a state to see its districts.")}</p>}
      <p className="ef-muted ef-span" role="status">{chosen.length ? t("Selected:") + " " + chosen.map((x) => placeName(x, i18n.language)).join(", ") : t("Select a state and at least one district for this administrator.")}</p>
    </>
  );
}
