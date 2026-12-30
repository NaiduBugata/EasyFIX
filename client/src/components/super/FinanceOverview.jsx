// The money of the platform, taken from the payment, commission, refund and settlement records.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Banknote, CheckCircle2, Clock, CreditCard, HandCoins, Hash, Hourglass, Percent, Scale, SlidersHorizontal, Undo2, Wallet } from "lucide-react";
import { DataTable, PageHeader, Section, inrPaise } from "../admin/ui";
import { figureLink } from "../admin/FigureList";
import { useLoaded } from "../admin/ServiceLocations";
import { NetRevenueDialog } from "./SuperOverview";
import { FigureFilters, Figures, useFigureFilters, useStamp } from "./parts";

const cash = (key, label) => ({ key, label, align: "right", sort: (x) => x[key], render: (x) => inrPaise(x[key]) });
const COLUMNS = [cash("customerPayments", "Customer payments"), cash("commissionEarned", "Commission earned"), cash("commissionCollected", "Commission collected"), cash("commissionOutstanding", "Commission outstanding"), cash("workerEarnings", "Worker earnings"), cash("netRevenue", "Net platform revenue")];

export default function FinanceOverview({ d, catalog }) {
  const { t } = useTranslation();
  const [f, setF, params] = useFigureFilters();
  const [netOpen, setNetOpen] = useState(false);
  const { data, error } = useLoaded("/platform/finance", params, useStamp(d));
  const m = data?.total;
  const fig = (page, of, extra) => figureLink(d.user, page, of, params, extra);
  return (
    <>
      <PageHeader title="Financial overview" description="Payments by the day they were made. Customer payments are not platform revenue: the platform earns its commission." />
      <FigureFilters d={d} catalog={catalog} f={f} setF={setF} />
      {!m ? (error ? <p className="ef-note" data-tone="danger" role="alert">{t(error)}</p> : <p className="ef-muted" role="status">{t("Loading…")}</p>) : (
        <>
          <p className="ef-note" data-tone={data.balanced ? "success" : "warning"} role="status">
            {t(data.balanced ? "Reconciled: the value of completed bookings equals commission plus worker earnings." : "Some records do not add up. Compare the bookings below with their payments.")}{" "}
            {inrPaise(m.completedValue)} / {inrPaise(m.commissionEarned)} + {inrPaise(m.workerEarnings)}
          </p>
          <div className="fig-groups">
            <Figures
              title="Customer payments"
              icon={Banknote}
              columns={4}
              items={[
                { label: "All payments", value: inrPaise(m.customerPayments), color: "teal", icon: Banknote, to: fig("Transactions", "finance.customerPayments") },
                { label: "Online", value: inrPaise(m.online), color: "teal", icon: CreditCard, to: fig("Transactions", "finance.online") },
                { label: "Cash", value: inrPaise(m.cash), color: "teal", icon: HandCoins, to: fig("Transactions", "finance.cash") },
                { label: "Payments", value: m.payments, color: "purple", icon: Hash, to: fig("Transactions", "finance.payments") },
              ]}
            />
            <Figures
              title="Platform commission"
              icon={Percent}
              columns={4}
              items={[
                { label: "Earned", value: inrPaise(m.commissionEarned), color: "teal", icon: Percent, to: fig("Commissions", "finance.commissionEarned") },
                { label: "Collected", value: inrPaise(m.commissionCollected), color: "green", icon: CheckCircle2, to: fig("Commissions", "finance.commissionCollected") },
                { label: "Outstanding", value: inrPaise(m.commissionOutstanding), color: "amber", icon: Clock, to: fig("Settlements", "finance.commissionOutstanding") },
                { label: "Net platform revenue", value: inrPaise(m.netRevenue), color: "teal", icon: Wallet, hint: "Commission after adjustments and approved refunds", onClick: () => setNetOpen(true) },
              ]}
            />
            <Figures
              title="Workers"
              icon={HandCoins}
              columns={3}
              items={[
                { label: "Recorded earnings", value: inrPaise(m.workerEarnings), color: "teal", icon: HandCoins, hint: "Recorded earnings, not a proof of payment", to: fig("Earnings", "finance.workerEarnings") },
                { label: "To pay to workers", value: inrPaise(m.payableToWorkers), color: "amber", icon: Hourglass, to: fig("Settlements", "finance.payableToWorkers") },
                { label: "To receive from workers", value: inrPaise(m.dueFromWorkers), color: "amber", icon: Scale, hint: "Commission on cash that the worker collected", to: fig("Settlements", "finance.dueFromWorkers") },
              ]}
            />
            <Figures
              title="Settlements"
              icon={Scale}
              columns={3}
              items={[
                { label: "Paid to workers", value: inrPaise(m.settledToWorkers), color: "green", icon: CheckCircle2, to: fig("Settlements", "finance.settledToWorkers") },
                { label: "Received from workers", value: inrPaise(m.settledFromWorkers), color: "green", icon: Banknote, to: fig("Settlements", "finance.settledFromWorkers") },
                { label: "Pending settlements", value: m.pendingSettlements, color: "amber", icon: Clock, to: fig("Settlements", "finance.pendingSettlements") },
              ]}
            />
            <Figures
              title="Refunds and adjustments"
              icon={Undo2}
              columns={3}
              items={[
                { label: "Refunds requested", value: inrPaise(m.refundsRequested), color: "amber", icon: Hourglass, to: fig("Disputes", "finance.refundsRequested", { tab: "refunds" }) },
                { label: "Refunds approved", value: inrPaise(m.refundsApproved), color: "red", icon: Undo2, to: fig("Disputes", "finance.refundsApproved", { tab: "refunds" }) },
                { label: "Adjustments", value: inrPaise(m.adjustments), color: "amber", icon: SlidersHorizontal, to: fig("Settlements", "finance.adjustments") },
              ]}
              note={t("Profit is not shown, because EasyFIX does not record expenses.")}
            />
          </div>
          <NetRevenueDialog m={m} open={netOpen} onClose={() => setNetOpen(false)} fig={fig} figureParams={params} boss />
          <Section title="By location"><DataTable caption="Money by location" rows={data.places.map((x) => ({ ...x, _id: x.id || "none" }))} empty="No payment has been recorded for these filters." onRowClick={(x) => x.id && setF({ ...f, location: x.id })} rowLabel={(x) => t("Show") + " " + x.name} columns={[{ key: "n", label: "Location", sort: (x) => x.name, render: (x) => <b>{x.name || t("No service location")}</b> }, ...COLUMNS]} /></Section>
          <Section title="By category"><DataTable caption="Money by category" onRowClick={(x) => setF({ ...f, category: x.name })} rowLabel={(x) => t("Show") + " " + x.name} rows={data.categories.map((x) => ({ ...x, _id: x.name }))} empty="No payment has been recorded for these filters." columns={[{ key: "n", label: "Category", sort: (x) => x.name, render: (x) => <b>{x.name}</b> }, ...COLUMNS]} /></Section>
        </>
      )}
    </>
  );
}
