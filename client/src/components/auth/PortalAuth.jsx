// The public page of the Worker, Agent, Admin and Super Admin portals: the portal's film and words. Signing in opens beside them, on request.
import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRight, LogIn } from "lucide-react";
import { brand, icon } from "../../services/app";
import { openAuth, takeIntent, useAuthWindow } from "../../stores/authWindow";
import { Film, useAside } from "../site/Opening";
import { Copyright } from "../site/parts";
import PublicNav from "../navigation/PublicNav";
import { PORTAL } from "./portals";
import "../admin/admin.css";
import "../site/site.css";

export default function PortalAuth({ portal, unavailable }) {
  const { t, i18n } = useTranslation();
  const p = PORTAL[portal];
  const { state } = useLocation();
  const split = useAuthWindow((s) => s.split);
  const text = useRef(null);
  const place = useAside(split, text, i18n.language);
  const show = (view) => openAuth({ portal, view });
  useEffect(() => {
    // The window's file is fetched once the page has settled, so the first click moves at once.
    const early = setTimeout(() => import("./AuthWindow"), 900);
    // A link such as "Register as a Worker" asked for the form; the film and the words come first.
    const wanted = takeIntent(portal);
    const timer = wanted && setTimeout(() => openAuth(wanted), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 700);
    return () => (clearTimeout(early), clearTimeout(timer));
  }, []);
  return (
    <div className="site" lang={i18n.language}>
      <main className="site-hero" data-split={split || undefined}>
        <Film name={portal === "super-admin" ? "admin" : portal} />
        <PublicNav language={false}>
          <button type="button" className="site-tool site-signin" aria-haspopup="dialog" onClick={() => show("login")}><LogIn size={17} aria-hidden="true" /> {t(p.join ? "Sign In / Register" : "Sign In")}</button>
        </PublicNav>
        <div className="site-hero-text" ref={text} style={place}>
          <p className="site-hero-brand">
            <img src={icon.href} alt="" width="64" height="64" /> {brand.name}
          </p>
          <h1>{t(p.heading)}</h1>
          <p>{t(p.caption)}</p>
          {state?.from && <p className="site-hero-note" role="status">{t("Sign in to open this page.")}</p>}
          {unavailable}
          <div className="site-hero-actions">
            <button type="button" className="site-cta" onClick={() => show("login")}>{t("Sign in")} <ArrowRight size={19} aria-hidden="true" /></button>
            {p.join && <button type="button" className="site-cta site-cta-line" onClick={() => show("register")}>{t(p.join[1])}</button>}
          </div>
        </div>
        <Copyright />
      </main>
    </div>
  );
}
