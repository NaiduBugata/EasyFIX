import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../services/api";
import PhoneNumberInput from "./PhoneNumberInput";
import { PHONE_ERROR, isPhone } from "../services/phone";
import { Button as B } from "./ui/button";
import MapView from "./MapView";
import LiveSelfieCapture from "./LiveSelfieCapture";
import DocumentUploadField from "./DocumentUploadField";
import { PreviewButton } from "./admin/Documents";

function readImageFile(file) {
  if (!file) return Promise.resolve("");
  if (!["image/png", "image/jpeg"].includes(file.type)) {
    return Promise.reject(new Error("Upload a valid PNG or JPEG image."));
  }
  if (file.size > 1100000) {
    return Promise.reject(new Error("Choose an image smaller than 1.1 MB."));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
    reader.onerror = () => reject(new Error("Failed to read file."));
    reader.readAsDataURL(file);
  });
}

export function DocumentPreviewButton({ docId, isPrimaryIdentity = false, workerId, doc }) {
  return <PreviewButton label="View document" doc={isPrimaryIdentity ? { _id: workerId, primary: true, kind: "identity", label: "Identity Proof" } : { ...doc, _id: docId }} />;
}

function buildInitialForm(w, d, allLocalities) {
  const coords = w?.location?.coordinates || d?.application?.location?.coordinates;
  const areaLoc = allLocalities.find((l) => l._id === w?.area);
  const cityVal = w?.city || areaLoc?.city || "";
  const areaVal = w?.area || "";
  const prefs = (w?.preferredAreas?.length ? w.preferredAreas : areaVal ? [areaVal] : []).filter(Boolean);
  return {
    name: w?.name || d?.user?.name || "",
    phone: d?.user?.phone || w?.phone || "",
    email: d?.user?.email || w?.email || "",
    city: cityVal,
    area: areaVal,
    address: w?.address || "",
    experience: w?.experience || "",
    qualifications: w?.qualifications || "",
    service: w?.requested || "",
    additionalServices: w?.requestedAdditional || [],
    preferredAreas: prefs,
    lng: coords && coords.length === 2 ? String(coords[0]) : "",
    lat: coords && coords.length === 2 ? String(coords[1]) : "",
    resubmit: w?.application === "Correction",
  };
}

export default function EditApplication({ w, d, catalog, send, onCancel, onSaved }) {
  const { t } = useTranslation();
  const docStatus = d.application?.documentStatus || w.documentStatus || "Pending";
  const allDocs = d.workerDocs || [];
  const activeIdentity = allDocs.find((x) => x.kind === "identity" && !x.archived);
  const activeProfile = allDocs.find((x) => x.kind === "profile" && !x.archived);
  const activeAddressDocs = allDocs.filter((x) => x.kind === "address" && !x.archived);
  const activePanDocs = allDocs.filter((x) => x.kind === "pan" && !x.archived);
  const activeAadhaarFrontDocs = allDocs.filter((x) => x.kind === "aadhaar_front" && !x.archived);
  const activeAadhaarBackDocs = allDocs.filter((x) => x.kind === "aadhaar_back" && !x.archived);
  const activeAltIdDocs = allDocs.filter((x) => x.kind === "alt_identity" && !x.archived);
  const activeSelfieDoc = allDocs.find((x) => x.kind === "selfie" && !x.archived);
  const activeCerts = allDocs.filter((x) => x.kind === "certificate" && !x.archived);
  const archivedDocs = allDocs.filter((x) => x.archived);
  const maxDocBytes = catalog?.maxDocumentBytes || 2097152;
  const isTyped = Boolean(w.hasTypedDocs || activePanDocs.length || activeSelfieDoc);

  const cities = catalog?.cities || [];
  const allLocalities = useMemo(() => {
    if (catalog?.localities?.length) return catalog.localities;
    return (catalog?.areas || []).map((id) => ({ _id: id, name: id, city: "" }));
  }, [catalog]);

  const [form, setForm] = useState(() => buildInitialForm(w, d, allLocalities));

  useEffect(() => {
    setForm(buildInitialForm(w, d, allLocalities));
  }, [w?._id, w?.revision, w?.editedAt]);

  useEffect(() => {
    if (!form.city && form.area && allLocalities.length) {
      const matched = allLocalities.find((l) => l._id === form.area);
      if (matched?.city) {
        setForm((prev) => (prev.city ? prev : { ...prev, city: matched.city }));
      }
    }
  }, [allLocalities, form.city, form.area]);

  const [files, setFiles] = useState({
    document: "",
    profilePhoto: "",
    addressProof: "",
    certificates: [],
  });
  const [typedFiles, setTypedFiles] = useState({
    panCard: null,
    aadhaarFront: null,
    aadhaarBack: null,
    altIdentity: null,
    addressProof: null,
    profilePhoto: null,
    certificates: [],
    liveSelfie: "",
    selfieCaptureMode: "",
    addressProofType: w.addressProofType || "Driving Licence",
    altIdentityType: w.altIdentityType || "Driving Licence",
  });
  const [removed, setRemoved] = useState([]);
  const [localError, setLocalError] = useState("");
  const [saving, setSaving] = useState(false);

  const areaOptions = useMemo(() => {
    if (!form.city) return allLocalities;
    const filtered = allLocalities.filter((l) => l.city === form.city);
    if (filtered.length) return filtered;
    const cityAreas = cities.find((c) => c._id === form.city)?.areas || [];
    if (cityAreas.length) {
      return cityAreas.map((id) => allLocalities.find((l) => l._id === id) || { _id: id, name: id, city: form.city });
    }
    return allLocalities;
  }, [form.city, cities, allLocalities]);

  const parsedCenter = useMemo(() => {
    if (form.lng === "" || form.lat === "") return null;
    const lng = Number(form.lng);
    const lat = Number(form.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    return [lng, lat];
  }, [form.lng, form.lat]);

  async function handleFileSelect(field, fileList) {
    setLocalError("");
    try {
      if (field === "certificates") {
        const list = [];
        for (const f of [...fileList].slice(0, 5)) {
          list.push(await readImageFile(f));
        }
        setFiles((prev) => ({ ...prev, certificates: list }));
      } else {
        const b64 = await readImageFile(fileList[0]);
        setFiles((prev) => ({ ...prev, [field]: b64 }));
        if (b64) {
          setRemoved((prev) => prev.filter((x) => x !== field && x !== (field === "profilePhoto" ? "profile" : field === "addressProof" ? "address" : "")));
        }
      }
    } catch (err) {
      setLocalError(err.message);
    }
  }

  function markRemoved(token) {
    setRemoved((prev) => (prev.includes(token) ? prev : [...prev, token]));
  }

  function detectCurrentLocation() {
    setLocalError("");
    if (!navigator.geolocation) {
      setLocalError("Browser geolocation is unavailable.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setForm((prev) => ({
          ...prev,
          lat: Number(coords.latitude).toFixed(6),
          lng: Number(coords.longitude).toFixed(6),
        }));
      },
      () => setLocalError("Location permission denied or unavailable."),
    );
  }

  async function handleSave(e) {
    e.preventDefault();
    setLocalError("");
    if (form.name.trim().length < 2) return setLocalError("Enter a valid full name.");
    if (!isPhone(form.phone)) return setLocalError(PHONE_ERROR);
    if (!form.area.trim()) return setLocalError("Select a locality.");
    const latStr = String(form.lat ?? "").trim();
    const lngStr = String(form.lng ?? "").trim();
    if ((latStr !== "") !== (lngStr !== "")) {
      return setLocalError("Enter both latitude and longitude.");
    }
    let latNum = null;
    let lngNum = null;
    if (latStr !== "" && lngStr !== "") {
      latNum = Number(latStr);
      lngNum = Number(lngStr);
      if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90) {
        return setLocalError("Latitude must be between -90 and 90.");
      }
      if (!Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
        return setLocalError("Longitude must be between -180 and 180.");
      }
    }
    if (!isTyped && !activeIdentity && !files.document) {
      return setLocalError("Identity Proof is mandatory.");
    }
    if (isTyped) {
      if (!activePanDocs.length && !typedFiles.panCard) return setLocalError("PAN Card is mandatory.");
      if (w.aadhaarAlternative) {
        if (!activeAltIdDocs.length && !typedFiles.altIdentity) return setLocalError("Alternative Identity Document is mandatory.");
      } else if (!activeAadhaarFrontDocs.length && !typedFiles.aadhaarFront) {
        return setLocalError("Aadhaar Card (Front) is mandatory.");
      }
      if (!activeAddressDocs.length && !typedFiles.addressProof) return setLocalError("Address Proof is mandatory.");
      if (!activeSelfieDoc && !typedFiles.liveSelfie) return setLocalError("Live Selfie is mandatory.");
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        name: form.name.trim(),
        phone: form.phone,
        email: form.email.trim(),
        city: form.city.trim(),
        area: form.area.trim(),
        address: form.address.trim(),
        experience: form.experience.trim(),
        qualifications: form.qualifications.trim(),
        preferredAreas: [...new Set([form.area.trim(), ...form.preferredAreas].filter(Boolean))],
        document: files.document,
        profilePhoto: typedFiles.profilePhoto?.base64 || files.profilePhoto,
        addressProof: typedFiles.addressProof?.base64 || files.addressProof,
        addressProofType: typedFiles.addressProofType || w.addressProofType || "",
        panCard: typedFiles.panCard?.base64 || "",
        aadhaarFront: typedFiles.aadhaarFront?.base64 || "",
        aadhaarBack: typedFiles.aadhaarBack?.base64 || "",
        altIdentity: typedFiles.altIdentity?.base64 || "",
        altIdentityType: typedFiles.altIdentityType || w.altIdentityType || "",
        liveSelfie: typedFiles.liveSelfie || "",
        selfieCaptureMode: typedFiles.selfieCaptureMode || "",
        certificates: typedFiles.certificates.length
          ? typedFiles.certificates.map((c) => c.base64)
          : files.certificates,
        removeDocuments: removed,
      };
      if (latNum !== null && lngNum !== null) {
        payload.lat = latNum;
        payload.lng = lngNum;
      } else {
        delete payload.lat;
        delete payload.lng;
      }
      const ok = await send(
        "worker/application",
        payload,
        undefined,
        (errMsg) => setLocalError(errMsg),
      );
      if (ok) {
        onSaved?.("Application changes saved and synced.");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <h2>{t("Edit Worker Application")}</h2>
      {localError && <p role="alert" className="text-red-600 font-medium">{localError}</p>}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label>
          {t("Full name")}
          <input required minLength={2} maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label>
          {t("Mobile number")}
          <PhoneNumberInput required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        </label>
        <label>
          {t("Email address")}
          <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </label>
        <label>
          {t("Years of experience")}
          <input value={form.experience} onChange={(e) => setForm({ ...form, experience: e.target.value })} />
        </label>
        <label>
          {t("Qualifications")}
          <input maxLength={300} value={form.qualifications} onChange={(e) => setForm({ ...form, qualifications: e.target.value })} />
        </label>
        {!!cities.length && (
          <label>
            {t("City")}
            <select
              aria-label={t("Edit City")}
              value={form.city}
              onChange={(e) => {
                const nextCity = e.target.value;
                const cityLocs = nextCity
                  ? allLocalities.filter((l) => l.city === nextCity)
                  : allLocalities;
                const cityAreaIds = cityLocs.map((l) => l._id);
                const nextArea = cityAreaIds.includes(form.area) ? form.area : cityAreaIds[0] || "";
                setForm((prev) => {
                  const nextPrefs = prev.preferredAreas
                    .filter((x) => x !== prev.area)
                    .concat(nextArea ? [nextArea] : []);
                  return {
                    ...prev,
                    city: nextCity,
                    area: nextArea,
                    preferredAreas: [...new Set(nextPrefs)],
                  };
                });
              }}
            >
              <option value="">{t("All cities")}</option>
              {cities.map((c) => (
                <option key={c._id} value={c._id}>{c.name}</option>
              ))}
            </select>
          </label>
        )}
        <label>
          {t("Locality")}
          <select
            required
            aria-label={t("Edit Locality")}
            value={form.area}
            onChange={(e) => {
              const nextArea = e.target.value;
              const matchedLoc = allLocalities.find((l) => l._id === nextArea);
              setForm((prev) => {
                const nextPrefs = prev.preferredAreas
                  .filter((x) => x !== prev.area)
                  .concat(nextArea ? [nextArea] : []);
                return {
                  ...prev,
                  area: nextArea,
                  city: prev.city || matchedLoc?.city || "",
                  preferredAreas: [...new Set(nextPrefs)],
                };
              });
            }}
          >
            {areaOptions.map((loc) => (
              <option key={loc._id} value={loc._id}>{loc.name || loc._id}</option>
            ))}
          </select>
        </label>
      </div>

      <label>
        {t("Residential address")}
        <input aria-label={t("Residential address")} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
      </label>

      <div className="border rounded p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>{t("Location Coordinates")}</strong>
          <button type="button" className="text-sm underline" onClick={detectCurrentLocation}>
            {t("Use current GPS location")}
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label>
            {t("Latitude")}
            <input
              type="number"
              step="any"
              min="-90"
              max="90"
              aria-label={t("Latitude")}
              placeholder="e.g. 17.4486"
              value={form.lat}
              onChange={(e) => setForm({ ...form, lat: e.target.value })}
            />
          </label>
          <label>
            {t("Longitude")}
            <input
              type="number"
              step="any"
              min="-180"
              max="180"
              aria-label={t("Longitude")}
              placeholder="e.g. 78.3908"
              value={form.lng}
              onChange={(e) => setForm({ ...form, lng: e.target.value })}
            />
          </label>
        </div>
        <MapView
          center={parsedCenter}
          pick={(lng, lat) => setForm((prev) => ({ ...prev, lng: String(lng), lat: String(lat) }))}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label>
          {t("Primary profession")}
          <select required value={form.service} onChange={(e) => setForm({ ...form, service: e.target.value })}>
            {(catalog?.professions || []).filter((s) => s.kind !== "skill" || s._id === form.service).map((s) => (
              <option key={s._id} value={s._id}>{s._id}</option>
            ))}
          </select>
        </label>
        <label>
          {t("Additional professions")}
          <select
            multiple
            value={form.additionalServices}
            onChange={(e) => setForm({ ...form, additionalServices: [...e.target.selectedOptions].map((o) => o.value) })}
          >
            {(catalog?.professions || []).filter((s) => s._id !== form.service).map((s) => (
              <option key={s._id} value={s._id}>{s._id}</option>
            ))}
          </select>
        </label>
        <label>
          {t("Preferred service areas")}
          <select
            multiple
            aria-label={t("Preferred service areas")}
            value={form.preferredAreas}
            onChange={(e) => setForm({ ...form, preferredAreas: [...e.target.selectedOptions].map((o) => o.value) })}
          >
            {allLocalities.map((loc) => (
              <option key={loc._id} value={loc._id}>{loc.name || loc._id}{loc.city ? ` (${loc.city})` : ""}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="space-y-3 border-t pt-3">
        <h3>{t("Uploaded Documents (")}{docStatus})</h3>

        {isTyped ? (
          <>
            <DocumentUploadField
              label="PAN Card"
              ariaLabel="Replace PAN Card"
              required
              maxBytes={maxDocBytes}
              existingDocs={activePanDocs}
              value={typedFiles.panCard}
              onChange={(v) => setTypedFiles((p) => ({ ...p, panCard: v }))}
            />
            {!w.aadhaarAlternative ? (
              <>
                <DocumentUploadField
                  label="Aadhaar Card (Front)"
                  ariaLabel="Replace Aadhaar Front"
                  required
                  maxBytes={maxDocBytes}
                  existingDocs={activeAadhaarFrontDocs}
                  value={typedFiles.aadhaarFront}
                  onChange={(v) => setTypedFiles((p) => ({ ...p, aadhaarFront: v }))}
                />
                <DocumentUploadField
                  label="Aadhaar Card (Back)"
                  ariaLabel="Replace Aadhaar Back"
                  maxBytes={maxDocBytes}
                  existingDocs={activeAadhaarBackDocs}
                  removedIds={removed}
                  onRemoveExisting={(doc) => markRemoved(doc._id)}
                  value={typedFiles.aadhaarBack}
                  onChange={(v) => setTypedFiles((p) => ({ ...p, aadhaarBack: v }))}
                />
              </>
            ) : (
              <DocumentUploadField
                label="Alternative Government ID"
                ariaLabel="Replace Alternative ID"
                required
                maxBytes={maxDocBytes}
                subtypeOptions={["Driving Licence", "Voter ID", "Passport"]}
                subtypeValue={typedFiles.altIdentityType}
                onSubtypeChange={(val) => setTypedFiles((p) => ({ ...p, altIdentityType: val }))}
                existingDocs={activeAltIdDocs}
                value={typedFiles.altIdentity}
                onChange={(v) => setTypedFiles((p) => ({ ...p, altIdentity: v }))}
              />
            )}
            <DocumentUploadField
              label="Address Proof"
              ariaLabel="Replace Address Proof"
              required
              maxBytes={maxDocBytes}
              subtypeOptions={["Driving Licence", "Voter ID", "Utility Bill", "Passport", "Other"]}
              subtypeValue={typedFiles.addressProofType}
              onSubtypeChange={(val) => setTypedFiles((p) => ({ ...p, addressProofType: val }))}
              existingDocs={activeAddressDocs}
              value={typedFiles.addressProof}
              onChange={(v) => setTypedFiles((p) => ({ ...p, addressProof: v }))}
            />
            <DocumentUploadField
              label="Business or Professional Licences"
              ariaLabel="Upload Licences"
              multiple
              maxBytes={maxDocBytes}
              existingDocs={activeCerts}
              removedIds={removed}
              onRemoveExisting={(doc) => markRemoved("certificate:" + doc._id)}
              values={typedFiles.certificates}
              onChangeMultiple={(list) => setTypedFiles((p) => ({ ...p, certificates: list }))}
            />
            <DocumentUploadField
              label="Profile Photograph"
              ariaLabel="Replace Profile Photograph"
              maxBytes={maxDocBytes}
              existingDocs={activeProfile ? [activeProfile] : []}
              removedIds={removed}
              onRemoveExisting={() => markRemoved("profilePhoto")}
              value={typedFiles.profilePhoto}
              onChange={(v) => setTypedFiles((p) => ({ ...p, profilePhoto: v }))}
            />
            <LiveSelfieCapture
              required
              existingDoc={activeSelfieDoc}
              value={typedFiles.liveSelfie}
              onChange={(b64, mode) =>
                setTypedFiles((p) => ({ ...p, liveSelfie: b64, selfieCaptureMode: mode }))
              }
            />
          </>
        ) : (
          <>
            <div className="border rounded p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{t("Identity Proof (Mandatory)")}</strong>
                <small>{activeIdentity ? t("Uploaded {{date}} ({{format}}), {{status}}", { date: new Date(activeIdentity.uploaded * 1000).toLocaleString(), format: activeIdentity.format, status: t(docStatus) }) : t("Missing")}</small>
              </div>
              {activeIdentity && <DocumentPreviewButton isPrimaryIdentity workerId={w._id} />}
              <label className="block text-sm">
                {t("Replace Identity Proof")}
                <input type="file" aria-label={t("Replace Identity Proof")} accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg" onChange={(e) => handleFileSelect("document", e.target.files)} />
              </label>
              {files.document && <small className="text-green-700 block">{t("New identity proof staged for save.")}</small>}
            </div>

            <div className="border rounded p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{t("Profile Photograph (Optional)")}</strong>
                <small>{activeProfile && !removed.includes("profilePhoto") ? t("Uploaded {{date}} ({{format}}), {{status}}", { date: new Date(activeProfile.uploaded * 1000).toLocaleString(), format: activeProfile.format, status: t(docStatus) }) : t("Not uploaded")}</small>
              </div>
              {activeProfile && !removed.includes("profilePhoto") && (
                <div className="flex flex-wrap gap-3 items-center">
                  <DocumentPreviewButton doc={activeProfile} docId={activeProfile._id} workerId={w._id} />
                  <button type="button" className="text-sm underline text-red-700" onClick={() => markRemoved("profilePhoto")}>
                    {t("Remove profile photograph")}
                  </button>
                </div>
              )}
              <label className="block text-sm">
                {activeProfile ? t("Replace Profile Photograph") : t("Upload missing Profile Photograph")}
                <input type="file" aria-label={t("Profile Photograph File")} accept="image/png,image/jpeg" onChange={(e) => handleFileSelect("profilePhoto", e.target.files)} />
              </label>
              {files.profilePhoto && <small className="text-green-700 block">{t("New profile photograph staged.")}</small>}
            </div>

            <div className="border rounded p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{t("Address Proof (Optional)")}</strong>
                <small>{activeAddressDocs[0] && !removed.includes("addressProof") ? t("Uploaded {{date}} ({{format}}), {{status}}", { date: new Date(activeAddressDocs[0].uploaded * 1000).toLocaleString(), format: activeAddressDocs[0].format, status: t(docStatus) }) : t("Not uploaded")}</small>
              </div>
              {activeAddressDocs[0] && !removed.includes("addressProof") && (
                <div className="flex flex-wrap gap-3 items-center">
                  <DocumentPreviewButton doc={activeAddressDocs[0]} docId={activeAddressDocs[0]._id} workerId={w._id} />
                  <button type="button" className="text-sm underline text-red-700" onClick={() => markRemoved("addressProof")}>
                    {t("Remove address proof")}
                  </button>
                </div>
              )}
              <label className="block text-sm">
                {activeAddressDocs[0] ? t("Replace Address Proof") : t("Upload missing Address Proof")}
                <input type="file" aria-label={t("Address Proof File")} accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg" onChange={(e) => handleFileSelect("addressProof", e.target.files)} />
              </label>
              {files.addressProof && <small className="text-green-700 block">{t("New address proof staged.")}</small>}
            </div>

            <div className="border rounded p-3 space-y-2">
              <strong>{t("Professional Certificates (Optional)")}</strong>
              {activeCerts.filter((c) => !removed.includes("certificate:" + c._id)).map((c) => (
                <div key={c._id} className="flex flex-wrap gap-3 items-center text-sm">
                  <span>{c.label}, {new Date(c.uploaded * 1000).toLocaleString()} ({c.format})</span>
                  <DocumentPreviewButton doc={c} docId={c._id} workerId={w._id} />
                  <button type="button" className="underline text-red-700" onClick={() => markRemoved("certificate:" + c._id)}>
                    {t("Remove")}
                  </button>
                </div>
              ))}
              <label className="block text-sm">
                {t("Upload certificate(s)")}
                <input type="file" multiple aria-label={t("Certificates File")} accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg" onChange={(e) => handleFileSelect("certificates", e.target.files)} />
              </label>
              {!!files.certificates.length && <small className="text-green-700 block">{files.certificates.length}{" "}{t("new certificate(s) staged.")}</small>}
            </div>
          </>
        )}

        {!!archivedDocs.length && (
          <details>
            <summary>{t("Previous document versions (")}{archivedDocs.length})</summary>
            {archivedDocs.map((a) => (
              <div key={a._id} className="text-sm flex flex-wrap gap-2 items-center py-1">
                <span>{a.label}{t(", uploaded")}{" "}{new Date(a.uploaded * 1000).toLocaleString()}{t(", archived")}</span>
                <DocumentPreviewButton doc={a} docId={a._id} workerId={w._id} />
              </div>
            ))}
          </details>
        )}
      </div>

      {w.application === "Correction" && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="w-auto"
            checked={form.resubmit}
            onChange={(e) => setForm({ ...form, resubmit: e.target.checked })}
          />
          {t("Resubmit application for agent review")}
        </label>
      )}

      <div className="flex flex-wrap gap-3">
        <B disabled={saving}>{saving ? "Saving..." : "Save Changes"}</B>
        <button type="button" onClick={onCancel} disabled={saving}>{t("Cancel")}</button>
      </div>
    </form>
  );
}
