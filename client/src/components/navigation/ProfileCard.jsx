// The account at the bottom of every sidebar. The whole card opens the menu: profile, appearance, language and signing out.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Languages, LogOut, Palette, UserRound } from "lucide-react";
import { usePhoto } from "../../services/photo";
import { LANGUAGES } from "../../locales";
import { usePreferencesStore } from "../../stores/preferences";
import { Avatar } from "../admin/ui";


export default function ProfileCard({ user, close, onSignOut, showTip, hideTip, to, role }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const button = useRef(null);
  const photo = usePhoto(user._id);
  const { lang, setLanguage } = usePreferencesStore();
  useEffect(() => {
    if (!open) return;
    const away = (e) => !wrap.current?.contains(e.target) && setOpen(false);
    const key = (e) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => (document.removeEventListener("pointerdown", away), document.removeEventListener("keydown", key));
  }, [open]);
  const name = user.name || user.username;
  return (
    <div className="side-person" ref={wrap}>
      {open && (
        <div className="side-menu" id="side-menu">
          <Link to={to} onClick={() => (setOpen(false), close())}><UserRound size={16} aria-hidden="true" /> {t("My Profile")}</Link>
          <Link to={to + "#preferences"} onClick={() => (setOpen(false), close())}><Palette size={16} aria-hidden="true" /> {t("Appearance")}</Link>
          <div className="side-choice" role="group" aria-label={t("Language")}>
            <span><Languages size={16} aria-hidden="true" /> {t("Language")}</span>
            <div>
              {LANGUAGES.map(([code, label]) => <button key={code} type="button" lang={code} aria-pressed={lang === code} onClick={() => setLanguage(code)}>{label}</button>)}
            </div>
          </div>
          <button type="button" className="side-out" onClick={() => (setOpen(false), onSignOut())}><LogOut size={16} aria-hidden="true" /> {t("Logout")}</button>
        </div>
      )}
      <button ref={button} type="button" className="side-card" aria-expanded={open} aria-controls="side-menu" aria-label={t("Account menu") + ": " + name} onClick={() => (hideTip(), setOpen(!open))} onMouseEnter={(e) => !open && showTip(e, name)} onMouseLeave={hideTip}>
        <Avatar name={name} photo={photo} size={36} />
        <span className="ef-label side-name"><b>{name}</b><small>{role}</small></span>
      </button>
    </div>
  );
}
