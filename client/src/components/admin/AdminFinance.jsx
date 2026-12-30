// Admin financial pages (Transactions, Settlements, Commissions), Disputes and Reports.
import { apiUrl } from "../../services/server";
import { adminBase, chosenLocation } from "../../services/portal";
import i18n from "i18next";
import { useTranslation } from "react-i18next";
import { jobTitle } from "../catalogPrice";
import { useState } from "react";
import { Download, FileText, History, Receipt, Scale, Wallet } from "lucide-react";
import { api } from "../../services/api";
import { useNavigate } from "react-router-dom";

import { FigureNote, useFigureList } from "./FigureList";
import { settlementState } from "./groups";
import { useHashRecord, useRouteFilters, useRouteValue } from "./route";
import { Attachments, BookingDetails } from "./AdminBookings";
import { Confirm, DataTable, DateField, Dialog, Fields, Metrics, PageHeader, RecordCards, Ref, SearchBox, Section, Select, Status, Tabs, Toolbar, call, day, inr, inrPaise, matches, toList, uniq, when } from "./ui";

const dayStart = (v) => (v ? Date.parse(v + "T00:00:00+05:30") / 1000 : null);
const inRange = (ts, from, to) => (from == null || ts >= from) && (to == null || ts < to + 86400);
const paidAt = (j) => j.paidAt || j.completedAt || j.created;
const workerName = (d, id) => (d.workers || []).find((w) => w._id === id)?.name || (d.accounts || []).find((a) => a._id === id)?.name || "Worker record not found";

function DateRange({ f, setF }) {
  return (
    <div className="ef-date-group">
      <DateField label="From" value={f.from} onChange={(v) => setF({ ...f, from: v })} />
      <DateField label="Through" value={f.to} onChange={(v) => setF({ ...f, to: v })} />
    </div>
  );
}

const total = (pick) => (rows) => inrPaise(rows.reduce((n, r) => n + (pick(r) || 0), 0));

// ---------------- Transactions ----------------
export function AdminTransactions({ d, send }) {
  const [q, setQ] = useState("");
  const blank = { from: "", to: "", method: "", service: "", area: "", worker: "" };
  const [f, setF] = useRouteFilters(blank);
  const list = useFigureList(d.jobs);
  const [openId, setOpenId] = useHashRecord("booking");
  const from = dayStart(f.from), to = dayStart(f.to);
  const paid = (d.jobs || []).filter((j) => j.paymentStatus === "Paid");
  const rows = paid.filter((j) => list.has(j._id) && (!f.worker || j.worker === f.worker) && inRange(paidAt(j), from, to) && (!f.method || (j.paymentMethod || "cash") === f.method) && (!f.service || j.service === f.service) && (!f.area || j.area === f.area) && matches(q, j._id, j.customerName, j.workerName, j.service, j.serviceName));
  const sum = (k) => rows.reduce((t, j) => t + (j.ledger ? j.ledger[k] : 0), 0);
  const gross = rows.reduce((t, j) => t + (j.ledger ? j.ledger.grossPaise : j.paidPaise || Math.round((j.total || 0) * 100)), 0);
  const open = openId && (d.jobs || []).find((j) => j._id === openId);
  return (
    <>
      <PageHeader title="Transactions" count={paid.length} description="Customer payments received for completed services." />
      <Metrics
        items={[
          { label: "Customer payments", value: inrPaise(gross), tone: "lavender", onClick: toList },
          { label: "Platform commission", value: inrPaise(sum("commissionPaise")), tone: "steel", onClick: toList },
          { label: "Worker earnings", value: inrPaise(sum("netPaise")), tone: "sage", onClick: toList },
          { label: "Payments", value: rows.length, onClick: toList },
        ]}
      />
      <Toolbar onReset={() => (setQ(""), setF(blank))} resetDisabled={!q && !Object.values(f).some(Boolean)}>
        <SearchBox value={q} onChange={setQ} label="Search transactions" placeholder="Search booking, customer or worker" />
        <DateRange f={f} setF={setF} />
        <Select label="Payment method" all="All methods" value={f.method} onChange={(v) => setF({ ...f, method: v })} options={uniq(paid.map((j) => j.paymentMethod || "cash")).map((m) => [m, m[0].toUpperCase() + m.slice(1)])} />
        <Select label="Service category" all="All categories" value={f.service} onChange={(v) => setF({ ...f, service: v })} options={uniq(paid.map((j) => j.service))} />
        {f.worker && <Select label="Worker" all="All workers" value={f.worker} onChange={(v) => setF({ ...f, worker: v })} options={uniq(paid.map((j) => j.worker)).map((id) => [id, workerName(d, id)])} />}
      </Toolbar>
      <FigureNote list={list} />
      <RecordCards
        caption="Transactions"
        table={{ totals: { gross: total((j) => j.ledger?.grossPaise ?? j.paidPaise ?? Math.round((j.total || 0) * 100)), comm: total((j) => j.ledger?.commissionPaise), net: total((j) => j.ledger?.netPaise) } }}
        icon={Receipt}
        rows={rows}
        onOpen={(j) => setOpenId(j._id)}
        rowLabel={() => "Open transaction"}
        initialSort={{ key: "at", dir: "desc" }}
        columns={[
          { key: "ref", label: "Booking ID", slot: "subtitle", render: (j) => <Ref id={j._id} /> },
          { key: "at", label: "Date", sort: paidAt, render: (j) => when(paidAt(j)) },
          { key: "customer", label: "Customer", sort: (j) => j.customerName || "", render: (j) => j.customerName || "—" },
          { key: "service", label: "Service", slot: "title", sort: (j) => jobTitle(j), render: (j) => jobTitle(j) },
          { key: "worker", more: true, label: "Worker", render: (j) => j.workerName || "—" },
          { key: "method", more: true, label: "Method", render: (j) => (j.paymentMethod || "cash")[0].toUpperCase() + (j.paymentMethod || "cash").slice(1) },
          { key: "gross", label: "Payment", slot: "stat", sort: (j) => j.ledger?.grossPaise || j.paidPaise || 0, render: (j) => (j.ledger ? inrPaise(j.ledger.grossPaise) : j.paidPaise ? inrPaise(j.paidPaise) : inr(j.total)) },
          { key: "comm", label: "Commission", slot: "stat", render: (j) => (j.ledger ? inrPaise(j.ledger.commissionPaise) : "—") },
          { key: "net", label: "Earnings", slot: "stat", render: (j) => (j.ledger ? inrPaise(j.ledger.netPaise) : "—") },
        ]}
      />
      {open && <BookingDetails j={open} d={d} send={send} onClose={() => setOpenId(null)} />}
    </>
  );
}

// ---------------- Worker earnings ----------------
export function AdminEarnings({ d }) {
  const [q, setQ] = useState("");
  const blank = { from: "", to: "" };
  const [f, setF] = useRouteFilters(blank);
  const from = dayStart(f.from), to = dayStart(f.to);
  const nav = useNavigate();
  const list = useFigureList(d.jobs);
  const byWorker = {};
  for (const j of d.jobs || []) {
    if (!list.has(j._id) || !j.ledger || !j.worker || j.paymentStatus !== "Paid" || !inRange(paidAt(j), from, to)) continue;
    const row = (byWorker[j.worker] ||= { _id: j.worker, name: workerName(d, j.worker), jobs: 0, gross: 0, commission: 0, net: 0, last: 0 });
    row.jobs += 1;
    row.gross += j.ledger.grossPaise;
    row.commission += j.ledger.commissionPaise;
    row.net += j.ledger.netPaise;
    row.last = Math.max(row.last, paidAt(j));
  }
  const rows = Object.values(byWorker).filter((x) => matches(q, x.name));
  const sum = (k) => inrPaise(rows.reduce((n, x) => n + x[k], 0));
  return (
    <>
      <PageHeader title="Worker Earnings" count={rows.length} description="What each worker earned from paid bookings, after the platform commission." />
      <Metrics items={[{ label: "Worker earnings", value: sum("net"), tone: "sage", onClick: toList }, { label: "Customer payments", value: sum("gross"), tone: "lavender", onClick: toList }, { label: "Platform commission", value: sum("commission"), tone: "steel", onClick: toList }]} />
      <Toolbar onReset={() => (setQ(""), setF(blank))} resetDisabled={!q && !f.from && !f.to}>
        <SearchBox value={q} onChange={setQ} label="Search workers" placeholder="Search worker" />
        <DateRange f={f} setF={setF} />
      </Toolbar>
      <FigureNote list={list} />
      <RecordCards
        caption="Worker earnings"
        table={{ totals: { jobs: (rows) => rows.reduce((n, x) => n + x.jobs, 0), gross: total((x) => x.gross), commission: total((x) => x.commission), net: total((x) => x.net) } }}
        avatar={(x) => x.name}
        rows={rows}
        onOpen={(x) => nav(adminBase() + "/Transactions?" + new URLSearchParams({ worker: x._id, ...(f.from && { from: f.from }), ...(f.to && { to: f.to }), ...(list.on && { of: list.of, by: list.by }) }))}
        rowLabel={(x) => i18n.t("Open earnings of") + " " + x.name}
        empty="No worker has earnings in this period."
        initialSort={{ key: "net", dir: "desc" }}
        columns={[
          { key: "name", label: "Worker", slot: "title", sort: (x) => x.name, render: (x) => x.name },
          { key: "last", more: true, label: "Last payment", render: (x) => day(x.last) },
          { key: "jobs", label: "Paid bookings", sort: (x) => x.jobs, render: (x) => x.jobs },
          { key: "gross", label: "Payments", slot: "stat", render: (x) => inrPaise(x.gross) },
          { key: "commission", label: "Commission", slot: "stat", render: (x) => inrPaise(x.commission) },
          { key: "net", label: "Earnings", slot: "stat", sort: (x) => x.net, render: (x) => inrPaise(x.net) },
        ]}
      />
    </>
  );
}

// ---------------- Invoices ----------------
export function AdminInvoices({ d, send }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const blank = { from: "", to: "" };
  const [f, setF] = useRouteFilters(blank);
  const [openId, setOpenId] = useHashRecord("booking");
  const done = (d.jobs || []).filter((j) => j.status === "Completed");
  const rows = done.filter((j) => inRange(paidAt(j), dayStart(f.from), dayStart(f.to)) && matches(q, j._id, j.customerName, j.workerName, j.service, j.serviceName));
  const open = openId && done.find((j) => j._id === openId);
  return (
    <>
      <PageHeader title="Invoices" count={done.length} description="An invoice is generated when a booking is completed." />
      <Toolbar onReset={() => (setQ(""), setF(blank))} resetDisabled={!q && !f.from && !f.to}>
        <SearchBox value={q} onChange={setQ} label="Search invoices" placeholder="Search booking, customer or worker" />
        <DateRange f={f} setF={setF} />
      </Toolbar>
      <RecordCards
        caption="Invoices"
        table={{ totals: { total: total((j) => j.ledger?.grossPaise ?? Math.round((j.total || 0) * 100)) } }}
        icon={FileText}
        rows={rows}
        onOpen={(j) => setOpenId(j._id)}
        rowLabel={(j) => i18n.t("Open invoice of") + " " + (j.customerName || "customer")}
        empty="No booking has been completed in this period."
        initialSort={{ key: "at", dir: "desc" }}
        columns={[
          { key: "service", label: "Service", slot: "title", render: (j) => jobTitle(j) },
          { key: "ref", label: "Booking ID", slot: "subtitle", render: (j) => <Ref id={j._id} /> },
          { key: "customer", label: "Customer", sort: (j) => j.customerName || "", render: (j) => j.customerName || "—" },
          { key: "worker", more: true, label: "Worker", render: (j) => j.workerName || "—" },
          { key: "at", label: "Date", sort: paidAt, render: (j) => when(paidAt(j)) },
          { key: "total", label: "Total", align: "right", render: (j) => (j.ledger ? inrPaise(j.ledger.grossPaise) : inr(j.total)) },
          { key: "file", label: "Invoice", slot: "foot", render: (j) => <a className="ef-btn ef-btn-secondary ef-btn-sm" href={apiUrl("/invoice/") + j._id}><Download size={14} />{" "}{t("Download invoice")}</a> },
        ]}
      />
      {open && <BookingDetails j={open} d={d} send={send} onClose={() => setOpenId(null)} />}
    </>
  );
}

// ---------------- Settlements ----------------
export function AdminSettlements({ d, send }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const blank = { from: "", to: "", status: "", direction: "", area: "" };
  const [f, setF] = useRouteFilters(blank);
  const [sel, setSel] = useHashRecord("settlement");
  const list = useFigureList(d.jobs);
  const here = adminBase() + "/Settlements?status=";
  const [ref, setRef] = useState("");
  const [adj, setAdj] = useState({ amount: "", reason: "" });
  const [err, setErr] = useState("");
  const [confirm, setConfirm] = useState(false);
  const from = dayStart(f.from), to = dayStart(f.to);
  const settled = (id) => (d.settlements || []).find((x) => x._id === id);
  const state = (j) => settlementState(j, settled(j._id));
  const done = (d.jobs || []).filter((j) => j.status === "Completed");
  const rows = done.filter((j) => list.has(j._id) && inRange(paidAt(j), from, to) && (!f.status || state(j) === f.status) && (!f.direction || j.ledger?.direction === f.direction) && (!f.area || j.area === f.area) && matches(q, j._id, j.workerName, j.service, j.serviceName));
  const outstanding = done.filter((j) => !settled(j._id) && j.ledger && state(j) !== "Reconciliation required");
  const toPlatform = outstanding.filter((j) => j.ledger.direction === "Worker to platform").reduce((t, j) => t + j.ledger.duePaise, 0);
  const toWorker = outstanding.filter((j) => j.ledger.direction !== "Worker to platform").reduce((t, j) => t + j.ledger.duePaise, 0);
  const j = sel && done.find((x) => x._id === sel);
  const s = j && settled(j._id);
  const close = () => (setSel(null), setRef(""), setAdj({ amount: "", reason: "" }), setErr(""));
  return (
    <>
      <PageHeader title="Settlements" description="Cash collected by workers and the amounts owed between workers and EasyFIX." />
      <Metrics
        items={[
          { label: "Collectable from workers", value: inrPaise(toPlatform), tone: "lavender", to: here + "Pending&direction=Worker%20to%20platform" },
          { label: "Payable to workers", value: inrPaise(toWorker), tone: "steel", to: here + "Pending&direction=Platform%20to%20worker" },
          { label: "Settled", value: done.filter((x) => settled(x._id)).length, tone: "sage", to: here + "Settled" },
          { label: "Pending settlements", value: outstanding.length, to: here + "Pending" },
        ]}
      />
      <Toolbar onReset={() => (setQ(""), setF(blank))} resetDisabled={!q && !Object.values(f).some(Boolean)}>
        <SearchBox value={q} onChange={setQ} label="Search settlements" placeholder="Search booking or worker" />
        <DateRange f={f} setF={setF} />
        <Select label="Settlement status" all="All statuses" value={f.status} onChange={(v) => setF({ ...f, status: v })} options={uniq([...done.map(state), "Pending", "Settled"])} />
        <Select label="Transfer direction" all="All directions" value={f.direction} onChange={(v) => setF({ ...f, direction: v })} options={uniq([...done.map((x) => x.ledger?.direction), "Worker to platform", "Platform to worker"])} />
      </Toolbar>
      <FigureNote list={list} />
      <RecordCards
        caption="Settlements"
        table={{ totals: { collected: total((x) => x.ledger?.workerHeldPaise), net: total((x) => x.ledger?.netPaise) } }}
        icon={Wallet}
        rows={rows}
        onOpen={(x) => setSel(x._id)}
        rowLabel={() => "Open settlement"}
        initialSort={{ key: "at", dir: "desc" }}
        columns={[
          { key: "ref", label: "Booking ID", slot: "subtitle", render: (x) => <Ref id={x._id} /> },
          { key: "at", label: "Completed", sort: paidAt, render: (x) => day(paidAt(x)) },
          { key: "worker", label: "Worker", slot: "title", sort: (x) => x.workerName || "", render: (x) => x.workerName || workerName(d, x.worker) },
          { key: "collected", label: "Collected", slot: "stat", render: (x) => (x.ledger ? inrPaise(x.ledger.workerHeldPaise) : "—") },
          { key: "net", label: "Earnings", slot: "stat", render: (x) => (x.ledger ? inrPaise(x.ledger.netPaise) : "—") },
          { key: "dir", more: true, label: "Direction", render: (x) => x.ledger?.direction || "—" },
          { key: "due", label: "Amount due", slot: "stat", sort: (x) => x.ledger?.duePaise || 0, render: (x) => (x.ledger ? inrPaise(x.ledger.duePaise) : "—") },
          { key: "status", label: "Status", slot: "tag", sort: state, render: (x) => <Status value={state(x)} tone={state(x) === "Reconciliation required" ? "danger" : undefined} /> },
        ]}
      />
      {j && (
        <Dialog
          open
          onClose={close}
          size="md"
          icon={Wallet}
          eyebrow="Settlement"
          title={i18n.t("Booking ID:") + " " + j._id.slice(-6).toUpperCase()}
          subtitle={i18n.t("{{service}} by {{name}}", { service: i18n.t(jobTitle(j)), name: j.workerName || workerName(d, j.worker) })}
          footer={
            <>
              <button type="button" className="ef-btn ef-btn-secondary" onClick={close}>
                {t("Close")}
              </button>
              {state(j) === "Pending" && (
                <button type="button" className="ef-btn ef-btn-primary" disabled={ref.trim().length < 2} onClick={() => setConfirm(true)}>
                  {t("Record settlement")}
                </button>
              )}
            </>
          }
        >
          {err && (
            <p className="ef-note" data-tone="danger" role="alert">
              {err}
            </p>
          )}
          <Section title="Amounts" icon={Receipt}>
            <Fields
              columns={2}
              items={
                j.ledger
                  ? [
                      ["Customer payment", inrPaise(j.ledger.grossPaise)],
                      ["Platform commission", inrPaise(j.ledger.commissionPaise)],
                      ["Worker earnings", inrPaise(j.ledger.netPaise)],
                      ["Collected by worker", inrPaise(j.ledger.workerHeldPaise)],
                      ["Transfer direction", j.ledger.direction],
                      ["Settlement amount", <b>{inrPaise(j.ledger.duePaise)}</b>],
                      ["Status", <Status value={state(j)} />],
                      s && ["Receipt reference", s.reference],
                      s && ["Settled", when(s.at)],
                    ]
                  : [["Status", "This booking has no balanced ledger and needs reconciliation."]]
              }
            />
          </Section>
          {!!j.adjustments?.length && (
            <Section title="Adjustments" icon={History}>
              <ul className="ef-list">
                {j.adjustments.map((a, i) => (
                  <li key={i} className="ef-list-item">
                    <span>{a.reason}</span>
                    <b>{inrPaise(a.amountPaise)}</b>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {state(j) === "Pending" && !j.legacyFinance && (
            <>
              <Section title="Record an adjustment" description="Use a negative amount to reduce what is owed.">
                <form
                  className="ef-form-grid"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setErr("");
                    call(send, "action/" + j._id, { action: "Adjust", text: adj.reason, amountPaise: Math.round(Number(adj.amount) * 100) }).then(() => setAdj({ amount: "", reason: "" }), (x) => setErr(x.message));
                  }}
                >
                  <label className="ef-label">
                    {t("Amount (₹, signed)")}{" "}<span className="ef-req">*</span>
                    <input required type="number" step="0.01" value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value })} />
                  </label>
                  <label className="ef-label">
                    {t("Reason or reference")}{" "}<span className="ef-req">*</span>
                    <input required value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} />
                  </label>
                  <div className="ef-form-actions ef-span">
                    <button className="ef-btn ef-btn-secondary">{t("Record adjustment")}</button>
                  </div>
                </form>
              </Section>
              <label className="ef-label">
                {t("External receipt reference")}{" "}<span className="ef-req">*</span>
                <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder={t("Cash receipt or bank transfer reference")} />
              </label>
            </>
          )}
        </Dialog>
      )}
      <Confirm
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Record this settlement?"
        message={j?.ledger ? `${j.ledger.direction}: ${inrPaise(j.ledger.duePaise)}, reference ${ref}. This cannot be undone.` : ""}
        tone="primary"
        confirmLabel="Record settlement"
        onConfirm={() => call(send, "action/" + j._id, { action: "Settle", text: ref }).then(close)}
      />
    </>
  );
}

// ---------------- Commissions ----------------
export function AdminCommissions({ d, send }) {
  const [jobId, setJobId] = useHashRecord("booking");
  const list = useFigureList(d.jobs);
  const [q, setQ] = useState("");
  const blank = { from: "", to: "", worker: "" };
  const [f, setF] = useRouteFilters(blank);
  const from = dayStart(f.from), to = dayStart(f.to);
  const jobOf = (id) => (d.jobs || []).find((j) => j._id === id);
  const all = (d.commissions || []).map((c) => ({ ...c, job: jobOf(c._id) }));
  const amt = (c) => (c.amountPaise != null ? c.amountPaise : Math.round((c.amount || 0) * 100));
  const rows = all.filter((c) => list.has(c._id) && inRange(c.at || c.job?.created || 0, from, to) && (!f.worker || c.worker === f.worker) && matches(q, c._id, workerName(d, c.worker), c.job?.service, c.job?.serviceName));
  const sum = rows.reduce((t, c) => t + amt(c), 0);
  return (
    <>
      <PageHeader title="Platform Commissions" count={all.length} description={i18n.t("Platform commission on completed services (current rate {{rate}}%).", { rate: d.settings?.commission ?? "—" })} />
      <Metrics
        items={[
          { label: "Commission in view", value: inrPaise(sum), tone: "lavender", onClick: toList },
          { label: "Bookings", value: rows.length, tone: "steel", onClick: toList },
          { label: "Average per booking", value: rows.length ? inrPaise(Math.round(sum / rows.length)) : "—", tone: "sage", onClick: toList },
        ]}
      />
      <Toolbar onReset={() => (setQ(""), setF(blank))} resetDisabled={!q && !Object.values(f).some(Boolean)}>
        <SearchBox value={q} onChange={setQ} label="Search commissions" placeholder="Search booking, worker or service" />
        <DateRange f={f} setF={setF} />
        <Select label="Worker" all="All workers" value={f.worker} onChange={(v) => setF({ ...f, worker: v })} options={uniq(all.map((c) => c.worker)).map((id) => [id, workerName(d, id)])} />
      </Toolbar>
      <FigureNote list={list} />
      <RecordCards
        caption="Commissions"
        table={{ totals: { gross: total((c) => c.job?.ledger?.grossPaise), amount: total(amt) } }}
        icon={Wallet}
        onOpen={(c) => (c.job ? setJobId(c._id) : false)}
        detail={{ eyebrow: "Commission", icon: Wallet }}
        rowLabel={() => "Open commission booking"}
        rows={rows}
        initialSort={{ key: "at", dir: "desc" }}
        columns={[
          { key: "ref", label: "Booking ID", slot: "subtitle", render: (c) => <Ref id={c._id} /> },
          { key: "at", label: "Date", sort: (c) => c.at || c.job?.created || 0, render: (c) => day(c.at || c.job?.created) },
          { key: "service", label: "Service", slot: "title", render: (c) => jobTitle(c.job) || "Booking not found" },
          { key: "worker", label: "Worker", sort: (c) => workerName(d, c.worker), render: (c) => workerName(d, c.worker) },
          { key: "gross", label: "Payment", slot: "stat", render: (c) => (c.job?.ledger ? inrPaise(c.job.ledger.grossPaise) : "—") },
          { key: "amount", label: "Commission", slot: "stat", sort: amt, render: (c) => inrPaise(amt(c)) },
        ]}
      />
      {jobId && jobOf(jobId) && <BookingDetails j={jobOf(jobId)} d={d} send={send} onClose={() => setJobId(null)} />}
    </>
  );
}

// ---------------- Disputes ----------------
export function AdminDisputes({ d, send }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [status, setStatus] = useRouteValue("status", "");
  const [tab, setTab] = useRouteValue("tab", "disputes");
  const [sel, setSel] = useState(null);
  const [text, setText] = useState("");
  const [confirm, setConfirm] = useState(null);
  const [jobId, setJobId] = useState(null);
  const jobOf = (id) => (d.jobs || []).find((j) => j._id === id);
  const list = useFigureList(d.refunds);
  const here = adminBase() + "/Disputes?";
  const disputes = (d.disputes || []).filter((x) => (!status || (status === "__closed__" ? x.status !== "Open" : x.status === status)) && matches(q, x.job, x.reason, jobOf(x.job)?.customerName, jobOf(x.job)?.service, jobOf(x.job)?.serviceName));
  const refunds = (d.refunds || []).filter((x) => list.has(x.job) && (!status || (status === "__closed__" ? x.status !== "Requested" : x.status === status)) && matches(q, x.job, x.reason, jobOf(x.job)?.customerName));
  const item = sel && (sel.type === "dispute" ? (d.disputes || []).find((x) => x._id === sel.id) : (d.refunds || []).find((x) => x._id === sel.id));
  const job = item && jobOf(item.job);
  const openCase = item && (sel.type === "dispute" ? item.status === "Open" : item.status === "Requested");
  const actions = sel?.type === "dispute" ? [["Resolve", "Resolve dispute", "primary"], ["Uphold", "Uphold customer complaint", "danger"]] : [["ApproveRefund", "Approve refund", "primary"], ["RejectRefund", "Reject refund", "danger"]];
  const close = () => (setSel(null), setText(""));
  const caseCols = (type) => [
    { key: "job", label: "Booking ID", slot: "subtitle", render: (x) => <Ref id={x.job} /> },
    { key: "customer", label: "Customer", render: (x) => jobOf(x.job)?.customerName || "—" },
    { key: "service", label: "Service", slot: "title", render: (x) => jobTitle(jobOf(x.job)) || "Booking" },
    ...(type === "refund" ? [{ key: "amount", label: "Amount", align: "right", render: (x) => inr(x.amount) }] : []),
    { key: "reason", more: true, label: "Reason", slot: "text", render: (x) => x.reason },
    { key: "at", label: "Raised", sort: (x) => x.at || 0, render: (x) => (x.at ? day(x.at) : "—") },
    { key: "status", label: "Status", slot: "tag", sort: (x) => x.status, render: (x) => <Status value={x.status} /> },
  ];
  return (
    <>
      <PageHeader title="Disputes" description="Customer complaints and refund requests." />
      <Metrics
        items={[
          { label: "Open disputes", value: (d.disputes || []).filter((x) => x.status === "Open").length, tone: "lavender", to: here + "status=Open" },
          { label: "Refunds requested", value: (d.refunds || []).filter((x) => x.status === "Requested").length, tone: "steel", to: here + "tab=refunds&status=Requested" },
          { label: "Resolved disputes", value: (d.disputes || []).filter((x) => x.status !== "Open").length, tone: "sage", to: here + "status=__closed__" },
        ]}
      />
      <Toolbar onReset={() => (setQ(""), setStatus(""))} resetDisabled={!q && !status}>
        <SearchBox value={q} onChange={setQ} label="Search cases" placeholder="Search booking, customer or reason" />
        <Select label="Case status" all="All statuses" value={status} onChange={setStatus} options={[...uniq([...(d.disputes || []), ...(d.refunds || [])].map((x) => x.status)), ["__closed__", "Decided"]]} />
      </Toolbar>
      <FigureNote list={list} />
      <Tabs
        value={tab}
        onChange={setTab}
        label="Case types"
        tabs={[
          { id: "disputes", label: "Disputes", badge: disputes.length, render: () => <RecordCards caption="Disputes" icon={Scale} rowLabel={() => "Open dispute"} rows={disputes} columns={caseCols("dispute")} onOpen={(x) => setSel({ type: "dispute", id: x._id })} empty="No disputes." /> },
          { id: "refunds", label: "Refunds", badge: refunds.length, render: () => <RecordCards caption="Refunds" icon={Scale} rowLabel={() => "Open refund request"} rows={refunds} columns={caseCols("refund")} onOpen={(x) => setSel({ type: "refund", id: x._id })} empty="No refund requests." /> },
        ]}
      />
      {item && (
        <Dialog
          open
          onClose={close}
          icon={Scale}
          eyebrow={sel.type === "dispute" ? "Dispute" : "Refund request"}
          title={i18n.t(sel.type === "dispute" ? "Dispute, booking {{id}}" : "Refund request, booking {{id}}", { id: item.job.slice(-6).toUpperCase() })}
          subtitle={job ? i18n.t("{{service}} for {{name}}", { service: i18n.t(jobTitle(job)), name: job.customerName || i18n.t("customer") }) : ""}
          footer={
            <>
              {job && (
                <button type="button" className="ef-btn ef-btn-secondary" onClick={() => setJobId(job._id)}>
                  {t("View booking")}
                </button>
              )}
              {openCase &&
                actions.map(([action, label, tone]) => (
                  <button key={action} type="button" className={tone === "danger" ? "ef-btn ef-btn-danger-outline" : "ef-btn ef-btn-primary"} disabled={text.trim().length < 2} title={text ? "" : t("Enter a note first")} onClick={() => setConfirm({ action, label, tone })}>
                    {label}
                  </button>
                ))}
              {!openCase && (
                <button type="button" className="ef-btn ef-btn-primary" onClick={close}>
                  {t("Done")}
                </button>
              )}
            </>
          }
        >
          <Section title="Case summary" icon={Scale}>
            <Fields
              columns={2}
              items={[
                ["Status", <Status value={item.status} />],
                ["Raised", item.at ? when(item.at) : "—"],
                ["Customer", job?.customerName],
                ["Worker", job?.workerName],
                sel.type === "refund" && ["Amount", inr(item.amount)],
                ["Booking status", job ? <Status value={job.status} /> : "—"],
                ["Reason", item.reason],
                (item.resolution || item.decision) && ["Decision", item.resolution || item.decision],
              ]}
            />
          </Section>
          {sel.type === "dispute" && <Attachments kind="dispute" id={item._id} title="Evidence" />}
          {openCase && (
            <Section title="Decision" icon={FileText}>
              <label className="ef-label">
                {sel.type === "dispute" ? t("Resolution note") : t("Decision reason")} <span className="ef-req">*</span>
                <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
              </label>
            </Section>
          )}
        </Dialog>
      )}
      <Confirm
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={(confirm?.label || "") + "?"}
        message="The customer and worker are notified. This cannot be undone."
        tone={confirm?.tone === "danger" ? "danger" : "primary"}
        confirmLabel={confirm?.label}
        onConfirm={() => call(send, "action/" + item._id, { action: confirm.action, text }).then(close)}
      />
      {jobId && jobOf(jobId) && <BookingDetails j={jobOf(jobId)} d={d} send={send} onClose={() => setJobId(null)} />}
    </>
  );
}

// ---------------- Reports ----------------
const REPORTS = [
  ["Bookings", [["requests", "Service requests"], ["categories", "Service categories"], ["localities", "Localities"], ["cancellations", "Cancellations"]]],
  ["Workforce", [["workers", "Workers"], ["verification", "Verification"]]],
  ["Customers", [["customers", "Customers"], ["disputes", "Disputes"]]],
  ["Finance", [["revenue", "Revenue"], ["commissions", "Commissions"], ["earnings", "Worker earnings"], ["settlements", "Settlements"]]],
];
const FILTERABLE = ["requests", "categories", "localities", "cancellations"];

export function AdminReports({ d, catalog }) {
  const { t } = useTranslation();
  const [kind, setKind] = useRouteValue("kind", "requests");
  const [f, setF] = useState({ start: "", end: "", area: "", service: "" });
  const [msg, setMsg] = useState({ text: "", tone: "" });
  const [busy, setBusy] = useState(false);
  const jobs = d.jobs || [];
  const services = (catalog?.services || d.allServices || []).map((x) => x._id);
  const totals = services.map((s) => {
    const rows = jobs.filter((j) => j.service === s);
    return { _id: s, bookings: rows.length, completed: rows.filter((j) => j.status === "Completed").length, cash: rows.filter((j) => j.paymentStatus === "Paid").reduce((t, j) => t + (j.paidPaise || 0), 0) };
  });
  const download = async (e) => {
    e.preventDefault();
    const params = Object.fromEntries(Object.entries(FILTERABLE.includes(kind) ? f : { start: f.start, end: f.end }).filter(([, v]) => v));
    if (chosenLocation()) params.location = chosenLocation();
    setBusy(true);
    setMsg({ text: "", tone: "" });
    try {
      const blob = await api.get("/reports/" + kind, { params, responseType: "blob" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = kind + ".csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      setMsg({ text: "Report generated.", tone: "success" });
    } catch {
      setMsg({ text: "Unable to export. Check the dates and your access.", tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader title="Reports" description="Download operational and financial reports as CSV files." />
      <div className="ef-workspace ef-workspace-even">
        <Section title="Export a report">
          <form className="ef-form-grid" onSubmit={download}>
            <label className="ef-label ef-span">
              {t("Report")}
              <select aria-label={t("Report")} value={kind} onChange={(e) => setKind(e.target.value)}>
                {REPORTS.map(([group, items]) => (
                  <optgroup key={group} label={group}>
                    {items.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label className="ef-label">
              {t("From")}
              <input type="date" name="start" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />
            </label>
            <label className="ef-label">
              {t("Through")}
              <input type="date" name="end" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} />
            </label>
            {FILTERABLE.includes(kind) && (
              <>
                <label className="ef-label">
                  {t("Locality")}
                  <select value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })}>
                    <option value="">{t("All localities")}</option>
                    {(catalog?.areas || (d.areas || []).map((a) => a._id)).map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                </label>
                <label className="ef-label">
                  {t("Service")}
                  <select value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })}>
                    <option value="">{t("All services")}</option>
                    {services.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <div className="ef-form-actions ef-span">
              <button className="ef-btn ef-btn-primary" disabled={busy}>
                <Download size={15} /> {busy ? t("Preparing…") : t("Download CSV")}
              </button>
              {msg.text && (
                <output className="ef-note" data-tone={msg.tone}>
                  {msg.text}
                </output>
              )}
            </div>
          </form>
        </Section>
        <Section title="Available reports">
          <dl className="ef-report-groups">
            {REPORTS.map(([group, items]) => (
              <div key={group}>
                <dt>{i18n.t(group)}</dt>
                <dd>{items.map(([, l]) => i18n.t(l)).join(", ")}</dd>
              </div>
            ))}
          </dl>
        </Section>
      </div>
      <Section title="All-time category totals">
        <DataTable
          caption="Category totals"
          rows={totals}
          initialSort={{ key: "bookings", dir: "desc" }}
          columns={[
            { key: "name", label: "Category", sort: (x) => x._id, render: (x) => <b>{i18n.t(x._id)}</b> },
            { key: "bookings", label: "Bookings", align: "right", sort: (x) => x.bookings, render: (x) => x.bookings },
            { key: "completed", label: "Completed", align: "right", sort: (x) => x.completed, render: (x) => x.completed },
            { key: "cash", label: "Cash collected", align: "right", sort: (x) => x.cash, render: (x) => inrPaise(x.cash) },
          ]}
        />
      </Section>
    </>
  );
}
