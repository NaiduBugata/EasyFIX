// Choosing the place: the device's position, a pin on the map, or PIN code, state, district, city and locality.
// Nothing is saved before Confirm Location; whether EasyFIX serves the place is the server's answer.
import { Suspense, useEffect, useRef, useState } from "react";
import { Keyboard, LocateFixed, Map, MapPin } from "lucide-react";
import { Dialog, Status } from "../admin/ui";
import LocationPicker from "../locations/LocationPicker";
import { SORRY, placeName, placeWhere } from "../locations/search";
import { api } from "../../services/api";
import { client } from "../../services/app";
import { lazyPage } from "../../services/lazyPage";
import { useChoice } from "../../stores/choice";
import { asPlace, serves, useAccount, useWords } from "./data";
import { titled } from "./parts";
import { SelectAddressDialog } from "../addresses/AddressFlowDialogs";

const MapView = lazyPage(() => import("../MapView"), true);
const WAYS = [
  ["gps", LocateFixed, "Use Current Location", "We detect where you are, with your permission."],
  ["map", Map, "Select on Map", "Move the map and put the pin on your exact location."],
  ["manual", Keyboard, "Enter Address Manually", "PIN code, state, district, city and locality."],
];
const NO_GPS = "Your position could not be read. Allow location access in your browser, select it on the map or enter the address.";

export default function LocationDialog({ open, ...props }) {
  return open ? <Content {...props} /> : null;
}

function Content({ onClose, catalog, onChosen, every }) {
  const { t, lang } = useWords();
  const { place: before, choose } = useChoice();
  const [way, setWay] = useState("");
  const [spot, setSpot] = useState(null);
  const [known, setKnown] = useState(null);
  const [picked, setPicked] = useState(null);
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const asked = useRef(0);
  const typed = useRef(false);
  useEffect(() => () => void asked.current++, []);

  const active = (catalog?.localities || []).map(asPlace);
  const manual = way === "manual";

  async function mark(lng, lat, found, way) {
    const mine = ++asked.current;
    setSpot([lng, lat]);
    setKnown(null);
    setError("");
    setBusy("address");
    const [info, text] = await Promise.all([
      api.post("/locations/resolve", { lng, lat }).catch(() => null),
      // The map has already asked for the address of a pin; only a detected position still needs one.
      found || way === "map" ? found || "" : api.get("/maps/reverse", { params: { lat, lng } }).then((x) => x?.address || "", () => ""),
    ]);
    if (mine !== asked.current) return;
    setBusy("");
    if (!info) return setError("The location could not be checked. Try again.");
    setKnown(info);
    // What the Customer corrected is never replaced by what the map says.
    if (!typed.current) setAddress(text || [info.place?.name, info.municipality || info.mandal, info.district, info.state, info.pinCode].filter((x, i, all) => x && all.indexOf(x) === i).join(", "));
  }
  function locate() {
    const mine = ++asked.current;
    const failed = () => mine === asked.current && (setBusy(""), setError(NO_GPS));
    if (!navigator.geolocation) return failed();
    setBusy("gps");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => mine === asked.current && mark(Number(coords.longitude.toFixed(6)), Number(coords.latitude.toFixed(6))),
      failed,
      { timeout: 15000, enableHighAccuracy: true },
    );
  }
  function start(next) {
    asked.current++;
    setWay(next);
    setError("");
    setBusy("");
    setPicked(null);
    if (next !== "manual") typed.current = false;
    if (next === "gps") locate();
  }

  const home = known && active.find((x) => x.area === known.area);
  const name = known && (known.place?.name || known.mandal || known.district);
  const detected = known && {
    ...(home || { area: null, name: name || t("Selected position"), te: known.place?.te, status: "none" }),
    pins: known.pinCode ? [known.pinCode] : home?.pins || [],
    mandal: known.mandal || home?.mandal,
    municipality: known.municipality,
    district: known.district || home?.district,
    state: known.state || home?.state,
  };
  const draft = manual ? picked : detected;
  const open = serves(catalog, draft?.area);
  function confirm() {
    const place = { ...draft, address: address.trim(), point: spot || undefined };
    choose({ place });
    client.invalidateQueries({ queryKey: ["catalog"] });
    onClose();
    if (open) onChosen?.(place);
  }
  const centre = spot || before?.point || (catalog?.localities || []).find((x) => x._id === before?.area)?.location?.coordinates || catalog?.localities?.find((x) => x.location)?.location.coordinates;
  const facts = draft && [
    ["PIN code", (draft.pinCode ? [draft.pinCode] : draft.pins || []).join(", ")],
    ["State", draft.state],
    ["District", draft.district],
    ["Mandal or municipality", draft.municipality || draft.mandal],
    ["Locality", titled(placeName(draft, lang))],
    ["Coordinates", spot && spot[1].toFixed(6) + ", " + spot[0].toFixed(6)],
  ].filter((x) => x[1]);
  return (
    <Dialog
      open
      onClose={onClose}
      size="place"
      title={t("Select your location")}
      subtitle={t("Services and availability depend on your locality.")}
      footer={way && <button type="button" className="ef-btn ef-btn-primary" disabled={!draft || Boolean(busy)} onClick={confirm}><MapPin size={16} aria-hidden="true" /> {t("Confirm Location")}</button>}
    >
      <div className="loc-ways" role="group" aria-label={t("Select your location")}>
        {WAYS.map(([id, Icon, title, text]) => (
          <button key={id} type="button" aria-pressed={way === id} onClick={() => start(id)}>
            <Icon size={20} aria-hidden="true" />
            <span><b>{t(title)}</b><small>{t(text)}</small></span>
          </button>
        ))}
      </div>
      {error && <p className="ef-note" data-tone="warning" role="alert">{t(error)}</p>}
      {!way && active.length > 0 && (
        <div>
          <h3>{t("Active service locations")}</h3>
          <ul className="site-places" aria-label={t("Active service locations")}>
            {(every ? active : active.slice(0, 6)).map((x) => (
              <li key={x.area}>
                <button type="button" onClick={() => (start("manual"), setSpot(null), setAddress(""), setPicked(x))}>
                  <MapPin size={16} aria-hidden="true" />
                  <span><b>{titled(placeName(x, lang))}</b><small>{placeWhere(x)}</small></span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {way && (
        <div className="loc-body" data-way={way}>
          {manual ? (
            <LocationPicker any columns start={known?.start} value={picked} onChange={setPicked} />
          ) : (
            <Suspense fallback={<div className="site-wait loc-wait" aria-hidden="true" />}>
              <MapView simple center={centre} centerLabel={spot ? "Your location" : null} pick={(lng, lat, found) => mark(lng, lat, found, "map")} height={340} label="Location map" />
            </Suspense>
          )}
          {(draft || !manual) && (
            <section className="loc-found" aria-live="polite" aria-busy={Boolean(busy)}>
              {busy ? (
                <p className="ef-muted">{t(busy === "gps" ? "Finding your position..." : "Reading the address...")}</p>
              ) : !draft ? (
                <p className="ef-muted">{t("Click the map or drag the pin to your exact location.")}</p>
              ) : (
                <>
                  <Status value={open ? "Available" : "Not available"} label={t(open ? "Services available" : "Not available yet")} tone={open ? "success" : "neutral"} />
                  <label className="ef-label">
                    {t("Address")}
                    <textarea rows={2} maxLength={300} value={address} placeholder={t("House number, street and landmark")} onChange={(e) => ((typed.current = true), setAddress(e.target.value))} />
                  </label>
                  <dl>{facts.map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{v}</dd></div>)}</dl>
                  {!manual && <button type="button" className="ef-link" onClick={() => start("manual")}>{t("Not right? Correct it manually")}</button>}
                </>
              )}
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** All that is shown for a place EasyFIX does not serve. */
export function Unserved({ catalog }) {
  const { t } = useWords();
  const account = useAccount();
  const [open, setOpen] = useState(false);
  const customer = account.user?.role === "customer";
  return (
    <div className="site-empty site-unserved" role="status">
      <h1>{t(SORRY)}</h1>
      <button type="button" className="ef-btn ef-btn-primary" onClick={() => setOpen(true)}>{t("Change Location")}</button>
      {customer ? (
        <SelectAddressDialog open={open} onClose={() => setOpen(false)} user={account.user} addresses={account.state?.addresses || []} catalog={catalog} />
      ) : (
        <LocationDialog open={open} onClose={() => setOpen(false)} catalog={catalog} />
      )}
    </div>
  );
}
