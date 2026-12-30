// The Customer's home page as a picture that moves: the real navbar, services and categories with the public catalog and a made-up guest.
// It has no session, asks for nothing private and cannot be operated, so it can never book anything.
import { useEffect } from "react";
import { MemoryRouter } from "react-router-dom";
import i18n from "i18next";
import { useChoice } from "../../stores/choice";
import { applyThemeToDom, usePreferencesStore, usePreferencesSync } from "../../stores/preferences";
import Market from "./Market";
import { asPlace, offeredIn, useCatalog, useWords } from "./data";
import { NavBar } from "./parts";
import "../admin/admin.css";
import "./site.css";
import "./account.css";

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const next = (row) => document.querySelector(row + " > button:last-child")?.click();

export default function Preview() {
  const { lang } = useWords();
  const { data: catalog } = useCatalog();
  const { place } = useChoice();
  usePreferencesSync(null);
  // Only the landing page shows this address.
  useEffect(() => {
    if (window.top === window) location.replace("/services");
    document.documentElement.style.overflow = "hidden";
    // Theme and language follow the page around the phone.
    const follow = (e) => {
      if (e.key === "easyfix.theme" && e.newValue) usePreferencesStore.setState({ theme: e.newValue, resolvedTheme: applyThemeToDom(e.newValue) });
      if (e.key === "lang" && e.newValue) i18n.changeLanguage(e.newValue);
    };
    addEventListener("storage", follow);
    return () => removeEventListener("storage", follow);
  }, []);
  // Without a chosen place it shows the one with the most services. Nothing is stored.
  useEffect(() => {
    if (place || !catalog) return;
    const count = (x) => (catalog.items || []).filter((s) => offeredIn(catalog, s, x._id)).length;
    const best = [...(catalog.localities || [])].sort((a, b) => count(b) - count(a))[0];
    if (best) useChoice.setState({ place: asPlace(best) });
  }, [catalog, place]);
  // The rows turn by themselves while the phone is on the screen.
  useEffect(() => {
    if (still()) return;
    let on = false;
    let beat = 0;
    const seen = new IntersectionObserver(([e]) => (on = e.isIntersecting));
    seen.observe(document.body);
    const timer = setInterval(() => {
      if (!on || document.hidden) return;
      next(beat++ % 2 ? ".site-carousel" : ".svc-ring");
    }, 1900);
    return () => (seen.disconnect(), clearInterval(timer));
  }, []);
  const account = { user: { role: "customer", slug: "customer", name: "Guest" }, state: { unread: 0 }, pending: false, failed: false };
  return (
    <MemoryRouter initialEntries={["/services"]}>
      <div className="site" inert lang={lang}>
        <div className="site-main">
          <NavBar account={account} catalog={catalog} />
          <Market account={account} />
        </div>
      </div>
    </MemoryRouter>
  );
}
