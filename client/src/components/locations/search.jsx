// Location directory search shared by every portal. The directory stays on the server; one page of results is loaded at a time.
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../services/api";

export const UNSUPPORTED = "EasyFIX services are currently unavailable in your selected location.";
export const SORRY = "We're sorry! EasyFIX services are not available in your location yet.";
export const OUTDATED = "The EasyFIX server is running an older version than this page. Restart the server and open the page again.";
/** Why a request failed, in words. An address the server does not have at all answers "Not Found"; that is not an empty list. */
export const problem = (e) => {
  const detail = e.response?.data?.detail;
  if (e.mismatch) return e.mismatch;
  if (e.response?.status === 404 && detail === "Not Found") return OUTDATED;
  return e.response?.status < 500 && typeof detail === "string" ? detail : "This could not be loaded. Try again.";
};
export const placeName = (x, lang) => (lang === "te" && x.te ? x.te : x.name);
export const placeWhere = (x) => [x.municipality && x.municipality !== x.name ? x.municipality : x.mandal, x.district, x.state].filter(Boolean).join(", ");

// Debounced search. A newer question cancels the one still under way.
export function useLocationSearch(params, { page = 50, path = "/locations/search" } = {}) {
  const ready = Boolean(params.pin || params.q || params.district || params.mandal || params.town || params.city);
  const key = JSON.stringify(params);
  const [state, setState] = useState({ rows: [], total: 0 });
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [turn, setTurn] = useState(0);
  const asked = useRef("");
  useEffect(() => {
    setOffset(0);
  }, [key]);
  useEffect(() => {
    if (!ready) return setState({ rows: [], total: 0 }), setBusy(false), setError("");
    const more = asked.current === key && offset > 0;
    if (asked.current !== key && offset > 0) return;
    const stop = new AbortController();
    setBusy(true);
    const timer = setTimeout(async () => {
      try {
        const data = await api.get(path, { params: { ...Object.fromEntries(Object.entries(params).filter(([, v]) => v)), limit: page, offset }, signal: stop.signal });
        asked.current = key;
        setState((old) => (more ? { ...old, rows: [...old.rows, ...data.rows] } : data));
        setError("");
        setBusy(false);
      } catch (e) {
        if (stop.signal.aborted) return;
        setError(problem(e));
        setBusy(false);
      }
    }, more ? 0 : 300);
    return () => (clearTimeout(timer), stop.abort());
  }, [key, offset, turn]);
  return { ...state, busy, error, ready, again: () => setTurn((n) => n + 1), more: state.rows.length < state.total ? () => setOffset(state.rows.length) : null };
}

export function useDivisions(kind, params, ready = true) {
  const [rows, setRows] = useState([]);
  const key = kind + JSON.stringify(params);
  useEffect(() => {
    if (!ready) return setRows([]);
    let live = true;
    api.get("/locations/divisions", { params: { kind, ...params } }).then((data) => live && setRows(data), () => live && setRows([]));
    return () => (live = false);
  }, [key, ready]);
  return rows;
}

// A dropdown that can be typed in. Its value is the code of the chosen entry.
export function Choice({ label, placeholder, options, value, onChange, disabled }) {
  const id = useId();
  const nameOf = (code) => options.find((o) => o.code === code)?.name || "";
  const [text, setText] = useState(nameOf(value));
  useEffect(() => {
    if (value || !options.some((o) => o.name.toLowerCase().startsWith(text.toLowerCase()))) setText(nameOf(value));
  }, [value, options]);
  return (
    <>
      <input
        aria-label={label}
        placeholder={placeholder || label}
        list={id}
        disabled={disabled}
        value={text}
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value);
          const hit = options.find((o) => o.name.toLowerCase() === e.target.value.trim().toLowerCase());
          if ((hit?.code || "") !== value) onChange(hit?.code || "");
        }}
        onBlur={() => setText(nameOf(value))}
      />
      <datalist id={id}>
        {options.map((o) => (
          <option key={o.code} value={o.name} />
        ))}
      </datalist>
    </>
  );
}

// State, then district, then city, town or village. Only regions with an active service location are listed.
export function RegionFilters({ value, onChange }) {
  const { t, i18n } = useTranslation();
  const inOwn = (rows) => rows.map((x) => ({ ...x, name: placeName(x, i18n.language) }));
  const states = inOwn(useDivisions("state", {}));
  const districts = inOwn(useDivisions("district", { state: value.state }, Boolean(value.state)));
  const cities = inOwn(useDivisions("city", { district: value.district }, Boolean(value.district)));
  // A detected region without a service location would filter everything away without being visible.
  const lost = Boolean(value.state && states.length && !states.some((x) => x.code === value.state));
  const gone = Boolean(value.district && districts.length && !districts.some((x) => x.code === value.district));
  useEffect(() => {
    if (lost) onChange({ state: "", district: "", city: "" });
    else if (gone) onChange({ ...value, district: "", city: "" });
  }, [lost, gone]);
  return (
    <>
      <select aria-label={t("State")} value={value.state} onChange={(e) => onChange({ state: e.target.value, district: "", city: "" })}>
        <option value="">{t("Select state")}</option>
        {states.map((s) => (
          <option key={s.code} value={s.code}>
            {s.name}
          </option>
        ))}
      </select>
      <Choice label="District" placeholder={t("District")} options={districts} value={value.district} disabled={!value.state} onChange={(district) => onChange({ ...value, district, city: "" })} />
      <Choice label="City, town or village" placeholder={t("City, town or village")} options={cities} value={value.city} disabled={!value.district} onChange={(city) => onChange({ ...value, city })} />
    </>
  );
}
