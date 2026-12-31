// The profile of every role: what is stored about the person is shown first and changed in windows of its own.
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, Camera, ChevronRight, CircleAlert, Files, IdCard, KeyRound, Languages, LogOut, MapPinned, Monitor, Moon, Pencil, ShieldCheck, Smartphone, Sun, SunMoon } from "lucide-react";
import { api } from "../services/api";
import { usePhoto } from "../services/photo";
import { LANGUAGES } from "../locales";
import { usePreferencesStore } from "../stores/preferences";
import { useChoice } from "../stores/choice";
import { useUI } from "../stores/ui";
import { send } from "../services/app";
import { forgetPlace } from "../stores/choice";
import PhoneNumberInput from "./PhoneNumberInput";
import { PasswordForm } from "./Workspace";
import NotificationSwitch from "./NotificationSettings";
import { StoredFiles, WorkerDocuments, workerDocuments } from "./admin/Documents";
import { simpleStatus } from "./admin/Verification";
import { Avatar, Dialog, InformationTile, Section, Status } from "./admin/ui";
import { useMarker } from "./site/useMarker";
import CustomerAddresses from "./addresses/CustomerAddresses";

const THEMES = [["light", "Light", Sun], ["dark", "Dark", Moon], ["system", "System", Monitor]];

function Card({ icon: Icon, title, tone, action, children, ...props }) {
  const { t } = useTranslation();
  return (
    <section className="acc-card" data-tone={tone} {...props}>
      <div className="acc-title"><span aria-hidden="true"><Icon size={17} /></span><h2>{t(title)}</h2>{action}</div>
      {children}
    </section>
  );
}

function Segments({ label, options, value, onChange }) {
  const { t } = useTranslation();
  const list = useRef(null);
  const marker = useMarker(list, [value, t("Light")]);
  return (
    <div className="seg" ref={list} role="group" aria-label={t(label)}>
      <i style={marker} aria-hidden="true" />
      {options.map(([k, text, Icon]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}>{Icon && <Icon size={15} aria-hidden="true" />} {t(text)}</button>
      ))}
    </div>
  );
}

function Photo({ user, onFiles, size = 72 }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const url = usePhoto(user._id);
  const input = useRef(null);
  const [state, setState] = useState("");
  async function save(file) {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return setState("Choose a JPG, PNG or WebP photo.");
    setState("busy");
    try {
      const image = await small(file);
      await api.post("/files/profile/" + user._id, { image });
      await client.invalidateQueries({ queryKey: ["photo", user._id] });
      setState("");
      useUI.getState().update({ notice: "Profile photo saved." });
    } catch (e) {
      const detail = e.response?.data?.detail;
      setState(typeof detail === "string" && detail !== "Action unavailable" ? detail : "The photo could not be saved. Try again.");
    }
  }
  return (
    <div className="acc-photo">
      <button type="button" aria-label={t(url ? "Change profile photo" : "Add profile photo")} title={t(url ? "Change profile photo" : "Add profile photo")} disabled={state === "busy"} aria-busy={state === "busy"} onClick={() => input.current.click()}>
        <Avatar name={user.name || user.username} photo={url} size={size} />
        <i aria-hidden="true"><Camera size={13} /></i>
      </button>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => (save(e.target.files[0]), (e.target.value = ""))} />
      {state && state !== "busy" && <p role="alert">{t(state)}</p>}
      {url && <button type="button" className="ef-link" onClick={onFiles}><Files size={13} aria-hidden="true" /> {t("My files")}</button>}
    </div>
  );
}
/** The photo at the size it is shown, so that one straight from a phone's camera is not too large to store. */
async function small(file) {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 640 / Math.max(picture.width, picture.height));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(picture.width * scale)), height: Math.max(1, Math.round(picture.height * scale)) });
  const pen = canvas.getContext("2d");
  pen.fillStyle = "#ffffff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.88).split(",")[1];
}

function EditProfile({ user, w, send, onClose }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({ phone: user.phone || "", email: user.email || "", ...(w && { city: w.city || "", experience: w.experience || "", address: w.address || "" }) });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await new Promise((done, failed) => send("profile", form, done, (m) => failed(new Error(m))));
      useUI.getState().update({ notice: "Profile saved.", error: "" });
      onClose();
    } catch (x) {
      setError(x.message || "Could not save profile.");
      setSaving(false);
    }
  }
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      icon={Pencil}
      title={t("Edit profile")}
      subtitle={t("Contact details associated with your account.")}
      footer={
        <>
          <button type="button" className="ef-btn ef-btn-secondary" onClick={onClose}>{t("Cancel")}</button>
          <button type="submit" form="edit-profile" className="ef-btn ef-btn-primary" disabled={saving}>{t(saving ? "Saving…" : "Save changes")}</button>
        </>
      }
    >
      <form id="edit-profile" className="ef-form-grid" onSubmit={submit}>
        <label className="ef-label">{t("Full name")}<input value={user.name || ""} disabled /></label>
        <label className="ef-label">{t("Username")}<input value={user.username || ""} disabled /></label>
        <label className="ef-label"><span className="ef-label-row">{t("Mobile number")} {Boolean(user.phone) && <span className="ef-req" aria-hidden="true">*</span>}</span><PhoneNumberInput name="phone" required={Boolean(user.phone)} value={form.phone} onChange={set("phone")} /></label>
        <label className="ef-label"><span className="ef-label-row">{t("Email address")} {Boolean(user.email) && <span className="ef-req" aria-hidden="true">*</span>}</span><input name="email" type="email" autoComplete="email" maxLength={254} required={Boolean(user.email)} value={form.email} onChange={set("email")} /></label>
        {w && (
          <>
            <label className="ef-label">{t("City")}<input name="city" value={form.city} onChange={set("city")} /></label>
            <label className="ef-label">{t("Years of experience")}<input name="experience" value={form.experience} onChange={set("experience")} /></label>
            <label className="ef-label ef-span">{t("Residential address")}<input name="address" value={form.address} onChange={set("address")} /></label>
          </>
        )}
        <p className="ef-muted ef-span">{t("Your name and username cannot be changed here.")}</p>
        {error && <p className="ef-note ef-span" data-tone="danger" role="alert">{t(error)}</p>}
      </form>
    </Dialog>
  );
}

import { formatAddress } from "./addresses/AddressForm";

const ROLE = { admin: "Administrator", agent: "Verification Agent", worker: "Service Worker", customer: "Customer" };

/** `tabs` stand below the name; `children` are the section they lead to, in place of the personal details. */
export default function CustomerProfile({ d, catalog, send, Mobile, tabs, children }) {
  const { t } = useTranslation();
  const u = d.user;
  const isCustomer = u.role === "customer";
  const w = u.role === "worker" ? d.workers?.[0] : null;
  const { hash } = useLocation();
  const nav = useNavigate();
  const [open, setOpen] = useState("");
  const { theme, setTheme, lang, setLanguage } = usePreferencesStore();
  const { activeAddress } = useChoice();
  const close = () => setOpen("");
  useEffect(() => {
    if (hash === "#security") setOpen("password");
    else if (hash === "#preferences") document.getElementById("preferences")?.scrollIntoView({ block: "center" });
    if (hash) nav(`/${u.slug}/Profile`, { replace: true });
  }, [hash]);

  const verified = <Status value={u.mobileVerified ? "Mobile verified" : "Mobile not verified"} label={t(u.mobileVerified ? "Mobile verified" : "Mobile not verified")} tone={u.mobileVerified ? "success" : "warning"} />;
  const facts = [["Full name", u.name], ["Username", u.username && "@" + u.username], ["Mobile number", u.phone], ["Email address", u.email]];

  const addresses = d.addresses || [];
  const selectedId = activeAddress?.userId === u._id ? activeAddress?.addressId : null;
  const selectedAddr = (selectedId && addresses.find((a) => a._id === selectedId)) || (addresses.length === 1 ? addresses[0] : null);

  return (
    <div className={isCustomer ? "acc ef-cust-acc" : "acc"}>
      <section className="acc-head">
        <Photo user={u} onFiles={() => setOpen("files")} size={isCustomer ? 60 : 72} />
        <div className="acc-who">
          <h1>{u.name || u.username}</h1>
          <p><span>@{u.username}</span><span>{t(u.super ? "Super Admin" : ROLE[u.role])}</span>{verified}{w && <Status value={simpleStatus(w, d.application)} />}</p>
        </div>
        <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" onClick={() => setOpen("edit")}><Pencil size={14} aria-hidden="true" /> {t("Edit profile")}</button>
      </section>
      {tabs}
      {children || (
        isCustomer ? (
          <>
            <div className="ef-prof-grid">
              <Card icon={IdCard} title="Personal information" tone="lavender">
                <dl className="acc-facts">
                  {facts.map(([k, v]) => (
                    <InformationTile
                      key={k}
                      label={k}
                      value={v}
                      missing={k === "Mobile number" || k === "Email address" ? "Not provided (optional)" : "Not provided"}
                      className="acc-fact"
                    />
                  ))}
                </dl>
              </Card>

              <Card icon={ShieldCheck} title="Account security" tone="steel" id="security">
                <div className="acc-row">
                  <span>
                    <b><KeyRound size={15} aria-hidden="true" /> {t("Password")}</b>
                    <small>{t("Changing your password signs you out.")}</small>
                  </span>
                  <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setOpen("password")}>{t("Change password")}</button>
                </div>
                <div className="acc-row">
                  <span>
                    <b><Smartphone size={15} aria-hidden="true" /> {t("Mobile verification")}</b>
                    <small>{u.phone || t("Add mobile number in Edit profile")}</small>
                  </span>
                  {!u.phone ? (
                    <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setOpen("edit")}>{t("Add mobile")}</button>
                  ) : u.mobileVerified ? (
                    verified
                  ) : (
                    <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setOpen("mobile")}>
                      <CircleAlert size={14} aria-hidden="true" /> {t("Verify mobile")}
                    </button>
                  )}
                </div>
              </Card>
            </div>

            <div className="ef-prof-grid" id="preferences">
              <Card icon={SunMoon} title="Appearance" tone="sage">
                <div className="ef-pref-card-body">
                  <Segments label="Appearance" options={THEMES} value={theme} onChange={setTheme} />
                </div>
              </Card>

              <Card icon={Languages} title="Language" tone="lavender">
                <div className="ef-pref-card-body">
                  <Segments label="Language" options={LANGUAGES} value={lang} onChange={setLanguage} />
                </div>
              </Card>
            </div>

            <Link to="/customer/Addresses" className="acc-card ef-prof-shortcut" aria-label={t("Saved Addresses")}>
              <span className="ef-prof-shortcut-icon" aria-hidden="true">
                <MapPinned size={18} />
              </span>
              <span className="ef-prof-shortcut-main">
                <span className="ef-prof-shortcut-head">
                  <b>{t("Saved Addresses")}</b>
                  <span className="ef-prof-count">{addresses.length ? t("{{n}} saved", { n: addresses.length }) : t("No saved addresses yet.")}</span>
                </span>
                <small className="ef-muted">
                  {selectedAddr
                    ? `${t(selectedAddr.label || "Home")} · ${formatAddress(selectedAddr)}`
                    : addresses.length
                      ? t("Select or manage your saved service addresses.")
                      : t("No active service location selected")}
                </small>
              </span>
              <span className="ef-prof-shortcut-cta">
                {t("Manage addresses")} <ChevronRight size={16} aria-hidden="true" />
              </span>
            </Link>

            <section className="acc-card ef-prof-logout" aria-label={t("Sign out")}>
              <div className="ef-prof-logout-info">
                <span className="ef-prof-logout-icon" aria-hidden="true"><LogOut size={16} /></span>
                <div>
                  <b>{t("Sign out")}</b>
                  <small className="ef-muted">{t("End your session on this device.")}</small>
                </div>
              </div>
              <button
                type="button"
                className="ef-btn ef-btn-danger-outline ef-btn-sm"
                onClick={() => send("logout", {}, () => (forgetPlace(), nav("/services", { replace: true })))}
              >
                <LogOut size={14} aria-hidden="true" /> {t("Sign out")}
              </button>
            </section>
          </>
        ) : (
          <>
            <div className="acc-grid">
              <div>
                <Card icon={IdCard} title="Personal information" tone="lavender">
                  <dl className="acc-facts">{facts.map(([k, v]) => <InformationTile key={k} label={k} value={v} className="acc-fact" />)}</dl>
                </Card>
                {w && (
                  <Card icon={MapPinned} title="Address" tone="steel">
                    <dl className="acc-facts">{[["City", w.city], ["Residential address", w.address]].map(([k, v]) => <InformationTile key={k} label={k} value={v} className="acc-fact" />)}</dl>
                  </Card>
                )}
                {w && <Card icon={Bell} title="Notifications" tone="sage"><NotificationSwitch user={u} /></Card>}
              </div>
              <div>
                <Card icon={SunMoon} title="Appearance and Language" tone="sage" id="preferences">
                  <div className="acc-row"><b>{t("Appearance")}</b><Segments label="Appearance" options={THEMES} value={theme} onChange={setTheme} /></div>
                  <div className="acc-row"><b><Languages size={15} aria-hidden="true" /> {t("Language")}</b><Segments label="Language" options={LANGUAGES} value={lang} onChange={setLanguage} /></div>
                </Card>
                <Card icon={ShieldCheck} title="Account security" tone="lavender" id="security">
                  <div className="acc-row">
                    <span><b><KeyRound size={15} aria-hidden="true" /> {t("Password")}</b><small>{t("Changing your password signs you out.")}</small></span>
                    <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setOpen("password")}>{t("Change password")}</button>
                  </div>
                  <div className="acc-row">
                    <span><b><Smartphone size={15} aria-hidden="true" /> {t("Mobile verification")}</b><small>{u.phone || t("Not provided")}</small></span>
                    {u.mobileVerified || !u.phone ? verified : <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setOpen("mobile")}><CircleAlert size={14} aria-hidden="true" /> {t("Verify mobile")}</button>}
                  </div>
                </Card>
              </div>
            </div>
            {w && <Section icon={Files} title="My documents" className="wk-docs-panel"><WorkerDocuments w={w} docs={workerDocuments(w, d.workerDocs, d.application)} uploads={["profile", "address", "certificate"]} /></Section>}
          </>
        )
      )}
      {open === "edit" && <EditProfile user={u} w={w} send={send} onClose={close} />}
      {open === "password" && (
        <Dialog open onClose={close} size="md" icon={KeyRound} title={t("Change password")} subtitle={t("Changing your password signs you out.")}><div className="acc-form"><PasswordForm /></div></Dialog>
      )}
      {open === "mobile" && (
        <Dialog open onClose={close} size="md" icon={Smartphone} title={t("Verify mobile")}><div className="ef-legacy acc-form"><Mobile phone={u.phone} /></div></Dialog>
      )}
      {open === "files" && (
        <Dialog open onClose={close} size="lg" icon={Files} title={t("My files")}><StoredFiles kind="profile" id={u._id} title="Profile photos" /></Dialog>
      )}
    </div>
  );
}
