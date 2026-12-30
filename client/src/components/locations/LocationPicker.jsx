// Choosing a locality while registering: by PIN code, by state, district and city, or by name in English or Telugu.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { MapPin } from "lucide-react";
import { Status } from "../admin/ui";
import { RegionFilters, SORRY, UNSUPPORTED, placeName, placeWhere, useLocationSearch } from "./search";

export default function LocationPicker({ value, onChange, pinHint = "", start, any, allowed, compact, columns = compact }) {
  const { t, i18n } = useTranslation();
  const [pin, setPin] = useState(start?.pin || "");
  const [region, setRegion] = useState({ state: start?.state || "", district: start?.district || "", city: "" });
  const [q, setQ] = useState("");
  const [refused, setRefused] = useState(null);
  useEffect(() => {
    if (pinHint && !value) setPin(pinHint);
  }, [pinHint]);
  const found = useLocationSearch({ pin: pin.length === 6 ? pin : "", q: q.trim().length > 1 ? q.trim() : "", ...region, status: "active" }, { page: 30 });
  const usable = (x) => x.status === "active" && (!allowed || allowed.includes(x.area));
  const clear = () => (setRefused(null), onChange(null));

  if (value && compact)
    return (
      <div className="ef-loc-chosen" role="status">
        <div>
          <b><MapPin size={15} aria-hidden="true" className="inline" /> {placeName(value, i18n.language)}</b>
          <button type="button" className="ef-link" onClick={clear}>{t("Change locality")}</button>
        </div>
        <dl>
          {[["State", value.state], ["District", value.district], ["Mandal or municipality", value.municipality || value.mandal], ["PIN code", value.pinCode || (value.pins || []).join(", ")]].map(([k, v]) => v && (
            <div key={k}><dt>{t(k)}</dt><dd>{v}</dd></div>
          ))}
        </dl>
      </div>
    );
  if (value)
    return (
      <div className="ef-note" data-tone="info" role="status">
        <b>
          <MapPin size={14} aria-hidden="true" className="inline" /> {placeName(value, i18n.language)}
        </b>
        <div>{placeWhere(value)}</div>
        {value.pins?.length > 0 && <div>{t("PIN code") + " " + value.pins.join(", ")}</div>}
        <button type="button" className="text-primary" onClick={clear}>
          {t("Change locality")}
        </button>
      </div>
    );
  return (
    <div className={columns ? "ef-loc-compact" : "space-y-2"}>
      <input aria-label={t("PIN code")} inputMode="numeric" maxLength={6} placeholder={t("PIN code")} value={pin} onChange={(e) => (setRefused(null), setPin(e.target.value.replace(/\D/g, "")))} />
      <RegionFilters value={region} onChange={(r) => (setRefused(null), setRegion(r))} />
      <input type="search" aria-label={t("Search locality")} placeholder={t("Search locality, village or town")} value={q} onChange={(e) => (setRefused(null), setQ(e.target.value))} />
      {refused && (
        <div className="ef-note" data-tone="danger" role="alert">
          <b>{placeName(refused, i18n.language)}</b>
          <div>{t(UNSUPPORTED)}</div>
          <button type="button" className="text-primary" onClick={() => (setRefused(null), setQ(""), setPin(""), setRegion({ state: "", district: "", city: "" }))}>
            {t("Search for another locality")}
          </button>
        </div>
      )}
      {found.error && <small role="alert">{t(found.error)}</small>}
      {found.ready && !refused && !found.error && (
        <div className="ef-loc-results" aria-busy={found.busy}>
          {!found.busy && !found.rows.length && <p>{t(pin.length === 6 ? SORRY : "No matching locality was found.")}</p>}
          <ul aria-label={t("Matching localities")}>
            {found.rows.map((x) => (
              <li key={x.id || x.area}>
                <button type="button" onClick={() => (usable(x) || any ? (setRefused(null), onChange((x.pins || []).includes(pin) ? { ...x, pinCode: pin } : x)) : setRefused(x))}>
                  <span>
                    <b>{placeName(x, i18n.language)}</b>
                    <small>{[placeWhere(x), (x.pins || []).join(", ")].filter(Boolean).join(", ")}</small>
                  </span>
                  <Status value={usable(x) ? "Available" : "Not available"} label={t(usable(x) ? "Available" : "Not available")} tone={usable(x) ? "success" : "neutral"} />
                </button>
              </li>
            ))}
          </ul>
          {found.more && (
            <button type="button" className="text-primary" disabled={found.busy} onClick={found.more}>
              {t("Show more")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
