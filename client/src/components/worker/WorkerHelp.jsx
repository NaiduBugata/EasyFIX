// Help for the Worker: questions by topic, and the problems reported on their bookings.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BriefcaseBusiness, ChevronDown, CircleHelp, Inbox, Settings, UserCog, Wallet } from "lucide-react";
import Workspace from "../Workspace";
import { Empty, InformationTile, PageHeader, SearchBox, Section, Toolbar } from "../admin/ui";
import "./worker.css";

// Every answer describes what EasyFIX really does. Change it here when a rule changes (engine.py, workspace.py, ledger.py).
const TOPICS = [
  ["requests", "Requests & Availability", Inbox, [
    ["How do I receive requests?", "Switch yourself online at the top of the page. You receive requests that match your approved professions and service areas."],
    ["How long do I have to answer?", "Each request shows the time left. If you do not answer in time, it goes to another professional."],
    ["Can I choose the hours when I receive requests?", "Yes. Open Jobs, choose Scheduled and add a period under Set Your Availability."],
    ["Do I receive requests during a break?", "No. Requests start again when you resume. Bookings you have accepted stay with you."],
  ]],
  ["jobs", "Doing a Job", BriefcaseBusiness, [
    ["What do I do after accepting a request?", "The booking appears under Jobs, Active. Its button always shows the next step: travel, arrival, inspection, quotation, work and payment."],
    ["Why do I need the customer's OTP?", "The customer receives a six-digit code after approving your quotation. Ask for it in person and enter it to start the work."],
    ["What if extra work is needed?", "Open Manage booking during the work and request the extra work with its price. Continue after the customer approves it."],
    ["How do I find the address?", "Open the booking and choose Location. Get Directions shows the way on the map."],
  ]],
  ["earnings", "Earnings & Settlements", Wallet, [
    ["How are my earnings calculated?", "Your earnings are what the customer paid, less the platform commission."],
    ["What is a settlement?", "When you collect cash, you owe EasyFIX its commission. When the customer pays online, EasyFIX owes you your earnings. A settlement records that this amount was paid."],
    ["What if the customer pays in cash?", "Record the payment in the booking. The customer then confirms it and you can finish the booking."],
  ]],
  ["account", "Profile & Approval", Settings, [
    ["How do I add another profession?", "Open My Profile, choose Skills & Service Areas and request another profession. You receive this work after it is approved."],
    ["How do I work in more areas?", "Open My Profile, choose Skills & Service Areas and request more areas. The areas are added after they are approved."],
    ["How do I change my mobile number or password?", "Open My Profile. Edit profile changes your contact details, and Account security changes your password."],
    ["Can I change my rating?", "No. Ratings come only from customers after a completed service."],
  ]],
];

export default function WorkerHelp({ d, catalog, send }) {
  const { t } = useTranslation();
  const [topic, setTopic] = useState(TOPICS[0][0]);
  const [open, setOpen] = useState("");
  const [text, setText] = useState("");
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // The search looks at the words on the screen and at the English ones.
  const shown = TOPICS.filter(([id]) => words.length || id === topic).flatMap(([id, title, , answers]) =>
    answers.map(([q, a], i) => ({ id: id + i, title, q, a })).filter((x) => {
      const all = [x.q, x.a, title].flatMap((s) => [s, t(s)]).join(" ").toLowerCase();
      return words.every((w) => all.includes(w));
    }));
  const w = d.workers?.[0];
  return (
    <div className="ef-page">
      <PageHeader title="Help & Support" />
      <Toolbar onReset={() => setText("")} resetDisabled={!text}>
        <SearchBox value={text} onChange={(x) => (setText(String(x || "")), setOpen(""))} label="Search help" placeholder="Search help" />
      </Toolbar>
      <Section title="Frequently Asked Questions" icon={CircleHelp}>
        <div className="wk-topics" role="group" aria-label={t("Help topics")}>
          {TOPICS.map(([id, title, Icon]) => (
            <button key={id} type="button" aria-pressed={!words.length && id === topic} onClick={() => (setTopic(id), setText(""), setOpen(""))}><Icon size={16} aria-hidden="true" /> <span>{t(title)}</span></button>
          ))}
        </div>
        {shown.length ? (
          <ul className="wk-faq" key={words.length ? "search" : topic}>
            {shown.map(({ id, q, a }) => {
              const on = open === id;
              return (
                <li key={id} data-open={on || undefined}>
                  <h3><button type="button" id={"faq-" + id} aria-expanded={on} aria-controls={"answer-" + id} onClick={() => setOpen(on ? "" : id)}><span>{t(q)}</span><ChevronDown size={18} aria-hidden="true" /></button></h3>
                  <div id={"answer-" + id} role="region" aria-labelledby={"faq-" + id} inert={!on}><div><p>{t(a)}</p></div></div>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty title="No answers found">{t("Try other words, or choose a topic above.")}</Empty>
        )}
      </Section>
      <Workspace inner page="Disputes" d={d} catalog={catalog} send={send} />
      {w?.agentName && (
        <Section title="Your contact at EasyFIX" icon={UserCog} description="Your agent verifies your documents and reviews your requests for professions and areas.">
          <dl className="ef-fields" data-columns="2"><InformationTile label="Assigned agent" value={w.agentName} /><InformationTile label="Locality" value={w.area} /></dl>
        </Section>
      )}
    </div>
  );
}
