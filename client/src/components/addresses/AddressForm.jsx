// Single reusable Customer Address Form shared across First-Login Setup, Profile -> My Addresses,
// Header Location Selector, and the Service Booking workflow.
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Briefcase, CheckCircle2, Home, LocateFixed, MapPin, TriangleAlert, X } from "lucide-react";
import MapView from "../MapView";
import { Status } from "../admin/ui";
import { api } from "../../services/api";
import { errorMessage, refresh } from "../../services/app";
import { placeName, placeWhere } from "../locations/search";

const LABELS = [
  ["Home", Home, "Home"],
  ["Work", Briefcase, "Work"],
  ["Other", MapPin, "Other"],
];

const norm = (s = "") => String(s || "").trim().toLowerCase();

export function formatAddress(addr) {
  if (!addr) return "";
  const parts = [
    addr.houseNo,
    addr.street,
    addr.landmark,
    addr.area,
    addr.city,
    addr.district,
    addr.state,
    addr.pinCode,
  ]
    .map((x) => (x || "").trim())
    .filter(Boolean);
  const seen = [];
  for (const p of parts) {
    if (!seen.some((x) => norm(x) === norm(p))) seen.push(p);
  }
  return seen.join(", ") || addr.address || "";
}

export default function AddressForm({
  initial = null,
  catalog,
  onSaved,
  onCancel,
  formId = "easyfix-address-form",
  submitLabel,
  hideFooter = false,
  onBusyChange,
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const editing = Boolean(initial?._id);

  const [label, setLabel] = useState(initial?.label || "Home");
  const [houseNo, setHouseNo] = useState(initial?.houseNo || "");
  const [street, setStreet] = useState(initial?.street || "");
  const [landmark, setLandmark] = useState(initial?.landmark || "");
  const [stateCode, setStateCode] = useState(initial?.stateCode || "");
  const [stateName, setStateName] = useState(initial?.state || "");
  const [districtCode, setDistrictCode] = useState(initial?.districtCode || "");
  const [districtName, setDistrictName] = useState(initial?.district || "");
  const [cityId, setCityId] = useState(initial?.cityId || "");
  const [cityName, setCityName] = useState(initial?.city || "");
  const [area, setArea] = useState(initial?.area || "");
  const [placeId, setPlaceId] = useState(initial?.placeId || "");
  const [pinCode, setPinCode] = useState(initial?.pinCode || "");
  const [lat, setLat] = useState(initial?.lat != null ? Number(initial.lat) : null);
  const [lng, setLng] = useState(initial?.lng != null ? Number(initial.lng) : null);
  const [isDefault, setIsDefault] = useState(Boolean(initial?.isDefault));

  const [states, setStates] = useState([]);
  const [districts, setDistricts] = useState([]);
  const [cities, setCities] = useState([]);
  const [localityOptions, setLocalityOptions] = useState([]);
  const [locQuery, setLocQuery] = useState("");
  const [locOpen, setLocOpen] = useState(false);

  const [detecting, setDetecting] = useState(false);
  const [geoNotice, setGeoNotice] = useState(null); // { tone, text }
  const [availability, setAvailability] = useState(initial?.availability || null);
  const [checkingAvail, setCheckingAvail] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const userTypedParts = useRef({ houseNo: Boolean(initial?.houseNo), street: Boolean(initial?.street), landmark: Boolean(initial?.landmark) });
  const detectTurn = useRef(0);

  useEffect(() => {
    onBusyChange?.(saving);
  }, [saving, onBusyChange]);

  // Load all states from backend geographical hierarchy (with catalog fallback for minimal test DBs).
  useEffect(() => {
    let live = true;
    api
      .get("/locations/divisions", { params: { kind: "state", all: true } })
      .then((rows) => {
        if (!live) return;
        const list = Array.isArray(rows) ? rows : [];
        if (list.length) {
          setStates(list);
        } else {
          const fallback = [...new Set((catalog?.localities || []).map((l) => l.state).filter(Boolean))].sort();
          setStates(fallback.map((name) => ({ code: name, name, te: "", active: true })));
        }
      })
      .catch(() => {
        if (!live) return;
        const fallback = [...new Set((catalog?.localities || []).map((l) => l.state).filter(Boolean))].sort();
        setStates(fallback.map((name) => ({ code: name, name, te: "", active: true })));
      });
    return () => {
      live = false;
    };
  }, [catalog]);

  // Match initial stateName -> stateCode if editing a legacy address without stateCode.
  useEffect(() => {
    if (!stateCode && stateName && states.length) {
      const hit = states.find((s) => norm(s.name) === norm(stateName) || norm(s.code) === norm(stateName));
      if (hit) setStateCode(hit.code);
    }
  }, [states, stateCode, stateName]);

  // Load districts whenever stateCode changes.
  useEffect(() => {
    if (!stateCode) {
      setDistricts([]);
      return;
    }
    let live = true;
    api
      .get("/locations/divisions", { params: { kind: "district", state: stateCode, all: true } })
      .then((rows) => {
        if (!live) return;
        const list = Array.isArray(rows) ? rows : [];
        if (list.length) {
          setDistricts(list);
        } else {
          const fallback = [
            ...new Set(
              (catalog?.localities || [])
                .filter((l) => !stateName || norm(l.state) === norm(stateName))
                .map((l) => l.district)
                .filter(Boolean),
            ),
          ].sort();
          setDistricts(fallback.map((name) => ({ code: name, name, te: "", active: true })));
        }
      })
      .catch(() => live && setDistricts([]));
    return () => {
      live = false;
    };
  }, [stateCode, stateName, catalog]);

  // Match initial districtName -> districtCode if missing.
  useEffect(() => {
    if (!districtCode && districtName && districts.length) {
      const hit = districts.find((d) => norm(d.name) === norm(districtName) || norm(d.code) === norm(districtName));
      if (hit) setDistrictCode(hit.code);
    }
  }, [districts, districtCode, districtName]);

  // Load cities/towns/villages whenever districtCode changes (or fallback to catalog.cities if no states/districts).
  useEffect(() => {
    let live = true;
    if (!districtCode && states.length > 0) {
      setCities([]);
      return;
    }
    api
      .get("/locations/divisions", { params: { kind: "city", state: stateCode, district: districtCode, all: true } })
      .then((rows) => {
        if (!live) return;
        const list = Array.isArray(rows) ? rows : [];
        if (list.length) {
          setCities(list);
        } else {
          const fallback = (catalog?.cities || []).map((c) => ({ code: c._id, name: c.name, te: c.te || "", active: true }));
          setCities(fallback);
        }
      })
      .catch(() => {
        if (!live) return;
        setCities((catalog?.cities || []).map((c) => ({ code: c._id, name: c.name, te: c.te || "", active: true })));
      });
    return () => {
      live = false;
    };
  }, [districtCode, stateCode, states.length, catalog]);

  // Match cityName -> cityId if missing.
  useEffect(() => {
    if (!cityId && cityName && cities.length) {
      const hit = cities.find((c) => norm(c.name) === norm(cityName) || norm(c.plainName) === norm(cityName) || norm(c.code) === norm(cityName));
      if (hit) setCityId(hit.code);
    }
  }, [cities, cityId, cityName]);

  // Search localities from backend dataset based on selected district/city/PIN/query.
  useEffect(() => {
    const cleanPin = /^\d{6}$/.test(pinCode.trim()) ? pinCode.trim() : "";
    const cleanQ = locQuery.trim();
    const numericDistrict = /^\d{1,8}$/.test(districtCode) ? districtCode : "";
    const numericState = /^\d{1,8}$/.test(stateCode) ? stateCode : "";
    const canQuery = Boolean(cleanPin || cleanQ.length >= 2 || numericDistrict || cityId);
    if (!canQuery) {
      const localRows = (catalog?.localities || [])
        .filter((l) => (!cityName || norm(l.city) === norm(cityName)) && (!cleanQ || norm(l.name || l._id).includes(norm(cleanQ))))
        .map((l) => ({
          id: l.master || "",
          area: l._id,
          name: l.name || l._id,
          te: l.te || "",
          city: l.city || "",
          district: l.district || "",
          state: l.state || "",
          pins: l.pins || [],
          status: "active",
          location: l.location?.coordinates,
        }));
      setLocalityOptions(localRows);
      return;
    }
    let live = true;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = {
          limit: 50,
          ...(cleanPin && { pin: cleanPin }),
          ...(cleanQ.length >= 2 && { q: cleanQ }),
          ...(numericState && { state: numericState }),
          ...(numericDistrict && { district: numericDistrict }),
          ...(cityId && { city: cityId }),
        };
        const res = await api.get("/locations/search", { params, signal: stop.signal });
        if (!live) return;
        const rows = Array.isArray(res?.rows) ? res.rows : [];
        if (rows.length) {
          setLocalityOptions(rows);
        } else {
          // Fallback to catalog localities matching city/district if directory is empty (e.g. minimal test DBs).
          const fallback = (catalog?.localities || [])
            .filter((l) => (!cityName || norm(l.city) === norm(cityName)) && (!cleanQ || norm(l.name || l._id).includes(norm(cleanQ))))
            .map((l) => ({
              id: l.master || "",
              area: l._id,
              name: l.name || l._id,
              te: l.te || "",
              city: l.city || "",
              district: l.district || "",
              state: l.state || "",
              pins: l.pins || [],
              status: "active",
              location: l.location?.coordinates,
            }));
          setLocalityOptions(fallback);
        }
      } catch {
        // Keep current options on abort/error
      }
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
      stop.abort();
    };
  }, [pinCode, locQuery, stateCode, districtCode, cityId, cityName, catalog]);

  // Real-time backend availability check whenever the address location changes.
  useEffect(() => {
    if (!area.trim()) {
      setAvailability(null);
      return;
    }
    let live = true;
    const timer = setTimeout(async () => {
      setCheckingAvail(true);
      try {
        const res = await api.post("/locations/availability", {
          area: area.trim(),
          placeId: placeId.trim(),
          stateCode: stateCode.trim(),
          districtCode: districtCode.trim(),
          cityId: cityId.trim(),
          city: cityName.trim(),
          pinCode: pinCode.trim(),
          ...(lat != null && lng != null ? { lat, lng } : {}),
        });
        if (live) setAvailability(res);
      } catch {
        if (live) setAvailability(null);
      } finally {
        if (live) setCheckingAvail(false);
      }
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [area, placeId, stateCode, districtCode, cityId, cityName, pinCode, lat, lng]);

  // Resolve coordinates to geographical address fields via backend datasets + reverse geocode.
  async function applyCoordinates(newLng, newLat, preset = null, inaccurate = false) {
    const turn = ++detectTurn.current;
    const cleanLat = Number(Number(newLat).toFixed(6));
    const cleanLng = Number(Number(newLng).toFixed(6));
    setLat(cleanLat);
    setLng(cleanLng);
    setError("");
    setGeoNotice({ tone: "info", text: "Looking up address details for the selected location…" });

    const [resolved, reversed] = await Promise.all([
      api.post("/locations/resolve", { lng: cleanLng, lat: cleanLat }).catch(() => null),
      preset
        ? Promise.resolve(null)
        : api.get("/maps/reverse", { params: { lat: cleanLat, lng: cleanLng } }).catch(() => null),
    ]);
    if (turn !== detectTurn.current) return;

    if (!resolved && !reversed) {
      setGeoNotice({
        tone: "warning",
        text: "Coordinates captured, but address lookup failed due to network error. Please select your region manually.",
      });
      return;
    }

    if (resolved) {
      if (resolved.stateCode) setStateCode(resolved.stateCode);
      if (resolved.state) setStateName(resolved.state);
      if (resolved.districtCode) setDistrictCode(resolved.districtCode);
      if (resolved.district) setDistrictName(resolved.district);
      if (resolved.cityId) setCityId(resolved.cityId);
      if (resolved.city || resolved.municipality) setCityName(resolved.city || resolved.municipality);
      if (resolved.pinCode) setPinCode(resolved.pinCode);
      if (resolved.area) {
        setArea(resolved.area);
        setPlaceId(resolved.placeId || "");
      } else if (resolved.place?.name) {
        setArea(resolved.place.name);
        setPlaceId(resolved.placeId || "");
      }
    }

    if (reversed) {
      if (!resolved?.state && reversed.state) setStateName(reversed.state);
      if (!resolved?.district && reversed.district) setDistrictName(reversed.district);
      if (!resolved?.city && !resolved?.municipality && reversed.city) setCityName(reversed.city);
      if (!resolved?.pinCode && reversed.pinCode) setPinCode(reversed.pinCode);
      if (!resolved?.area && !resolved?.place?.name && reversed.locality) setArea(reversed.locality);
      if (!userTypedParts.current.houseNo && reversed.houseNo) setHouseNo(reversed.houseNo);
      if (!userTypedParts.current.street && reversed.street) setStreet(reversed.street);
      if (!userTypedParts.current.landmark && reversed.landmark) setLandmark(reversed.landmark);
    }

    if (inaccurate) {
      setGeoNotice({
        tone: "warning",
        text: "Detected location may be approximate. Please review the fields and adjust the pin on the map before saving.",
      });
    } else if (!resolved?.area && !resolved?.place?.name && !reversed?.locality) {
      setGeoNotice({
        tone: "warning",
        text: "Coordinates captured. Please review or select your locality from the list below.",
      });
    } else {
      setGeoNotice({
        tone: "info",
        text: "Location detected. Review and edit your details before saving.",
      });
    }
  }

  function detectMyLocation() {
    setError("");
    if (!navigator.geolocation) {
      setGeoNotice({
        tone: "warning",
        text: "Geolocation is not available in this browser. Please select your location manually or on the map.",
      });
      return;
    }
    setDetecting(true);
    setGeoNotice({ tone: "info", text: "Requesting location permission…" });
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setDetecting(false);
        const inaccurate = Number.isFinite(coords.accuracy) && coords.accuracy > 2000;
        applyCoordinates(coords.longitude, coords.latitude, null, inaccurate);
      },
      (err) => {
        setDetecting(false);
        const msg =
          err?.code === 1
            ? "Location permission was denied. Please allow location access or select your address manually."
            : err?.code === 3
              ? "Location detection timed out. Please try again or select your address manually."
              : "Your location could not be detected. Please select your address manually or mark it on the map.";
        setGeoNotice({ tone: "warning", text: msg });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  function chooseLocality(row) {
    const locName = row.area || row.name;
    setArea(locName);
    setPlaceId(row.id || "");
    if (row.state) setStateName(row.state);
    if (row.district) setDistrictName(row.district);
    if (row.city || row.municipality) setCityName(row.city || row.municipality);
    if (!pinCode && row.pins?.length === 1) setPinCode(row.pins[0]);
    if (Array.isArray(row.location) && row.location.length === 2 && lat == null && lng == null) {
      setLng(Number(Number(row.location[0]).toFixed(6)));
      setLat(Number(Number(row.location[1]).toFixed(6)));
    }
    setLocQuery("");
    setLocOpen(false);
    setError("");
  }

  // Also auto-fill region metadata when 6-digit PIN code matches a directory/locality row and user hasn't picked a locality yet.
  async function handlePinChange(raw) {
    const cleaned = raw.replace(/\D/g, "").slice(0, 6);
    setPinCode(cleaned);
    if (cleaned.length === 6 && !area) {
      try {
        const res = await api.get("/locations/search", { params: { pin: cleaned, limit: 10 } });
        const rows = Array.isArray(res?.rows) ? res.rows : [];
        if (rows.length) {
          setLocalityOptions(rows);
          setLocOpen(true);
        }
      } catch {}
    }
  }

  const hasPin = lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng);
  const selectedLocObj = useMemo(
    () => (catalog?.localities || []).find((l) => l._id === area) || localityOptions.find((l) => (l.area || l.name) === area),
    [catalog, localityOptions, area],
  );
  const centerCity = (catalog?.cities || []).find((c) => c._id === cityId || norm(c.name) === norm(cityName));
  const mapCenter = hasPin
    ? [lng, lat]
    : selectedLocObj?.location?.coordinates ||
      (Array.isArray(selectedLocObj?.location) ? selectedLocObj.location : null) ||
      centerCity?.center ||
      undefined;

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    if (!area.trim()) {
      setError("Select your locality / service region.");
      return;
    }
    if (pinCode && !/^[0-9]{4,10}$/.test(pinCode.trim())) {
      setError("Enter a valid PIN code.");
      return;
    }
    const payload = {
      label,
      houseNo: houseNo.trim(),
      street: street.trim(),
      landmark: landmark.trim(),
      state: stateName.trim(),
      stateCode: stateCode.trim(),
      district: districtName.trim(),
      districtCode: districtCode.trim(),
      city: cityName.trim(),
      cityId: cityId.trim(),
      area: area.trim(),
      placeId: placeId.trim(),
      pinCode: pinCode.trim(),
      address: formatAddress({ houseNo, street, landmark, area, city: cityName, district: districtName, state: stateName, pinCode }),
      isDefault,
      ...(hasPin ? { lat, lng } : {}),
    };
    setSaving(true);
    try {
      const saved = await api.post(editing ? "/addresses/" + initial._id : "/addresses", payload);
      await refresh();
      onSaved?.(saved);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const labelText = (item) => (lang === "te" && item.te ? item.te : item.name);

  return (
    <form id={formId} className="ef-addr-form" onSubmit={handleSubmit} noValidate>
      <div className="ef-addr-detect">
        <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={detecting} onClick={detectMyLocation}>
          <LocateFixed size={15} aria-hidden="true" /> {t(detecting ? "Detecting location…" : "Detect My Location")}
        </button>
        <span className="ef-muted">{t("Auto-fill your location using browser GPS or enter manually below.")}</span>
      </div>

      {geoNotice && (
        <p className="ef-note" data-tone={geoNotice.tone} role="status">
          {t(geoNotice.text)}
        </p>
      )}

      <div className="ef-addr-labels" role="radiogroup" aria-label={t("Address label")}>
        <span className="ef-addr-labels-title">{t("Address label")}</span>
        <div className="ef-addr-label-pills">
          {LABELS.map(([val, Icon, text]) => (
            <button
              key={val}
              type="button"
              role="radio"
              aria-checked={label === val}
              className="ef-addr-pill"
              data-on={label === val ? "" : undefined}
              onClick={() => setLabel(val)}
            >
              <Icon size={14} aria-hidden="true" /> {t(text)}
            </button>
          ))}
        </div>
      </div>

      <div className="ef-form-grid">
        <label className="ef-label">
          <span>{t("State")}</span>
          {states.length > 0 ? (
            <select
              name="state"
              aria-label={t("State")}
              value={stateCode}
              onChange={(e) => {
                const code = e.target.value;
                const obj = states.find((s) => s.code === code);
                setStateCode(code);
                setStateName(obj?.name || "");
                setDistrictCode("");
                setDistrictName("");
                setCityId("");
                setCityName("");
                setArea("");
                setPlaceId("");
              }}
            >
              <option value="">{t("Select state")}</option>
              {states.map((s) => (
                <option key={s.code} value={s.code}>
                  {labelText(s)}
                </option>
              ))}
            </select>
          ) : (
            <input name="state" aria-label={t("State")} value={stateName} onChange={(e) => setStateName(e.target.value)} placeholder={t("State")} />
          )}
        </label>

        <label className="ef-label">
          <span>{t("District")}</span>
          {districts.length > 0 || stateCode ? (
            <select
              name="district"
              aria-label={t("District")}
              value={districtCode}
              disabled={!stateCode && districts.length === 0}
              onChange={(e) => {
                const code = e.target.value;
                const obj = districts.find((d) => d.code === code);
                setDistrictCode(code);
                setDistrictName(obj?.name || "");
                setCityId("");
                setCityName("");
                setArea("");
                setPlaceId("");
              }}
            >
              <option value="">{t("Select district")}</option>
              {districts.map((d) => (
                <option key={d.code} value={d.code}>
                  {labelText(d)}
                </option>
              ))}
            </select>
          ) : (
            <input name="district" aria-label={t("District")} value={districtName} onChange={(e) => setDistrictName(e.target.value)} placeholder={t("District")} />
          )}
        </label>

        <label className="ef-label">
          <span>{t("City / Town / Village")}</span>
          {cities.length > 0 ? (
            <select
              name="city"
              aria-label={t("City / Town / Village")}
              value={cityId}
              onChange={(e) => {
                const code = e.target.value;
                const obj = cities.find((c) => c.code === code);
                setCityId(code);
                setCityName(obj?.plainName || obj?.name || "");
                setArea("");
                setPlaceId("");
              }}
            >
              <option value="">{t("Select city, town or village")}</option>
              {cityId && !cities.some((c) => c.code === cityId) && <option value={cityId}>{cityName || cityId}</option>}
              {cities.map((c) => (
                <option key={c.code} value={c.code}>
                  {labelText(c)}
                </option>
              ))}
            </select>
          ) : (
            <input
              name="city"
              aria-label={t("City / Town / Village")}
              value={cityName}
              onChange={(e) => setCityName(e.target.value)}
              placeholder={t("City / Town / Village")}
            />
          )}
        </label>

        <label className="ef-label">
          <span>{t("PIN code")}</span>
          <input
            name="pinCode"
            inputMode="numeric"
            maxLength={6}
            value={pinCode}
            onChange={(e) => handlePinChange(e.target.value)}
            placeholder={t("6-digit PIN code")}
          />
        </label>

        <div className="ef-label ef-span ef-loc-field">
          <span className="ef-label-row">
            {t("Locality / Service Region")} <span className="ef-req" aria-hidden="true">*</span>
          </span>
          {area && !locOpen ? (
            <div className="ef-addr-chosen">
              <span>
                <MapPin size={14} aria-hidden="true" /> <b>{area}</b>
              </span>
              <button type="button" className="ef-link" onClick={() => setLocOpen(true)}>
                {t("Change")}
              </button>
            </div>
          ) : (
            <div className="ef-addr-loc-box">
              <input
                type="search"
                name="areaSearch"
                aria-label={t("Search locality or service region")}
                placeholder={t("Type locality, area or village name to filter")}
                value={locQuery}
                onFocus={() => setLocOpen(true)}
                onChange={(e) => {
                  setLocQuery(e.target.value);
                  setLocOpen(true);
                }}
              />
              {localityOptions.length > 0 && (
                <ul className="ef-addr-loc-list" role="listbox" aria-label={t("Matching localities")}>
                  {localityOptions.slice(0, 25).map((row) => {
                    const rowArea = row.area || row.name;
                    const active = row.status === "active";
                    return (
                      <li key={row.id || rowArea}>
                        <button type="button" onClick={() => chooseLocality(row)}>
                          <span>
                            <b>{placeName(row, lang)}</b>
                            <small>{[placeWhere(row), (row.pins || []).slice(0, 3).join(", ")].filter(Boolean).join(" · ")}</small>
                          </span>
                          <Status value={active ? "Available" : "Unavailable"} label={t(active ? "Available" : "Unavailable")} tone={active ? "success" : "neutral"} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {locQuery.trim().length >= 2 && (
                <button
                  type="button"
                  className="ef-link text-xs"
                  onClick={() => {
                    setArea(locQuery.trim());
                    setPlaceId("");
                    setLocOpen(false);
                  }}
                >
                  {t('Use "{{name}}" as locality', { name: locQuery.trim() })}
                </button>
              )}
            </div>
          )}
        </div>

        <label className="ef-label">
          <span>
            {t("Door / House Number")} <small className="ef-opt">({t("optional")})</small>
          </span>
          <input
            name="houseNo"
            maxLength={80}
            value={houseNo}
            onChange={(e) => {
              userTypedParts.current.houseNo = true;
              setHouseNo(e.target.value);
            }}
            placeholder={t("e.g. 12-4-56, Flat 201")}
          />
        </label>

        <label className="ef-label">
          <span>
            {t("Street Name")} <small className="ef-opt">({t("optional")})</small>
          </span>
          <input
            name="street"
            maxLength={200}
            value={street}
            onChange={(e) => {
              userTypedParts.current.street = true;
              setStreet(e.target.value);
            }}
            placeholder={t("e.g. 4th Line, Main Road")}
          />
        </label>

        <label className="ef-label ef-span">
          <span>
            {t("Landmark")} <small className="ef-opt">({t("optional")})</small>
          </span>
          <input
            name="landmark"
            maxLength={200}
            value={landmark}
            onChange={(e) => {
              userTypedParts.current.landmark = true;
              setLandmark(e.target.value);
            }}
            placeholder={t("e.g. Near Sai Baba Temple")}
          />
        </label>
      </div>

      {area && (
        <div className="ef-addr-avail" data-tone={availability ? (availability.available ? "success" : "warning") : "neutral"} role="status">
          {checkingAvail ? (
            <span>{t("Checking service availability…")}</span>
          ) : availability ? (
            <>
              {availability.available ? <CheckCircle2 size={16} aria-hidden="true" /> : <TriangleAlert size={16} aria-hidden="true" />}
              <span>{t(availability.message)}</span>
            </>
          ) : null}
        </div>
      )}

      <div className="ef-addr-map-wrap">
        <div className="ef-addr-map-head">
          <span>
            <b>{t("Pin location on map")}</b> <small className="ef-opt">({t("optional")})</small>
          </span>
          {hasPin && (
            <button
              type="button"
              className="ef-link text-xs"
              onClick={() => {
                setLat(null);
                setLng(null);
              }}
            >
              <X size={13} className="inline" aria-hidden="true" /> {t("Clear coordinates")}
            </button>
          )}
        </div>
        <MapView
          simple
          height={220}
          center={mapCenter}
          centerLabel={hasPin ? "Selected location" : null}
          pick={(pickedLng, pickedLat, foundAddr) => applyCoordinates(pickedLng, pickedLat, foundAddr, false)}
          label="Address location map"
        />
        {hasPin && (
          <small className="ef-muted block mt-1">
            {t("Coordinates")}: {lat.toFixed(6)}, {lng.toFixed(6)}
          </small>
        )}
      </div>

      <label className="ef-check">
        <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
        <span>{t("Set as default address")}</span>
      </label>

      {error && (
        <p className="ef-note" data-tone="danger" role="alert">
          {t(error)}
        </p>
      )}

      {!hideFooter && (
        <div className="ef-btn-row justify-end">
          {onCancel && (
            <button type="button" className="ef-btn ef-btn-secondary" onClick={onCancel}>
              {t("Cancel")}
            </button>
          )}
          <button type="submit" className="ef-btn ef-btn-primary" disabled={saving}>
            {t(saving ? "Saving…" : submitLabel || (editing ? "Update Address" : "Save Address"))}
          </button>
        </div>
      )}
    </form>
  );
}
