import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowRight, BadgeCheck, CalendarClock, FileText, History, MapPinned, ReceiptText, Star, Zap } from "lucide-react";
import { brand, icon } from "../../services/app";
import { intendAuth, useAuthWindow } from "../../stores/authWindow";
import { Account } from "./parts";
import PublicNav from "../navigation/PublicNav";
import { Film, useAside } from "./Opening";
import { useWords } from "./data";
import PhonePreview from "./PhonePreview";

const media = (name) => "/site/" + name;

function Hero({ account }) {
  const { t, lang } = useWords();
  const split = useAuthWindow((s) => s.split);
  const text = useRef(null);
  const place = useAside(split, text, lang);
  // The panel is fetched once the page has settled, so the first click moves at once.
  useEffect(() => {
    const timer = setTimeout(() => import("../auth/AuthWindow"), 2000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <section className="site-hero" data-split={split || undefined}>
      <Film name="home" />
      <PublicNav><Account account={account} label="Sign In / Register" /></PublicNav>
      <div className="site-hero-text" ref={text} style={place || undefined}>
        <p className="site-hero-brand">
          <img src={icon.href} alt="" width="64" height="64" /> {brand.name}
        </p>
        <h1>{t("Your Home. Our Expertise.")}</h1>
        <p>{t("Book trusted professionals for your everyday home service needs.")}</p>
        <div className="site-hero-actions">
          <Link to="/services" className="site-cta">
            {t("Book a Service")} <ArrowRight size={19} aria-hidden="true" />
          </Link>
          <Link to="/services" className="site-cta site-cta-line">{t("Explore Services")}</Link>
        </div>
      </div>
      <a href="#about" className="site-hero-down">
        {t("Scroll down")} <ArrowDown size={17} aria-hidden="true" />
      </a>
    </section>
  );
}

const CUTS = ["faucet", "hammer", "meter", "washer", "pliers", "bulb", "tape", "wrench"];

function About() {
  const { t } = useWords();
  return (
    <section id="about" className="site-about">
      {CUTS.map((x) => (
        <img key={x} className="site-cut" data-cut={x} src={media("cut-" + x + ".webp")} alt="" loading="lazy" decoding="async" />
      ))}
      <div className="site-about-text">
        <h2 className="site-title">{t("Better home services for everyone.")}</h2>
        <p>{t("EasyFIX brings verified local professionals to homes across Andhra Pradesh and Telangana, one locality at a time. You see the inspection fee before you book and approve the quotation before any repair starts.")}</p>
      </div>
    </section>
  );
}

const FEATURES = [
  [BadgeCheck, "Verified professionals", "Documents and address are checked by an Agent."],
  [Zap, "Immediate booking", "Ask for a professional right away."],
  [CalendarClock, "Scheduled services", "Choose the day and time that suit you."],
  [MapPinned, "Live worker tracking", "Follow the route on a map during the visit."],
  [FileText, "Transparent quotations", "Approve the price before the repair."],
  [History, "Service history", "Every past booking in one list."],
  [ReceiptText, "Digital invoices", "Open the invoice of a completed job."],
  [Star, "Customer ratings", "Rate the work once it is done."],
];

function Features() {
  const { t } = useWords();
  const tile = ([Icon, title, text]) => (
    <li key={title}>
      <span><Icon size={20} strokeWidth={1.8} aria-hidden="true" /></span>
      <div>
        <h3>{t(title)}</h3>
        <p>{t(text)}</p>
      </div>
    </li>
  );
  return (
    <section className="site-features">
      <div className="site-wrap">
        <h2 className="site-title">{t("Everything your home needs, in one place.")}</h2>
        <div className="site-features-grid">
          <ul>{FEATURES.slice(0, 4).map(tile)}</ul>
          <PhonePreview />
          <ul>{FEATURES.slice(4).map(tile)}</ul>
        </div>
      </div>
    </section>
  );
}

const STEPS = [
  ["step-1.webp", "Choose a service", "Find the repair you need and see its inspection fee."],
  ["step-2.webp", "Set the place and time", "Pick your locality, then book now or for later."],
  ["step-3.webp", "Get an inspection and quotation", "A verified professional visits, checks the problem and sends a price."],
  ["step-4.webp", "Approve, repair and pay", "Work starts after your approval. You get an invoice and can rate the job."],
];

function Steps() {
  const { t } = useWords();
  return (
    <section id="how-it-works" className="site-steps">
      <div className="site-wrap">
        <h2 className="site-title">{t("How It Works")}</h2>
        <ol>
          {STEPS.map(([image, title, text], i) => (
            <li key={title}>
              <img src={media(image)} alt="" width="640" height="800" loading="lazy" decoding="async" />
              <h3>
                <span aria-hidden="true">{i + 1}</span> {t(title)}
              </h3>
              <p>{t(text)}</p>
            </li>
          ))}
        </ol>
        <Link to="/services" className="site-cta site-cta-solid">
          {t("Book a Service")} <ArrowRight size={19} aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}

function Join() {
  const { t } = useWords();
  return (
    <section className="site-join">
      <img src={media("join.webp")} alt="" width="1600" height="900" loading="lazy" decoding="async" />
      <div className="site-wrap">
        <div>
          <h2 className="site-title">{t("Your skills. More opportunities.")}</h2>
          <p>{t("Register with your profession, get verified by a local Agent and receive jobs in the localities you serve.")}</p>
          <div className="site-hero-actions">
            <Link to="/worker/register" className="site-cta" onClick={() => intendAuth({ portal: "worker", view: "register" })}>
              {t("Register as a Worker")} <ArrowRight size={19} aria-hidden="true" />
            </Link>
            <Link to="/worker/login" className="site-cta site-cta-line" onClick={() => intendAuth({ portal: "worker" })}>{t("Worker sign in")}</Link>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function Landing({ account }) {
  const { t, lang } = useWords();
  useEffect(() => {
    document.title = brand.name + " | " + t("Professional home repairs, right at your doorstep.");
  }, [lang]);
  return (
    <>
      <main>
        <Hero account={account} />
        <About />
        <Features />
        <Steps />
        <Join />
      </main>
    </>
  );
}
