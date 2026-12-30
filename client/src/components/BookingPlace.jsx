// Where the service is needed: a known address or a new one, and its exact position confirmed on the map.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { House, LocateFixed, MapPin, Plus } from "lucide-react";
import MapView from "./MapView";
import { SORRY } from "./locations/search";
import { api } from "../services/api";

const FIELDS = ["address", "area", "houseNo", "street", "landmark", "pinCode", "lng", "lat"];
const NO_GPS = "GPS unavailable. Search the address or mark the place on the map.";
export const isMarked = (lat, lng) => ![lat, lng].some((x) => x === undefined || x === null || x === "");

/** The registered address first, then the other saved ones. */
function known(user, addresses) {
  const same = (x) => x.area === user.area && x.address === user.address;
  const registered = addresses.find(same) || (user.address && user.area ? { _id: "registered", address: user.address, area: user.area, pinCode: user.pinCode } : null);
  return [...(registered ? [{ ...registered, registered: true }] : []), ...addresses.filter((x) => x._id !== registered?._id)];
}

export default function BookingPlace({ form, user, addresses, start, exact, localities, offered, centre, serviceId, confirmed, setConfirmed, missing }) {
  const { t } = useTranslation();
  const { register: r, setValue, watch } = form;
  const rows = known(user, addresses);
  const [chosen, setChosen] = useState("new");
  const [typed, setTyped] = useState(false);
  const [gps, setGps] = useState("");
  const [refused, setRefused] = useState("");
  const [checking, setChecking] = useState(false);
  const [lat, lng, area, address] = watch(["lat", "lng", "area", "address"]);
  const marked = isMarked(lat, lng);
  const place = offered.find((x) => x._id === area);
  const reset = () => (setConfirmed(false), setRefused(""));
  const mark = (x, y, found) => {
    setValue("lng", x);
    setValue("lat", y);
    // What the Customer wrote is never replaced by what the map says.
    if (found && !typed) setValue("address", found);
    setGps("");
    reset();
  };
  const use = (id, wanted) => {
    const a = rows.find((x) => x._id === id);
    setChosen(id);
    setTyped(Boolean(a));
    for (const k of FIELDS) setValue(k, a?.[k] ?? "");
    if (!a) setValue("area", [wanted, user.area].find((x) => offered.some((o) => o._id === x)) || "");
    reset();
  };
  // The booking starts at a known address in the locality chosen in the marketplace, or else with a new address there.
  useEffect(() => {
    const first = rows.find((x) => (start ? x.area === start : offered.some((o) => o._id === x.area)));
    use(exact ? "new" : first?._id || "new", start);
    if (!exact) return;
    // The position confirmed while choosing the location; the booking still asks for the final confirmation.
    setValue("lng", exact.point[0]);
    setValue("lat", exact.point[1]);
    setValue("address", exact.address || "");
    setTyped(Boolean(exact.address));
  }, [serviceId]);
  function locate() {
    setGps("");
    const failed = () => setGps(NO_GPS);
    if (!navigator.geolocation) return failed();
    navigator.geolocation.getCurrentPosition(({ coords }) => mark(Number(coords.longitude.toFixed(6)), Number(coords.latitude.toFixed(6))), failed, { timeout: 15000 });
  }
  async function confirm(on) {
    reset();
    if (!on) return;
    setChecking(true);
    try {
      await api.post("/locations/check", { area, serviceId, lng: Number(lng), lat: Number(lat), pinCode: watch("pinCode") || "" });
      setConfirmed(true);
    } catch (e) {
      const detail = e.response?.data?.detail;
      setRefused(typeof detail === "string" ? detail : "The location could not be checked. Try again.");
    }
    setChecking(false);
  }
  const option = (id, Icon, title, text) => (
    <label key={id} data-on={chosen === id ? "" : undefined}>
      <input type="radio" name="service-address" checked={chosen === id} onChange={() => use(id)} />
      <Icon size={18} aria-hidden="true" />
      <span><b>{title}</b>{text && <small>{text}</small>}</span>
    </label>
  );
  return (
    <div className="ef-place">
      <fieldset className="ef-place-choice">
        <legend>{t("Where is the service needed?")}</legend>
        {rows.map((a) => option(a._id, a.registered ? House : MapPin, a.registered ? t("Registered address") : a.address, a.registered ? `${a.address}, ${a.area}` : a.area))}
        {option("new", Plus, t("Add a new address"))}
      </fieldset>
      <div className="ef-form-grid">
        <label className="ef-label">
          <span>{t("Locality")} <span className="ef-req">*</span></span>
          <select required aria-label={t("Booking Locality")} value={area || ""} onChange={(e) => (setValue("area", e.target.value), reset())}>
            <option value="">{t("Choose a locality")}</option>
            {area && !place && <option value={area}>{area}</option>}
            {offered.map((x) => <option key={x._id} value={x._id}>{x.name || x._id}</option>)}
          </select>
        </label>
        <label className="ef-label">
          <span>{t("Landmark (optional)")}</span>
          <input maxLength={200} {...r("landmark")} />
        </label>
        <label className="ef-label ef-span">
          <span>{t("Complete address")} <span className="ef-req">*</span></span>
          <input required minLength={4} maxLength={300} placeholder={t("House number, street and landmark")} {...r("address", { onChange: () => setTyped(true) })} />
        </label>
      </div>
      {area && !place && <p className="ef-note" data-tone="danger" role="alert">{t(localities.some((x) => x._id === area) ? "This service is not offered in your selected location." : SORRY)}</p>}
      {["houseNo", "street", "pinCode", "lat", "lng"].map((k) => <input key={k} type="hidden" {...r(k)} />)}
      <div className="ef-place-map">
        <div className="ef-place-head">
          <span>
            <b>{t("Exact service location")} <span className="ef-req">*</span></b>
            <small>{t(marked ? "Drag the pin or click the map to adjust it." : "Search the address, use your current location or click the map.")}</small>
          </span>
          <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={locate}><LocateFixed size={15} aria-hidden="true" /> {t("Use current location")}</button>
        </div>
        {gps && <p className="ef-note" data-tone="warning" role="alert">{t(gps)}</p>}
        <MapView center={marked ? [lng, lat] : place?.location?.coordinates || centre} centerLabel={marked ? "Service" : null} height={380} pick={mark} label="Service booking location picker" />
        {marked && (
          <label className="ef-check">
            <input type="checkbox" checked={confirmed} disabled={checking || !place} onChange={(e) => confirm(e.target.checked)} aria-label={t("Confirm service location")} />
            <span>{t("I confirm the pin marks the exact service location")}</span>
          </label>
        )}
        {refused && <p className="ef-note" data-tone="danger" role="alert">{t(refused)}</p>}
        {missing && !confirmed && !refused && <p className="ef-note" data-tone="danger" role="alert">{t(marked ? "Confirm that the pin marks the service location." : "Mark the exact service location on the map.")}</p>}
      </div>
      {address && (
        <label className="ef-check">
          <input type="checkbox" {...r("saveAddress")} />
          <span>{t("Save this address and position for future bookings")}</span>
        </label>
      )}
    </div>
  );
}
