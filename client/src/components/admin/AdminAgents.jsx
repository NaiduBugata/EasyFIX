// Admin agent directory (cards), Add Agent window and the agent profile window.
import LocalityChecklist from "../locations/LocalityChecklist";
import { listed } from "../../locales";
import i18n from "i18next";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ClipboardList, History, IdCard, LayoutGrid, MapPin, Plus, UserPlus, UserRound, Users } from "lucide-react";
import { z } from "zod";
import { FigureNote, useFigureList } from "./FigureList";
import { inApplicationGroup } from "./groups";
import { useHashRecord, useRouteFilters, useRouteFlag } from "./route";
import PasswordInput from "../PasswordInput";
import PhoneNumberInput from "../PhoneNumberInput";
import { AccountSecurity } from "./DetailParts";
import { WorkerDetails, agentLabel, appFor, verificationOf } from "./AdminWorkers";
import {
  ActionMenu,
  Avatar,
  Confirm,
  DataTable,
  DetailHeader,
  Dialog,
  Empty,
  MiniStats,
  Fields,
  PageHeader,
  SearchBox,
  Section,
  Select,
  Status,
  Tabs,
  Toolbar,
  call,
  day,
  matches,
  uniq,
  when,
  cardOpen,
} from "./ui";

const localitiesOf = (d, id) => (d.agentAssignments || []).filter((a) => a.agent === id && a.active !== false).map((a) => a.locality).sort();

function AddAgent({ d, send, open, onClose, onCreated }) {
  const { t } = useTranslation();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [areas, setAreas] = useState([]);
  const close = () => (setAreas([]), setErr(""), onClose());
  async function submit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const data = { ...Object.fromEntries(f), area: areas[0], areas };
    for (const k of ["name", "phone", "username", "email"]) if (data[k]) data[k] = data[k].trim();
    if (!areas.length) return setErr("Select at least one active locality.");
    if (data.email && !z.string().email().safeParse(data.email).success) return setErr("Enter a valid email address.");
    setBusy(true);
    setErr("");
    try {
      const r = await call(send, "admin/agents", data);
      form.reset();
      onCreated(i18n.t("Agent created. {{user}} is assigned to {{areas}}. Share the temporary password privately.", { user: r.username, areas: r.areas.join(", ") }));
      close();
    } catch (x) {
      setErr(x.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={close}
      size="md"
      icon={UserPlus}
      title="Add agent"
      subtitle="Create a verification agent and assign their localities."
      footer={
        <>
          <button type="button" className="ef-btn ef-btn-secondary" onClick={close}>
            {t("Cancel")}
          </button>
          <button type="submit" form="ef-add-agent" className="ef-btn ef-btn-primary" disabled={busy}>
            {busy ? t("Creating…") : t("Create agent")}
          </button>
        </>
      }
    >
      <form id="ef-add-agent" className="ef-form-grid" onSubmit={submit}>
        {err && (
          <p className="ef-note ef-span" data-tone="danger" role="alert">
            {t(err)}
          </p>
        )}
        <label className="ef-label">
          {t("Full name")}{" "}<span className="ef-req">*</span>
          <input data-autofocus name="name" required minLength={2} maxLength={80} />
        </label>
        <label className="ef-label">
          {t("Username")}{" "}<span className="ef-req">*</span>
          <input name="username" required pattern="[A-Za-z][A-Za-z0-9_.\-]{2,39}" title={t("3-40 characters starting with a letter")} autoComplete="off" />
        </label>
        <label className="ef-label">
          {t("Mobile number")}{" "}<span className="ef-req">*</span>
          <PhoneNumberInput name="phone" required autoComplete="off" />
        </label>
        <label className="ef-label">
          {t("Email")}
          <input type="email" name="email" maxLength={254} />
        </label>
        <label className="ef-label ef-span">
          {t("Temporary password")}{" "}<span className="ef-req">*</span>
          <PasswordInput name="password" autoComplete="new-password" minLength={12} maxLength={128} required placeholder="At least 12 characters" />
        </label>
        <div className="ef-label ef-span">
          <span>
            {t("Localities")}{" "}<span className="ef-req">*</span>
          </span>
          <LocalityChecklist items={d.areas} value={areas} onChange={setAreas} label="Localities" />
          <span className="ef-muted">{t("Only active service locations are listed. Add new ones on the Service Locations page.")}</span>
        </div>
      </form>
    </Dialog>
  );
}

export function AgentDetails({ a, d, send, onClose }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("overview");
  const [confirm, setConfirm] = useState(null);
  const [loc, setLoc] = useState([]);
  const [workerId, setWorkerId] = useState(null);
  const locs = localitiesOf(d, a._id);
  const apps = (d.applications || []).filter((x) => x.agent === a._id);
  const wl = (d.agentWorkloads || []).find((x) => x.agent === a._id) || {};
  const [kind, setKind] = useState("");
  // The applications a figure counts are listed under Assigned Workers.
  const show = (group) => () => (setKind(group), setTab("workers"));
  const workers = kind
    ? apps.filter((x) => kind === "all" || inApplicationGroup(x, kind)).map((x) => (d.workers || []).find((w) => w._id === x.worker) || { _id: x.worker, name: x.workerName, requested: x.profession, area: x.locality, allocatedAt: x.allocatedAt })
    : (d.workers || []).filter((w) => w.agent === a._id);
  const history = (d.allocationHistory || []).filter((h) => h.agent === a._id || h.previousAgent === a._id);
  const wname = (id, fb) => (d.workers || []).find((w) => w._id === id)?.name || fb || "Worker record not found";
  const tabs = [
    {
      id: "overview",
      label: "Overview",
      icon: LayoutGrid,
      render: () => (
        <>
          <MiniStats
            items={[
              { label: "Allocated applications", value: wl.totalAllocated ?? apps.length, tone: "lavender", onClick: show("all") },
              { label: "Pending verifications", value: wl.unresolved ?? apps.filter((x) => !x.closed).length, tone: "steel", onClick: show("open") },
              { label: "Completed verifications", value: apps.filter((x) => x.closed).length, tone: "sage", onClick: show("closed") },
              { label: "Correction required", value: wl.correctionRequired ?? 0, onClick: show("correction") },
            ]}
          />
          <div className="ef-split">
            <Section title="Profile information" icon={UserRound}>
              <Fields
                items={[
                  ["Full name", a.name],
                  ["Username", a.username],
                  ["Mobile number", a.phone ? <a className="ef-link" href={"tel:" + a.phone}>{a.phone}</a> : null],
                  ["Email address", a.email],
                  ["Registration date", a.created ? when(a.created) : "Not recorded"],
                ]}
              />
            </Section>
            <Section title="Account information" icon={IdCard}>
              <Fields
                items={[
                  ["Role", "Verification agent"],
                  ["Account status", <Status value={a.active ? "Active" : "Suspended"} />],
                  ["Workload status", <Status value={wl.workloadStatus || (a.active ? "Available" : "Inactive")} />],
                  ["Last allocation", a.lastAllocatedAt ? when(a.lastAllocatedAt) : "Never"],
                ]}
              />
            </Section>
          </div>
          <Section title="Assigned localities" icon={MapPin} actions={<button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" onClick={() => setTab("localities")}>{t("Manage localities")}</button>}>
            {locs.length ? (
              <div className="ef-tags">
                {locs.map((l) => (
                  <span key={l} className="ef-tag">
                    {l}
                  </span>
                ))}
              </div>
            ) : (
              <p className="ef-muted">{t("No localities assigned.")}</p>
            )}
          </Section>
          <AccountSecurity target={a._id} name={a.name} />
        </>
      ),
    },
    {
      id: "workload",
      label: "Workload",
      icon: ClipboardList,
      render: () => (
        <>
          <MiniStats
            items={[
              { label: "Total allocated", value: wl.totalAllocated ?? apps.length, tone: "lavender", onClick: show("all") },
              { label: "Unresolved", value: wl.unresolved ?? apps.filter((x) => !x.closed).length, tone: "steel", onClick: show("open") },
              { label: "Pending documents", value: wl.pendingDocument ?? 0, onClick: show("documents") },
              { label: "Pending physical", value: wl.pendingPhysical ?? 0, onClick: show("physical") },
              { label: "Completed", value: apps.filter((x) => x.closed).length, tone: "sage", onClick: show("closed") },
            ]}
          />
          <Section title="Verification workload" icon={ClipboardList}>
          <Fields columns={3} items={[["Workload status", <Status value={wl.workloadStatus || (a.active ? "Available" : "Inactive")} />], ["Correction required", wl.correctionRequired ?? 0], ["Last allocation", a.lastAllocatedAt ? when(a.lastAllocatedAt) : "Never"]]} />
          </Section>
        </>
      ),
    },
    {
      id: "workers",
      label: "Assigned Workers",
      icon: Users,
      badge: workers.length,
      render: () => (
        <DataTable
          caption="Assigned workers"
          empty={kind ? undefined : "No workers are assigned to this agent."}
          onRowClick={(w) => setWorkerId(w._id)}
          rowLabel={(w) => i18n.t("Open") + " " + w.name}
          rows={workers}
          columns={[
            { key: "name", label: "Worker", sort: (w) => w.name, render: (w) => <b>{w.name}</b> },
            { key: "prof", label: "Profession", render: (w) => (w.requested && listed([w.requested])) || listed(w.skills) },
            { key: "area", label: "Locality", sort: (w) => w.area, render: (w) => w.area },
            { key: "ver", label: "Verification", render: (w) => <Status value={verificationOf(w, appFor(d, w))} /> },
            { key: "alloc", label: "Allocated", sort: (w) => w.allocatedAt || 0, render: (w) => when(w.allocatedAt || appFor(d, w)?.allocatedAt) },
          ]}
        />
      ),
    },
    {
      id: "localities",
      label: "Locality Management",
      icon: MapPin,
      badge: locs.length,
      render: () => (
        <>
          <Section title="Assigned localities" icon={MapPin}>
            {locs.length ? (
              <ul className="ef-list">
                {locs.map((l) => (
                  <li key={l} className="ef-list-item">
                    <b>{l}</b>
                    <button type="button" className="ef-btn ef-btn-danger-outline ef-btn-sm" onClick={() => setConfirm({ remove: l })}>
                      {t("Remove")}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ef-muted">{t("No localities assigned.")}</p>
            )}
          </Section>
          <Section title="Add localities" icon={Plus}>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                for (const locality of loc) await call(send, "agent-assignments", { agent: a._id, locality, action: "add" }).catch(() => {});
                setLoc([]);
              }}
            >
              <LocalityChecklist items={d.areas} value={loc} onChange={setLoc} exclude={locs} label="Localities to add" />
              <div className="ef-form-actions mt-3">
                <button className="ef-btn ef-btn-primary" disabled={!loc.length}>
                  {t("Add")}{" "}{t(loc.length === 1 ? "locality" : "localities")}
                </button>
              </div>
            </form>
          </Section>
        </>
      ),
    },
    {
      id: "history",
      label: "Allocation History",
      icon: History,
      badge: history.length,
      render: () => (
        <DataTable
          caption="Allocation history"
          empty="No allocation events for this agent."
          initialSort={{ key: "at", dir: "desc" }}
          rows={history}
          columns={[
            { key: "at", label: "Time", sort: (h) => h.at, render: (h) => when(h.at) },
            { key: "worker", label: "Worker", render: (h) => wname(h.worker, h.workerName) },
            { key: "locality", label: "Locality", render: (h) => h.locality },
            { key: "method", label: "Method", render: (h) => (h.previousAgent === a._id && h.agent !== a._id ? i18n.t("Moved to") + " " + agentLabel(d, h.agent, h.agentName) : h.method === "manual" ? "Manual" : h.method === "retained" ? "Retained" : "Automatic") },
            { key: "reason", label: "Reason", nowrap: false, render: (h) => h.reason || "—" },
          ]}
        />
      ),
    },
  ];
  const openWorker = workerId && (d.workers || []).find((w) => w._id === workerId);
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        label={i18n.t("Agent profile:") + " " + a.name}
        header={
          <DetailHeader
            avatar={a.name}
            eyebrow="Verification agent"
            title={a.name}
            status={<Status value={a.active ? "Active" : "Suspended"} />}
            meta={[a.phone, locs.length ? i18n.t(locs.length === 1 ? "{{n}} locality" : "{{n}} localities", { n: locs.length }) : i18n.t("No locality")]}
            stats={[
              { label: "Assigned workers", value: workers.length },
              { label: "Last allocation", value: a.lastAllocatedAt ? day(a.lastAllocatedAt) : "Never" },
            ]}
          />
        }
        footer={
          <>
            <div className="ef-foot-sep">
              <button type="button" className={a.active ? "ef-btn ef-btn-danger-outline" : "ef-btn ef-btn-secondary"} onClick={() => setConfirm({ status: a.active ? "Suspend" : "Reactivate" })}>
                {a.active ? t("Suspend account") : t("Reactivate account")}
              </button>
            </div>
            <button type="button" className="ef-btn ef-btn-primary" onClick={onClose}>
              {t("Done")}
            </button>
          </>
        }
      >
        <Tabs tabs={tabs} value={tab} onChange={(id) => (setTab(id), setKind(""))} label="Agent profile sections" />
      </Dialog>
      <Confirm
        open={!!confirm?.status}
        onClose={() => setConfirm(null)}
        title={confirm?.status === "Suspend" ? "Suspend this agent?" : "Reactivate this agent?"}
        message={confirm?.status === "Suspend" ? "Their open applications are reallocated to other agents in the same localities." : "The agent can sign in and receive allocations again."}
        tone={confirm?.status === "Suspend" ? "danger" : "primary"}
        confirmLabel={confirm?.status === "Suspend" ? "Suspend" : "Reactivate"}
        onConfirm={() => call(send, "action/" + a._id, { action: confirm.status })}
      />
      <Confirm
        open={!!confirm?.remove}
        onClose={() => setConfirm(null)}
        title={i18n.t("Remove") + " " + (confirm?.remove || "") + "?"}
        message="Open applications in this locality are reallocated to another eligible agent."
        confirmLabel="Remove locality"
        onConfirm={() => call(send, "agent-assignments", { agent: a._id, locality: confirm.remove, action: "remove" })}
      />
      {openWorker && <WorkerDetails w={openWorker} d={d} send={send} onClose={() => setWorkerId(null)} />}
    </>
  );
}

export default function AdminAgents({ d, send }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const blank = { area: "", status: "", workload: "", sort: "name" };
  const [f, setF] = useRouteFilters(blank);
  const [adding, setAdding] = useRouteFlag("add");
  const [notice, setNotice] = useState("");
  const [openId, setOpen] = useHashRecord("agent");
  const list = useFigureList(d.accounts);
  const agents = (d.accounts || []).filter((a) => a.role === "agent");
  const wl = (id) => (d.agentWorkloads || []).find((x) => x.agent === id) || {};
  const rows = useMemo(() => {
    const r = agents.filter(
      (a) =>
        list.has(a._id) &&
        (!f.area || localitiesOf(d, a._id).includes(f.area)) &&
        (!f.status || (a.active ? "Active" : "Suspended") === f.status) &&
        (!f.workload || wl(a._id).workloadStatus === f.workload) &&
        matches(q, a.name, a.phone, a.username, a.email),
    );
    const key = { name: (a) => a.name || "", workload: (a) => -(wl(a._id).unresolved || 0), recent: (a) => -(a.lastAllocatedAt || 0) }[f.sort];
    return r.sort((x, y) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0));
  }, [agents, f, q, d.agentWorkloads, d.agentAssignments, list.of, list.ids]);
  const open = openId && agents.find((a) => a._id === openId);
  return (
    <>
      <PageHeader
        title="Agents"
        count={agents.length}
        description="Verification agents, their localities and current workload."
        actions={
          <button type="button" className="ef-btn ef-btn-primary" onClick={() => (setNotice(""), setAdding(true))}>
            <Plus size={16} />{" "}{t("Add Agent")}
          </button>
        }
      />
      {notice && (
        <p className="ef-note" data-tone="success" role="status">
          {notice}
        </p>
      )}
      <Toolbar onReset={() => (setQ(""), setF(blank))} resetDisabled={!q && !f.area && !f.status && !f.workload && f.sort === "name"}>
        <SearchBox value={q} onChange={setQ} label="Search agents" placeholder="Search name, phone or username" />
        <Select label="Locality" all="All localities" value={f.area} onChange={(v) => setF({ ...f, area: v })} options={uniq((d.agentAssignments || []).map((x) => x.locality))} />
        <Select label="Account status" all="All accounts" value={f.status} onChange={(v) => setF({ ...f, status: v })} options={["Active", "Suspended"]} />
        <Select label="Workload" all="All workloads" value={f.workload} onChange={(v) => setF({ ...f, workload: v })} options={["Available", "Occupied", "Inactive"]} />
        <Select label="Sort by" all={null} value={f.sort} onChange={(v) => setF({ ...f, sort: v })} options={[["name", "Name"], ["workload", "Most open applications"], ["recent", "Most recent allocation"]]} />
      </Toolbar>
      <FigureNote list={list} />
      {rows.length ? (
        <div className="ef-card-grid" role="list" aria-label={t("Agents")}>
          {rows.map((a) => {
            const w = wl(a._id);
            const locs = localitiesOf(d, a._id);
            const apps = (d.applications || []).filter((x) => x.agent === a._id);
            return (
              <article key={a._id} className="ef-card ef-row-click" role="listitem" {...cardOpen(() => setOpen(a._id), a.name)}>
                <div className="ef-card-head">
                  <Avatar name={a.name} />
                  <div className="min-w-0 flex-1">
                    <h3 className="ef-card-title">{a.name}</h3>
                    <p className="ef-muted truncate" title={locs.join(", ")}>{locs.join(", ") || t("No localities assigned.")}</p>
                  </div>
                  <Status value={a.active ? "Active" : "Suspended"} />
                  <ActionMenu
                    label={i18n.t("Actions for") + " " + a.name}
                    items={[
                      a.phone && { label: i18n.t("Call") + " " + a.phone, onClick: () => (window.location.href = "tel:" + a.phone) },
                    ]}
                  />
                </div>
                <dl className="ef-card-stats">
                  <div>
                    <dt>{t("Allocated")}</dt>
                    <dd>{w.totalAllocated ?? apps.length}</dd>
                  </div>
                  <div>
                    <dt>{t("Pending")}</dt>
                    <dd>{w.unresolved ?? apps.filter((x) => !x.closed).length}</dd>
                  </div>
                  <div>
                    <dt>{t("Completed")}</dt>
                    <dd>{apps.filter((x) => x.closed).length}</dd>
                  </div>
                </dl>
              </article>
            );
          })}
        </div>
      ) : (
        <Empty title="No agents match these filters" />
      )}
      <AddAgent d={d} send={send} open={adding} onClose={() => setAdding(false)} onCreated={setNotice} />
      {open && <AgentDetails a={open} d={d} send={send} onClose={() => setOpen(null)} />}
    </>
  );
}
