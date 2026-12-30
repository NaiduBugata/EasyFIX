// The one navbar of the landing page and of every portal's sign-in page: EasyFIX, About Us, language and signing in.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, Globe, Menu } from "lucide-react";
import { brand, icon } from "../../services/app";
import { dismissAuth, useAuthWindow } from "../../stores/authWindow";
import { LANGUAGES, language } from "../../locales";
import { usePreferencesStore } from "../../stores/preferences";
import "./publicnav.css";


export function Brand({ to = "/", onClick }) {
  return (
    <Link to={to} className="site-brand" aria-label={brand.name} onClick={onClick}>
      <img src={icon.href} alt="" width="34" height="34" />
      <span>{brand.name}</span>
    </Link>
  );
}

/** A small list under a button. It stays in the page while closed, so it can fade both ways. */
function DropMenu({ className = "", away, label, title, button, items }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const all = () => [...box.current.querySelectorAll("[role^=menuitem]")];
  const close = () => (setOpen(false), box.current.querySelector("button").focus());
  useEffect(() => {
    if (!open) return;
    (all().find((x) => x.ariaChecked === "true") || all()[0])?.focus();
    const away = (e) => box.current?.contains(e.target) || setOpen(false);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const onKeyDown = (e) => {
    if (!open) return;
    const list = all();
    const at = list.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[e.key];
    if (e.key === "Escape") (e.stopPropagation(), close());
    else if (e.key === "Tab") setOpen(false);
    else if (to !== undefined) (e.preventDefault(), list.at(to % list.length).focus());
  };
  return (
    <div className={"site-language " + className} ref={box} data-open={open || undefined} data-away={away || undefined} inert={away} onKeyDown={onKeyDown}>
      <button type="button" className="site-tool" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={title} onClick={() => setOpen(!open)}>{button}</button>
      <div className="site-language-list" role="menu" aria-label={title}>
        {items.map((x) => (
          <button key={x.key} type="button" role={x.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={x.checked} lang={x.lang} tabIndex={-1} onClick={() => (close(), x.run())}>
            {x.label} {x.checked && <Check size={16} aria-hidden="true" />}
          </button>
        ))}
      </div>
    </div>
  );
}

function useLanguages() {
  const { i18n } = useTranslation();
  const setLanguage = usePreferencesStore((s) => s.setLanguage);
  const current = language(i18n.language);
  return LANGUAGES.map(([code, label]) => ({ key: code, lang: code, label, checked: code === current, run: () => setLanguage(code) }));
}

export function LanguageMenu() {
  const { t } = useTranslation();
  const items = useLanguages();
  const now = items.find((x) => x.checked).label;
  // Signing in has no language choice; the button makes room while the window is open.
  const asking = useAuthWindow((s) => Boolean(s.view) && !s.leaving);
  return <DropMenu className="site-language-main" away={asking} title={t("Language")} label={t("Language") + ": " + now} items={items} button={<><Globe size={17} aria-hidden="true" /> <span>{now}</span> <ChevronDown size={14} aria-hidden="true" /></>} />;
}

/** `children` is the way to sign in. The pages of a portal's sign-in have no language choice (`language`). */
export default function PublicNav({ language = true, children }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const languages = useLanguages();
  const asking = useAuthWindow((s) => Boolean(s.view) && !s.leaving);
  const about = () => {
    const here = document.getElementById("about");
    nav("/#about");
    here?.scrollIntoView();
  };
  return (
    <header className="site-hero-top" data-live-nav>
      <Brand onClick={(e) => (e.preventDefault(), nav("/"), scrollTo(0, 0))} />
      <span className="flex-1" />
      <Link to="/#about" className="site-tool site-hero-about" onClick={(e) => (e.preventDefault(), about())}>{t("About Us")}</Link>
      {language && <LanguageMenu />}
      {children}
      <DropMenu className="site-hero-more" title={t("Menu")} label={t("Menu")} button={<Menu size={20} aria-hidden="true" />} items={[{ key: "about", label: t("About Us"), run: () => dismissAuth(about) }, ...(language && !asking ? languages : [])]} />
    </header>
  );
}
