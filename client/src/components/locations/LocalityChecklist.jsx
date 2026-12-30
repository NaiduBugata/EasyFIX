// Choosing several of the active service locations, found by name, PIN code, state or district.
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SearchBox, Select, matches, uniq } from "../admin/ui";
import { placeWhere } from "./search";

const SHOWN = 60;

export default function LocalityChecklist({ items, value, onChange, label = "Localities", exclude = [] }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [state, setState] = useState("");
  const [district, setDistrict] = useState("");
  const active = useMemo(() => (items || []).filter((x) => x.active !== false && !exclude.includes(x._id)), [items, exclude.join("|")]);
  const inState = active.filter((x) => !state || x.state === state);
  const rows = inState.filter((x) => (!district || x.district === district) && matches(q, x._id, x.te, x.city, x.mandal, x.municipality, x.district, ...(x.pins || [])));
  const toggle = (id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <fieldset className="ef-loc-check ef-span" aria-label={label}>
      <div className="ef-loc-tools">
        <SearchBox value={q} onChange={setQ} label={t("Search by name or PIN code")} />
        {uniq(active.map((x) => x.state)).length > 1 && <Select label="State" all={t("All states")} value={state} onChange={(v) => (setState(v), setDistrict(""))} options={uniq(active.map((x) => x.state))} />}
        {uniq(inState.map((x) => x.district)).length > 1 && <Select label="District" all={t("All districts")} value={district} onChange={setDistrict} options={uniq(inState.map((x) => x.district))} />}
      </div>
      <div className="ef-loc-results">
        {!rows.length && <p>{t(active.length ? "No matching locality was found." : "No active service location is available.")}</p>}
        <ul>
          {rows.slice(0, SHOWN).map((x) => (
            <li key={x._id}>
              <label>
                <input type="checkbox" checked={value.includes(x._id)} onChange={() => toggle(x._id)} />
                <span>
                  <b>{x._id}</b>
                  <small>{[x.district ? placeWhere({ ...x, name: x._id }) : x.city, (x.pins || []).join(", ")].filter(Boolean).join(", ")}</small>
                </span>
              </label>
            </li>
          ))}
        </ul>
        {rows.length > SHOWN && <p>{t("Showing the first {{n}}. Search to narrow the list.", { n: SHOWN })}</p>}
      </div>
      <small className="ef-muted">{t("{{n}} selected", { n: value.length })}{value.length ? ": " + value.join(", ") : ""}</small>
    </fieldset>
  );
}
