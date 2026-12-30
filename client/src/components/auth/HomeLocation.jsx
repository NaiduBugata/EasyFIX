// Home location while registering: an active locality from the location directory, the address, then an exact pin.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { LocateFixed } from "lucide-react";
import MapView from "../MapView";
import LocationPicker from "../locations/LocationPicker";
import { Fields } from "../admin/ui";
import { api } from "../../services/api";

const NO_GPS = "GPS unavailable. Mark your location on the map or enter the address manually.";
export const isPinned = (lat, lng) => lat !== undefined && lat !== "" && lng !== undefined && lng !== "";

export default function HomeLocation({ watch, setValue, r, place, setPlace, worker, allowed, confirmed, setConfirmed, children }) {
  const { t } = useTranslation();
  const [edited, setEdited] = useState(false);
  const [gpsError, setGpsError] = useState("");
  const [here, setHere] = useState(null);
  // Fill in the address from the selection until the person types their own.
  useEffect(() => {
    if (edited) return;
    setValue("address", !place ? "" : [place.name, place.municipality && place.municipality !== place.name ? place.municipality : place.mandal, place.district, place.state, place.pins?.length === 1 && place.pins[0]].filter(Boolean).join(", "));
  }, [place, edited]);
  const lat = watch("lat"), lng = watch("lng");
  const pinned = isPinned(lat, lng);
  const setPin = (x, y, address) => {
    setValue("lng", x);
    setValue("lat", y);
    setConfirmed(false);
    if (address && !edited) setValue("address", address);
  };
  const addressLabel = worker ? "Residential address" : "Complete address";
  return (
    <fieldset className="ef-auth-location" aria-label={t("Home location")}>
      <div className="ef-auth-stack">
        <LocationPicker columns value={place} pinHint={here?.pin} allowed={allowed} onChange={(x) => (setPlace(x), setValue("area", x?.area || ""))} />
        {place && (
          <Fields
            columns={2}
            items={[
              [t("State"), place.state],
              [t("District"), place.district],
              [t("Mandal or municipality"), place.municipality || place.mandal],
              [t("PIN code"), (place.pins || []).join(", ")],
            ].filter((x) => x[1])}
          />
        )}
        <label className="ef-label">
          <span>{t(addressLabel)} <span className="ef-req">*</span></span>
          <input required aria-label={addressLabel} placeholder={t("House number, street and landmark")} maxLength={300} {...r("address", { onChange: () => setEdited(true) })} />
        </label>
        {children}
      </div>
      <div className="ef-auth-stack">
        <div className="ef-btn-row">
          <button
            type="button"
            className="ef-btn ef-btn-secondary ef-btn-sm"
            onClick={() => {
              setGpsError("");
              if (!navigator.geolocation) return setGpsError(NO_GPS);
              navigator.geolocation.getCurrentPosition(
                ({ coords }) => {
                  const at = { lng: Number(coords.longitude.toFixed(6)), lat: Number(coords.latitude.toFixed(6)) };
                  setPin(at.lng, at.lat);
                  if (!place) api.post("/locations/near", at).then((data) => setHere(data), () => {});
                },
                () => setGpsError(NO_GPS),
              );
            }}
          >
            <LocateFixed size={15} aria-hidden="true" /> {t("Use current location")}
          </button>
        </div>
        {gpsError && <p className="ef-note" data-tone="warning">{t(gpsError)}</p>}
        <input type="hidden" {...r("area")} />
        <input type="hidden" {...r("lat")} />
        <input type="hidden" {...r("lng")} />
        {place ? (
          <>
            <small>{t(pinned ? "Drag the pin or click the map to adjust your exact location." : "Click the map or use your current location to mark your exact home location.")}</small>
            <MapView center={pinned ? [lng, lat] : place.location || undefined} centerLabel={pinned ? "Your location" : null} pick={setPin} height={260} />
            {pinned && (
              <label className="ef-check">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} aria-label={t("Confirm home location")} />
                <span>{t("I confirm the pin marks my home location")}</span>
              </label>
            )}
          </>
        ) : (
          <p className="ef-auth-hint">{t("Choose your locality first. The map then opens there.")}</p>
        )}
      </div>
    </fieldset>
  );
}
