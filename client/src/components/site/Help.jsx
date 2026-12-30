// The Help Centre: questions by topic, a search over all of them, and the ways to get further help.
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CalendarCheck, CalendarClock, ChevronDown, ChevronRight, ClipboardList, MapPin, MessageCircleWarning, Search, SearchX, Settings, Wallet, X } from "lucide-react";
import { brand } from "../../services/app";
import { signedOut } from "./parts";
import { useCatalog, useWords } from "./data";
import "./help.css";

// Every answer describes what EasyFIX really does. Change it here when a rule changes (engine.py, workspace.py).
const TOPICS = [
  {
    id: "bookings",
    icon: CalendarCheck,
    title: "Bookings & Scheduling",
    answers: [
      ["How do I book a service?", "Choose a service, select your location, and pick an immediate or scheduled visit. Sign in or create a Customer account to confirm the address and book."],
      ["What is the difference between Book Now and Schedule a Visit?", "Book Now looks for a professional straight away. Schedule a Visit lets you choose the date and time, and we look for a professional for that visit."],
      ["How do I follow my booking?", "Open the booking in My Bookings and choose Tracking. It shows each stage, the professional's details, and their live location while they travel, if they share it."],
      ["What is the service code for?", "You get a six-digit code after you approve the quotation. Give it to your professional in person to start the repair. If it expires, you can get a new one in the booking."],
    ],
  },
  {
    id: "payments",
    icon: Wallet,
    title: "Pricing & Payments",
    answers: [
      ["What does the inspection fee cover?", "It covers the visit only. After checking the problem, the professional sends a quotation. The repair starts after you approve it."],
      ["Can the price change during the repair?", "Only with your approval. If extra work is needed, the professional sends the added amount and you can approve or reject it in the booking."],
      ["What if I do not agree with the quotation?", "Reject it under Payment in the booking. The repair does not start, and the professional can send a new quotation."],
      ["How do I pay?", "Pay the professional in cash after the work. When they record it, confirm the payment in the booking."],
      ["Where can I find my invoice?", "Open the completed booking in My Bookings and choose Download invoice under Payment."],
    ],
  },
  {
    id: "availability",
    icon: MapPin,
    title: "Service Availability",
    answers: [
      ["Why is my location not available?", "EasyFIX opens locality by locality. If your locality is not active yet, bookings and registration are not possible there."],
      ["How do I change my location?", "Choose the location at the top of the page. You can use your current location, mark it on the map or enter the address."],
      ["Why can I not book a certain service?", "Some services are not offered in every locality. You can book only the services available at your selected location."],
      ["What if no professional is available?", "Your booking shows that no professional was found. For an immediate booking you can search again. For a scheduled visit you can choose another time."],
    ],
  },
  {
    id: "changes",
    icon: CalendarClock,
    title: "Cancellations & Rescheduling",
    answers: [
      ["Can I cancel a booking?", "Yes, from My Bookings, until the professional sets off for your address."],
      ["How do I cancel?", "Open the booking in My Bookings, choose Cancel booking and confirm. If the button is not shown, the booking can no longer be cancelled."],
      ["Can I change a scheduled visit?", "Yes. Open the booking in My Bookings and choose a new date and time before the professional sets off."],
      ["Will I keep the same professional after changing the time?", "Not always. We look for a professional again for the new time, so it may be someone else."],
    ],
  },
  {
    id: "issues",
    icon: MessageCircleWarning,
    title: "Service Issues & Disputes",
    answers: [
      ["What if something went wrong with a job?", "Choose Report a Problem on this page, select the booking and describe what happened."],
      ["Can I add photos to my complaint?", "Yes. Open the complaint under Disputes and add your evidence while it is still open."],
      ["How do I follow my complaint?", "Open My Complaints to see its status and the decision. We also notify you when it is resolved."],
      ["Can I ask for a refund?", "Yes, after you have paid. Choose Report a Problem, select the paid booking and ask for a full refund. EasyFIX reviews each request."],
    ],
  },
  {
    id: "account",
    icon: Settings,
    title: "Account & Settings",
    answers: [
      ["How do I change my mobile number or email?", "Open My Profile and choose Edit profile. Your name and username cannot be changed there."],
      ["How do I change my password?", "Open My Profile and choose Change password under Account security. You are then signed out and can sign in with the new password."],
      ["How do I change the language or appearance?", "Open My Profile and use Appearance and Language. You can choose English, Telugu or Telugu in English letters, and a light or dark look."],
      ["How do I turn notifications on or off?", "Select the bell at the top of the page, then Enable Notifications or Disable Notifications. Your updates stay listed there either way."],
    ],
  },
];

const SUPPORT = [
  { icon: CalendarCheck, title: "My Bookings", text: "See, change or cancel your visits.", to: "/customer/Bookings", why: "Sign in to see your bookings." },
  { icon: MessageCircleWarning, title: "Report a Problem", text: "Tell us what went wrong with a booking.", to: "/customer/Disputes#report", why: "Sign in to report a problem." },
  { icon: ClipboardList, title: "My Complaints", text: "Follow the complaints you have sent.", to: "/customer/Disputes", why: "Sign in to see your complaints." },
];

function Question({ id, title, answer, topic, open, onToggle }) {
  return (
    <li className="help-item" data-open={open || undefined}>
      <h3>
        <button type="button" id={id} aria-expanded={open} aria-controls={id + "-answer"} onClick={onToggle}>
          <span>{title}{topic && <small>{topic}</small>}</span>
          <ChevronDown size={18} aria-hidden="true" />
        </button>
      </h3>
      <div className="help-answer" id={id + "-answer"} role="region" aria-labelledby={id} inert={!open}><div><p>{answer}</p></div></div>
    </li>
  );
}

export default function Help({ account }) {
  const { t, lang } = useWords();
  const catalog = useCatalog();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [text, setText] = useState("");
  const [open, setOpen] = useState("");
  const chosen = TOPICS.find((x) => x.id === params.get("topic")) || TOPICS[0];
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  useEffect(() => {
    document.title = t("Help & Support") + " | " + brand.name;
  }, [lang]);
  const pick = (id) => {
    setText("");
    setOpen("");
    nav("/help?topic=" + id, { replace: true, state: { quiet: true } });
  };
  // The search looks at the words on the screen and at the English ones.
  const found = (topic, answer) => {
    const all = [...answer, topic.title].flatMap((x) => [x, t(x)]).join(" ").toLowerCase();
    return words.every((w) => all.includes(w));
  };
  const shown = (words.length ? TOPICS : [chosen]).flatMap((topic) =>
    topic.answers.map((answer, i) => ({ topic, answer, id: `help-${topic.id}-${i}` })).filter((x) => !words.length || found(topic, x.answer)),
  );
  return (
    <>
      <main className="site-wrap site-market site-help">
        <div className="help-head">
          <div>
            <h1>{t("Help & Support")}</h1>
            <p>{t("Find answers about your bookings, payments and account.")}</p>
          </div>
          <div className="help-search" role="search">
            <Search size={18} aria-hidden="true" />
            <input type="search" value={text} onChange={(e) => (setText(e.target.value), setOpen(""))} placeholder={t("How can we help you?")} aria-label={t("How can we help you?")} />
            {text && <button type="button" aria-label={t("Clear search")} onClick={() => setText("")}><X size={16} aria-hidden="true" /></button>}
          </div>
        </div>
        <div className="help-topics" role="group" aria-label={t("Help topics")}>
          {TOPICS.map(({ id, icon: Icon, title }, i) => (
            <button key={id} type="button" data-tone={i % 3} aria-pressed={!words.length && id === chosen.id} onClick={() => pick(id)}>
              <span aria-hidden="true"><Icon size={19} /></span>
              <b>{t(title)}</b>
            </button>
          ))}
        </div>
        <div className="help-body">
          <section aria-labelledby="help-title">
            <h2 id="help-title" aria-live="polite">{t(words.length ? "Search results" : chosen.title)}{words.length > 0 && <small>{shown.length}</small>}</h2>
            {shown.length ? (
              <ul className="help-list" key={words.length ? "search" : chosen.id}>
                {shown.map(({ topic, answer: [q, a], id }) => (
                  <Question key={id} id={id} title={t(q)} answer={t(a)} topic={words.length ? t(topic.title) : ""} open={open === id} onToggle={() => setOpen(open === id ? "" : id)} />
                ))}
              </ul>
            ) : (
              <div className="help-none">
                <SearchX size={24} aria-hidden="true" />
                <b>{t("No answers found")}</b>
                <p>{t("Try other words, or choose a topic above.")}</p>
              </div>
            )}
          </section>
          <aside aria-labelledby="help-more">
            <h2 id="help-more">{t("Need more help?")}</h2>
            <ul className="help-support">
              {SUPPORT.map(({ icon: Icon, title, text: about, to, why }) => (
                <li key={title}>
                  <Link to={to} onClick={(e) => signedOut(account, e, { next: to, why })}>
                    <span aria-hidden="true"><Icon size={18} /></span>
                    <span><b>{t(title)}</b><small>{t(about)}</small></span>
                    <ChevronRight size={17} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </main>
    </>
  );
}
