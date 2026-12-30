// The Worker's money: what was earned, what customers paid, and what is still to be settled with EasyFIX.
import { useTranslation } from "react-i18next";
import { said } from "../locales";
import { Banknote, CircleCheck, CreditCard, HandCoins, Hourglass, Percent, Receipt, Wallet } from "lucide-react";
import { jobTitle } from "./catalogPrice";
import PageTabs, { useTab } from "./worker/PageTabs";
import { useRouteFilters } from "./admin/route";
import { DateRangeFields, Empty, Metric, PageHeader, RecordCards, Ref, Section, Status, inrPaise, shortRef, when } from "./admin/ui";

const PAID = { cash: "Cash", online: "Online" };
const TABS = [["earnings", "Earnings", Wallet], ["settlements", "Settlements", Receipt]];
const WAY = { "Worker to platform": "You pay EasyFIX", "Platform to worker": "EasyFIX pays you", "No transfer": "Nothing to pay" };
const DONE = { "Worker to platform": "You paid EasyFIX", "Platform to worker": "EasyFIX paid you" };
const STATE = { Pending: "Pending", "Reference recorded": "Completed" };
export const dayOf = (at) => new Date(at * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** What is still open between the Worker and EasyFIX, in each direction, from the records of the finished jobs. */
function openBalance(jobs) {
  const sum = { "Worker to platform": 0, "Platform to worker": 0 };
  for (const j of jobs) if (j.settlementStatus === "Pending" && j.ledger?.direction in sum) sum[j.ledger.direction] += j.ledger.duePaise;
  return { owe: sum["Worker to platform"], due: sum["Platform to worker"] };
}

function Settlements({ d, jobs, onOpen, only, onAll }) {
  const { t } = useTranslation();
  const records = Object.fromEntries((d.settlements || []).map((x) => [x._id, x]));
  const rows = jobs.map((j) => ({ ...j, state: STATE[j.settlementStatus] || "Needs checking", record: records[j._id] })).filter((j) => !only || (only === "Completed" ? j.record : !j.record));
  return (
    <Section title="Settlements" icon={Receipt} description="Each completed service, and what remains to be paid between you and EasyFIX." actions={only && <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={onAll}>{t("Show all")}</button>}>
      <RecordCards
        caption="Settlements"
        icon={Receipt}
        onOpen={(j) => onOpen(j._id)}
        rowLabel={(j) => t("Open booking {{name}}", { name: shortRef(j._id) })}
        rows={rows}
        empty="No completed services to settle."
        columns={[
          { key: "ref", label: "Booking ID", slot: "subtitle", render: (j) => <Ref id={j._id} /> },
          { key: "service", label: "Service", slot: "title", render: (j) => jobTitle(j) },
          { key: "state", label: "Status", slot: "tag", render: (j) => <Status value={j.state} label={t(j.state)} tone={j.state === "Completed" ? "success" : "warning"} /> },
          { key: "paid", label: "Customer paid", render: (j) => (j.ledger ? inrPaise(j.ledger.grossPaise) : t("Not recorded")) },
          { key: "fee", label: "Platform commission", render: (j) => (j.ledger ? inrPaise(j.ledger.commissionPaise) : t("Not recorded")) },
          { key: "net", label: "Your earnings", render: (j) => (j.ledger ? inrPaise(j.ledger.netPaise) : t("Not recorded")) },
          { key: "due", label: "Settlement", render: (j) => (j.ledger ? (j.ledger.duePaise ? t((j.state === "Completed" ? DONE : WAY)[j.ledger.direction]) + ": " + inrPaise(j.ledger.duePaise) : t(WAY["No transfer"])) : t("Not recorded")) },
          { key: "receipt", label: "Receipt reference", render: (j) => j.record?.reference || t("Not recorded yet") },
          { key: "at", label: "Settled on", render: (j) => (j.record?.at ? when(j.record.at) : t("Not settled yet")) },
          { key: "adj", slot: "text", render: (j) => (j.adjustments || []).map((x) => `${x.reason} (${inrPaise(x.amountPaise)})`).join(", ") },
        ]}
      />
    </Section>
  );
}

export default function WorkerEarnings({ d, onOpen }) {
  const { t } = useTranslation();
  const [f, setF] = useRouteFilters({ day: "", from: "", to: "", state: "" });
  const today = dayOf(d.time || Date.now() / 1000);
  const from = f.day ? today : f.from, to = f.day ? today : f.to;
  const setDates = (next) => setF({ ...f, day: "", from, to, ...next });
  const tab = useTab(TABS.map(([id]) => id));
  const sum = d.payoutSummary || {};
  const jobs = Object.fromEntries(d.jobs.map((j) => [j._id, j]));
  const done = d.jobs.filter((j) => j.status === "Completed");
  const all = sum.history || [];
  const rows = all.filter((x) => (!from || dayOf(x.at) >= from) && (!to || dayOf(x.at) <= to));
  const { owe, due } = openBalance(done);
  const cards = [
    ["Today's Earnings", sum.todayPaise, "Your share of today's services", HandCoins, "lavender", "?day=today"],
    ["Total Earnings", sum.netPaise, "Your earnings after the platform fee", Wallet, "steel", ""],
    ["Platform Commission", sum.commissionPaise, "EasyFIX's share of your services", Percent, "sage", "?tab=settlements"],
    ["Pending Settlements", owe || due, owe && due ? t("You pay EasyFIX. EasyFIX also pays you {{amount}}.", { amount: inrPaise(due) }) : owe ? "You pay EasyFIX" : due ? "EasyFIX pays you" : "Nothing to pay", Hourglass, "lavender", "?tab=settlements&state=Pending"],
    ["Completed Settlements", sum.settledPaise, t("{{n}} recorded", { n: (d.settlements || []).length }), CircleCheck, "steel", "?tab=settlements&state=Completed"],
  ];
  return (
    <div className="ef-page">
      <PageHeader title="Earnings" />
      <div className="ef-earn wk-money">
        {cards.map(([label, value, hint, Icon, tone, to]) => (
          <Metric key={label} tone={tone} to={"/worker/Earnings" + to}>
            <span className="ef-stat-icon" aria-hidden="true"><Icon size={20} /></span>
            <span>
              <span className="ef-metric-label">{t(label)}</span>
              <strong className="ef-metric-value">{inrPaise(value || 0)}</strong>
              <span className="ef-metric-hint">{t(hint)}</span>
            </span>
          </Metric>
        ))}
      </div>
      <PageTabs base="/worker/Earnings" label="Earnings" tabs={TABS} value={tab} />
      {tab === "settlements" ? (
        <Settlements d={d} jobs={done} onOpen={onOpen} only={f.state} onAll={() => setF({ ...f, state: "" })} />
      ) : (
        <Section
          title="Earnings history"
          actions={all.length > 0 && (
            <div className="ef-btn-row ef-earn-dates">
              <DateRangeFields fromLabel={t("From date")} toLabel={t("To date")} from={from} to={to} onFromChange={(v) => setDates({ from: v })} onToChange={(v) => setDates({ to: v })} />
              {(from || to) && <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" onClick={() => setDates({ from: "", to: "" })}>{t("Clear")}</button>}
            </div>
          )}
        >
          <p className="wk-paid">
            <b>{t("Paid by customers")}</b>
            <span><Banknote size={15} aria-hidden="true" /> {t("In cash to you")}: {inrPaise(sum.cashPaidPaise || 0)}</span>
            <span><CreditCard size={15} aria-hidden="true" /> {t("Online to EasyFIX")}: {inrPaise(sum.onlinePaidPaise || 0)}</span>
          </p>
          {rows.length ? (
            <ul className="ef-earn-rows">
              {rows.map((x) => {
                const j = jobs[x.job];
                return (
                  <li key={x.job}>
                    <button type="button" onClick={() => onOpen(x.job)} aria-label={t("Open booking {{name}}", { name: jobTitle(j) })}>
                      <span>
                        <b>{said({ name: jobTitle(j), te: j.serviceTe })}</b>
                        <small>{new Date(x.at * 1000).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" })}</small>
                      </span>
                      <span>{t(PAID[x.method] || (x.method ? "Online" : "Not recorded"))}</span>
                      <strong>{inrPaise(x.netPaise)}</strong>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty title={t(all.length ? "No earnings in these dates" : "No earnings yet")}>{t(all.length ? "Choose other dates." : "Completed services appear here.")}</Empty>
          )}
        </Section>
      )}
    </div>
  );
}
