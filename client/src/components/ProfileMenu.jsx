import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CalendarCheck, ChevronDown, CircleHelp, KeyRound, Languages, LogIn, LogOut, MapPin, Palette, Settings, UserRound } from "lucide-react";
import { LANGUAGES } from "../locales";
import { usePreferencesStore } from "../stores/preferences";
import { usePhoto } from "../services/photo";

function getInitials(name = "") {
  return (
    String(name)
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((x) => x[0]?.toUpperCase() || "")
      .join("") || "U"
  );
}

const CUSTOMER_LINKS = [
  ["/customer/Bookings", CalendarCheck, "My Bookings"],
  ["/customer/Addresses", MapPin, "Saved Addresses"],
  ["/customer/Profile#preferences", Settings, "Settings"],
];

/** Language and theme, changed in place. */
function Preferences() {
  const { t } = useTranslation();
  const { lang, setLanguage, theme, setTheme } = usePreferencesStore();
  return (
    <>
      <div className="ef-pref-row">
        <span className="ef-pref-label">
          <Languages size={16} aria-hidden="true" />
          <span>{t("Language")}</span>
        </span>
        <select
          className="ef-pref-select"
          aria-label={t("Language")}
          value={lang}
          onChange={(e) => setLanguage(e.target.value)}
        >
          {LANGUAGES.map(([code, name]) => (
            <option key={code} value={code} lang={code.startsWith("te") ? code : undefined}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <div className="ef-pref-row" role="group" aria-label={t("Theme")}>
        <span className="ef-pref-label">
          <Palette size={16} aria-hidden="true" />
          <span>{t("Theme")}</span>
        </span>
        <div className="ef-pref-pills">
          {[["light", "Light"], ["dark", "Dark"]].map(([code, name]) => (
            <button
              key={code}
              type="button"
              aria-pressed={theme === code}
              className={"ef-sub-pill" + (theme === code ? " is-active" : "")}
              onClick={() => setTheme(code)}
            >
              {t(name)}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** `short` is the Customer's menu. `box` draws the button as a navigation box, and `onSignIn` replaces the account's own entries for a visitor. */
export default function ProfileMenu({ user = {}, roleLabel, links = [], short, box, onSignIn, onSignOut }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState(null); // "lang" | null
  const photoUrl = usePhoto(user._id);
  const wrapRef = useRef(null);
  const menuRef = useRef(null);
  const triggerRef = useRef(null);

  const lang = usePreferencesStore((s) => s.lang);
  const setLanguage = usePreferencesStore((s) => s.setLanguage);

  const role = user.slug || user.role || "customer";
  const displayRole =
    roleLabel ||
    {
      "super-admin": t("Super Admin"),
      admin: t("Administrator"),
      agent: t("Verification Agent"),
      worker: t("Service Worker"),
      customer: t("Customer"),
    }[role] ||
    role;

  useEffect(() => {
    if (!open) {
      setSub(null);
      return;
    }
    const onDown = (e) => {
      if (!wrapRef.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (!menuRef.current) return;
      const items = [...menuRef.current.querySelectorAll('[role="menuitem"]')];
      if (!items.length) return;
      const idx = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        items[(idx + 1) % items.length]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length]?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        items[0]?.focus();
      } else if (e.key === "End") {
        e.preventDefault();
        items[items.length - 1]?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const go = (path) => {
    setOpen(false);
    nav(path);
  };

  const avatarNode = photoUrl ? (
    <img src={photoUrl} alt="" className="ef-avatar-img" />
  ) : (
    getInitials(user.name)
  );

  return (
    <div className="ef-profile-menu" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className={box ? "shop-box" : "ef-avatar-trigger"}
        {...(box ? { "data-kind": "profile", "data-here": box.here || undefined } : { "aria-label": t("Account menu") })}
        aria-haspopup="menu"
        aria-expanded={open}
        title={user.name || t("Profile")}
        disabled={box?.wait}
        onClick={() => setOpen((v) => !v)}
      >
        {box ? <><UserRound size={18} aria-hidden="true" /> <span>{t("Profile")}</span></> : <span className="ef-avatar-circle" aria-hidden="true">
          {avatarNode}
        </span>}
        {short && !box && <><span className="ef-avatar-name">{user.name || user.username}</span><ChevronDown size={16} className={"ef-dropdown-chevron" + (open ? " is-open" : "")} aria-hidden="true" /></>}
      </button>

      {open && (
        <div className="ef-account-dropdown" role="menu" aria-label={t("Account menu")} ref={menuRef}>
          {onSignIn ? (
            <button type="button" role="menuitem" className="ef-dropdown-item" onClick={() => (setOpen(false), onSignIn())}>
              <LogIn size={16} aria-hidden="true" />
              <span>{t("Sign In / Register")}</span>
            </button>
          ) : (<>
          <div className="ef-account-summary">
            <span className="ef-avatar-circle ef-avatar-lg" aria-hidden="true">
              {avatarNode}
            </span>
            <div className="ef-account-meta">
              <b>{user.name || user.username}</b>
              <span className="ef-account-role">{displayRole}</span>
              {user.email && <small className="ef-account-email">{user.email}</small>}
            </div>
          </div>

          <div className="ef-dropdown-divider" role="separator" />

          <button type="button" role="menuitem" className="ef-dropdown-item" onClick={() => go(`/${role}/Profile`)}>
            <UserRound size={16} aria-hidden="true" />
            <span>{t("My Profile")}</span>
          </button>
          {short && CUSTOMER_LINKS.map(([path, Icon, label]) => (
            <button key={path} type="button" role="menuitem" className="ef-dropdown-item" onClick={() => go(path)}>
              <Icon size={16} aria-hidden="true" />
              <span>{t(label)}</span>
            </button>
          ))}
          </>)}
          {links.map(([page, Icon, label]) => (
            <button key={page} type="button" role="menuitem" className="ef-dropdown-item" onClick={() => go(`/${role}/${page}`)}>
              <Icon size={16} aria-hidden="true" />
              <span>{t(label || page)}</span>
            </button>
          ))}

          {short || onSignIn ? (<>
            <Preferences />
            <button type="button" role="menuitem" className="ef-dropdown-item" onClick={() => go("/help")}>
              <CircleHelp size={16} aria-hidden="true" />
              <span>{t("Help & Support")}</span>
            </button>
          </>) : (<>
          <button type="button" role="menuitem" className="ef-dropdown-item" onClick={() => go(`/${role}/Profile#preferences`)}>
            <Palette size={16} aria-hidden="true" />
            <span>{t("Appearance")}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className="ef-dropdown-item"
            aria-expanded={sub === "lang"}
            onClick={() => setSub((s) => (s === "lang" ? null : "lang"))}
          >
            <Languages size={16} aria-hidden="true" />
            <span>{t("Change Language")}</span>
            <ChevronDown size={14} className={"ef-dropdown-chevron" + (sub === "lang" ? " is-open" : "")} aria-hidden="true" />
          </button>
          {sub === "lang" && (
            <div className="ef-dropdown-sub" role="group" aria-label={t("Language options")}>
              {LANGUAGES.map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  aria-pressed={lang === code}
                  className={"ef-sub-pill" + (lang === code ? " is-active" : "")}
                  onClick={() => setLanguage(code)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {user.role === "admin" && (
            <button type="button" role="menuitem" className="ef-dropdown-item" onClick={() => go(`/${role}/Settings`)}>
              <Settings size={16} aria-hidden="true" />
              <span>{t("Settings")}</span>
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            className="ef-dropdown-item"
            onClick={() => go(`/${role}/Profile#security`)}
          >
            <KeyRound size={16} aria-hidden="true" />
            <span>{t("Change Password")}</span>
          </button>
          </>)}

          {!onSignIn && <><div className="ef-dropdown-divider" role="separator" />

          <button
            type="button"
            role="menuitem"
            className="ef-dropdown-item ef-dropdown-danger"
            onClick={() => {
              setOpen(false);
              onSignOut?.();
            }}
          >
            <LogOut size={16} aria-hidden="true" />
            <span>{t("Logout")}</span>
          </button></>}
        </div>
      )}
    </div>
  );
}
