// The Admin's catalog: categories, the services in them, the professions they need and their prices.
import { useMemo, useState } from "react";
import { listed } from "../../locales";
import i18n from "i18next";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Briefcase, History, IndianRupee, LayoutGrid, MapPin, Pencil, Plus, Trash2, Wrench } from "lucide-react";
import { api } from "../../services/api";
import { lengthOf, priceOf } from "../catalogPrice";
import CatalogImage, { CatalogGrid } from "../CatalogImage";
import LocalityChecklist from "../locations/LocalityChecklist";
import ImageField from "./ImageField";
import { adminBase } from "../../services/portal";
import { useRouteFilters } from "./route";
import {
  ActionMenu, Confirm, DataTable, DetailHeader, Dialog, Empty, Fields, Metrics, PageHeader, RecordCards, SearchBox, Section, Select, Status, Tabs, Timeline, Toolbar,
  call, cardOpen, inr, matches, when,
} from "./ui";

const NONE = { categories: [], services: [], professions: [] };
const nameOf = (x) => x?.name || x?._id || "";
const statusOf = (x) => (x.archived ? "Archived" : x.active === false ? "Inactive" : "Active");
const problem = (e) => (typeof e.response?.data?.detail === "string" ? e.response.data.detail : "This could not be loaded. Try again.");
const lines = (text) => [...new Set(text.split("\n").map((x) => x.trim()).filter(Boolean))];

function useCatalog() {
  const q = useQuery({ queryKey: ["admin-catalog"], queryFn: () => api.get("/admin/catalog") });
  return { data: q.data || NONE, ready: !!q.data, error: q.isError && !q.data ? problem(q.error) : "" };
}
const useRecord = (kind, id) => useQuery({ queryKey: ["admin-catalog", kind, id], queryFn: () => api.get("/admin/catalog/" + kind + "/" + encodeURIComponent(id)) });
const path = (kind, id, end = "") => "admin/catalog/" + kind + (id ? "/" + encodeURIComponent(id) : "") + end;

function Loading({ error }) {
  const { t } = useTranslation();
  return error ? <p className="ef-note" data-tone="danger" role="alert">{error}</p> : <p className="ef-muted" role="status">{t("Loading…")}</p>;
}

// ---------------- forms ----------------
function Editor({ title, subtitle, icon, onClose, onSave, children, label = "Save" }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <Dialog
      open
      size="lg"
      icon={icon}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="ef-btn ef-btn-secondary" onClick={onClose}>{t("Cancel")}</button>
          <button type="submit" form="ef-catalog-form" className="ef-btn ef-btn-primary" disabled={busy}>{busy ? t("Saving…") : label}</button>
        </>
      }
    >
      <form
        id="ef-catalog-form"
        className="ef-form-grid"
        onSubmit={async (e) => {
          e.preventDefault();
          e.stopPropagation();
          setBusy(true);
          setErr("");
          try {
            await onSave();
            onClose();
          } catch (x) {
            setErr(x.message);
            setBusy(false);
          }
        }}
      >
        {err && <p className="ef-note ef-span" data-tone="danger" role="alert">{err}</p>}
        {children}
      </form>
    </Dialog>
  );
}

function Names({ v, set, locked, noun }) {
  const { t } = useTranslation();
  return (
    <>
      <label className="ef-label">
        <span>{noun}{" "}{t("name in English")}{" "}<span className="ef-req">*</span></span>
        <input data-autofocus required minLength={2} maxLength={100} value={v.name} disabled={locked} onChange={(e) => set("name", e.target.value)} />
      </label>
      <label className="ef-label">
        {t("Name in Telugu")}
        <input lang="te" maxLength={100} value={v.te} onChange={(e) => set("te", e.target.value)} />
      </label>
      <label className="ef-label">
        {t("Description in English")}
        <textarea rows={2} maxLength={300} value={v.description} onChange={(e) => set("description", e.target.value)} />
      </label>
      <label className="ef-label">
        {t("Description in Telugu")}
        <textarea lang="te" rows={2} maxLength={300} value={v.teDescription} onChange={(e) => set("teDescription", e.target.value)} />
      </label>
    </>
  );
}

const Active = ({ v, set, children }) => (
  <label className="ef-check ef-span">
    <input type="checkbox" checked={v.active} onChange={(e) => set("active", e.target.checked)} /> {children}
  </label>
);

function Areas({ v, set, d }) {
  const { t } = useTranslation();
  const [some, setSome] = useState(v.areas.length > 0);
  return (
    <fieldset className="ef-fieldset ef-span">
      <legend>{t("Where it is offered")}</legend>
      <div className="ef-btn-row">
        <label className="ef-check"><input type="radio" name="ef-areas" checked={!some} onChange={() => (setSome(false), set("areas", []))} />{" "}{t("All active service locations")}</label>
        <label className="ef-check"><input type="radio" name="ef-areas" checked={some} onChange={() => setSome(true)} />{" "}{t("Only selected locations")}</label>
      </div>
      {some && <LocalityChecklist items={d.areas} value={v.areas} onChange={(x) => set("areas", x)} label="Service locations" />}
    </fieldset>
  );
}

function useForm(start) {
  const [v, setV] = useState(start);
  return [v, (k, x) => setV((old) => ({ ...old, [k]: x }))];
}
const common = (x) => ({ name: nameOf(x), te: x?.te || "", description: x?.description || "", teDescription: x?.teDescription || "", active: x ? x.active !== false : true });

function CategoryForm({ x, d, send, onClose }) {
  const { t } = useTranslation();
  const [v, set] = useForm({ ...common(x), fee: x?.fee ?? 199, image: x?.image || "", alt: x?.alt || "", areas: x?.areas || [], problems: (x?.problems || []).join("\n") });
  return (
    <Editor
      icon={LayoutGrid}
      title={x ? i18n.t("Edit") + " " + nameOf(x) : "Add category"}
      onClose={onClose}
      onSave={() => call(send, path("categories", x?._id), { ...v, fee: Number(v.fee), problems: lines(v.problems), rev: x?.rev ?? 0 })}
    >
      <Names v={v} set={set} noun="Category" />
      <ImageField value={v.image} alt={v.alt} send={send} onChange={(id) => set("image", id)} onAlt={(a) => set("alt", a)} />
      <label className="ef-label">
        <span>{t("Default inspection fee for new services (₹)")}{" "}<span className="ef-req">*</span></span>
        <input required type="number" min={0} max={100000} step={1} value={v.fee} onChange={(e) => set("fee", e.target.value)} />
      </label>
      <label className="ef-label">
        {t("Common problems customers can choose, one per line")}
        <textarea rows={3} value={v.problems} onChange={(e) => set("problems", e.target.value)} />
      </label>
      <Areas v={v} set={set} d={d} />
      <Active v={v} set={set}>{t("Active: customers can see this category and book its services")}</Active>
    </Editor>
  );
}

function Picks({ label, required, options, value, onChange, empty }) {
  const toggle = (id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <fieldset className="ef-fieldset">
      <legend>{i18n.t(label)} {required && <span className="ef-req">*</span>}</legend>
      <div className="ef-picks">
        {options.map((x) => (
          <label key={x._id} className="ef-check">
            <input type="checkbox" checked={value.includes(x._id)} onChange={() => toggle(x._id)} />
            <span>{x._id}{statusOf(x) !== "Active" && <small className="ef-muted"> ({statusOf(x)})</small>}</span>
          </label>
        ))}
        {!options.length && <small className="ef-muted">{empty}</small>}
      </div>
    </fieldset>
  );
}

function ServiceForm({ x, category, cat, d, send, onClose }) {
  const { t } = useTranslation();
  const start = cat.categories.find((c) => c._id === (x?.category || category));
  const p = x?.pricing || {};
  const [v, set] = useForm({
    ...common(x), category: start?._id || "", professions: x?.professions || [], skills: x?.skills || [], qualifications: x?.qualifications || "",
    type: p.type || "inspection", inspection: p.inspection ?? start?.fee ?? 199, base: p.base || 0, cancellation: p.cancellation || 0, quotation: p.quotation || "",
    duration: x?.duration || 0, areas: x?.areas || [], image: x?.image || "", alt: x?.alt || "",
  });
  const usable = (kept) => (o) => statusOf(o) === "Active" || kept.includes(o._id);
  const trades = cat.professions.filter((o) => o.kind !== "skill").filter(usable(x?.professions || []));
  const skills = cat.professions.filter((o) => o.kind === "skill").filter(usable(x?.skills || []));
  async function save() {
    if (!v.professions.length) throw new Error("Choose at least one required profession.");
    const { type, inspection, base, cancellation, quotation, ...rest } = v;
    await call(send, path("services", x?._id), {
      ...rest, duration: Number(v.duration) || 0, rev: x?.rev ?? 0,
      pricing: { type, inspection: Number(inspection), base: type === "starting" ? Number(base) : 0, cancellation: Number(cancellation) || 0, quotation },
    });
  }
  const money = (k, label, required) => (
    <label className="ef-label">
      <span>{i18n.t(label)} (₹) {required && <span className="ef-req">*</span>}</span>
      <input type="number" min={required && k === "base" ? 1 : 0} max={100000} step={1} required={required} value={v[k]} onChange={(e) => set(k, e.target.value)} />
    </label>
  );
  return (
    <Editor icon={Wrench} title={x ? i18n.t("Edit") + " " + x.name : "Add service"} subtitle="Bookings already made keep the price and details they were booked with." onClose={onClose} onSave={save}>
      <Names v={v} set={set} noun="Service" />
      <label className="ef-label">
        <span>{t("Category")}{" "}<span className="ef-req">*</span></span>
        <select
          required
          value={v.category}
          onChange={(e) => {
            set("category", e.target.value);
            const chosen = cat.categories.find((c) => c._id === e.target.value);
            if (!x && chosen) set("inspection", chosen.fee ?? 199);
          }}
        >
          <option value="">{t("Choose a category")}</option>
          {cat.categories.filter((c) => !c.archived || c._id === x?.category).map((c) => <option key={c._id} value={c._id}>{nameOf(c)}{statusOf(c) !== "Active" ? " (" + statusOf(c) + ")" : ""}</option>)}
        </select>
      </label>
      <label className="ef-label">
        {t("Usual duration in minutes")}
        <input type="number" min={0} max={2880} step={5} value={v.duration || ""} placeholder={t("Not shown when empty")} onChange={(e) => set("duration", e.target.value)} />
      </label>
      <ImageField value={v.image} alt={v.alt} send={send} onChange={(id) => set("image", id)} onAlt={(a) => set("alt", a)} />
      <Picks label="Required professions (any one)" required options={trades} value={v.professions} onChange={(n) => set("professions", n)} empty="Add a profession first, under Professions & Skills." />
      <Picks label="Required skills (all)" options={skills} value={v.skills} onChange={(n) => set("skills", n)} empty="No specialised skills exist yet." />
      <label className="ef-label ef-span">
        {t("Qualifications the worker should have")}
        <input maxLength={300} value={v.qualifications} onChange={(e) => set("qualifications", e.target.value)} />
      </label>
      <label className="ef-label">
        {t("Price shown to customers")}
        <select value={v.type} onChange={(e) => set("type", e.target.value)}>
          <option value="inspection">{t("Inspection fee, repair quoted after the visit")}</option>
          <option value="starting">{t("Starting price, final price quoted after the visit")}</option>
        </select>
      </label>
      {money("inspection", "Inspection fee", true)}
      {v.type === "starting" && money("base", "Starting price", true)}
      {money("cancellation", "Cancellation charge")}
      <label className="ef-label ef-span">
        {t("What the quotation should cover")}
        <input maxLength={300} value={v.quotation} onChange={(e) => set("quotation", e.target.value)} />
      </label>
      <p className="ef-muted ef-span">{t("The worker always sends a quotation that the customer approves before the repair. The cancellation charge is shown to customers and is not collected automatically.")}</p>
      <Areas v={v} set={set} d={d} />
      <Active v={v} set={set}>{t("Active: customers can book this service")}</Active>
    </Editor>
  );
}

function ProfessionForm({ x, kind, cat, send, onClose }) {
  const { t } = useTranslation();
  const [v, set] = useForm({ ...common(x), kind: x?.kind || kind || "profession", parent: x?.parent || "" });
  const skill = v.kind === "skill";
  return (
    <Editor
      icon={Briefcase}
      title={x ? i18n.t("Edit") + " " + x._id : skill ? "Add skill" : "Add profession"}
      subtitle={x ? "The English name stays the same, because approved workers hold it." : undefined}
      onClose={onClose}
      onSave={() => call(send, path("professions", x?._id), { ...v, rev: x?.rev ?? 0 })}
    >
      <Names v={v} set={set} locked={!!x} noun={skill ? "Skill" : "Profession"} />
      {!x && (
        <label className="ef-label">
          {t("Type")}
          <select value={v.kind} onChange={(e) => set("kind", e.target.value)}>
            <option value="profession">{t("Profession")}</option>
            <option value="skill">{t("Specialised skill")}</option>
          </select>
        </label>
      )}
      {skill && (
        <label className="ef-label">
          <span>{t("Belongs to")}{" "}<span className="ef-req">*</span></span>
          <select required value={v.parent} onChange={(e) => set("parent", e.target.value)}>
            <option value="">{t("Choose a profession")}</option>
            {cat.professions.filter((o) => o.kind !== "skill" && !o.archived).map((o) => <option key={o._id}>{o._id}</option>)}
          </select>
        </label>
      )}
      <Active v={v} set={set}>{t("Active: workers can choose it and services can require it")}</Active>
    </Editor>
  );
}

// ---------------- status, order and deletion ----------------

function useActions(kind, send, cat) {
  const [ask, setAsk] = useState(null); // {x, action}
  const [to, setTo] = useState("");
  const [err, setErr] = useState("");
  const change = (x, action, extra) => call(send, path(kind, x._id, "/status"), { action, rev: x.rev ?? 1, ...extra });
  const now = (x, action) => (setErr(""), change(x, action).catch((e) => setErr(e.message)));
  const shift = (rows, x, by) => {
    const ids = rows.map((r) => r._id), i = ids.indexOf(x._id), j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setErr("");
    call(send, path(kind, "", "/order"), { ids }).catch((e) => setErr(e.message));
  };
  const menu = (x, { rows, onEdit } = {}) => [
    onEdit && { label: "Edit", onClick: onEdit },
    rows && rows[0]?._id !== x._id && { label: "Move earlier", onClick: () => shift(rows, x, -1) },
    rows && rows.at(-1)?._id !== x._id && { label: "Move later", onClick: () => shift(rows, x, 1) },
    !x.archived && (x.active === false ? { label: "Activate", onClick: () => now(x, "activate") } : { label: "Deactivate", onClick: () => setAsk({ x, action: "deactivate" }) }),
    x.archived ? { label: "Restore", onClick: () => now(x, "restore") } : { label: "Archive", onClick: () => setAsk({ x, action: "archive" }) },
    kind === "categories" && cat.services.some((s) => s.category === x._id) && { label: "Move its services", onClick: () => (setTo(""), setAsk({ x, action: "move" })) },
    { label: "Delete", tone: "danger", onClick: () => setAsk({ x, action: "delete" }) },
  ];
  const x = ask?.x;
  const TEXT = {
    deactivate: ["Deactivate", kind === "professions" ? "Workers can no longer choose it, and new services cannot require it. Approved workers keep it." : "Customers can no longer book it. Existing bookings continue."],
    archive: ["Archive", "It is hidden from customers and workers. Its history and bookings are kept, and you can restore it."],
    delete: ["Delete", "This is permanent. It is only possible when nothing refers to this record. Otherwise archive it."],
    move: ["Move services", "Every service of this category moves to the category you choose."],
  };
  const dialogs = (
    <>
      {err && <p className="ef-note" data-tone="danger" role="alert">{err}</p>}
      {ask && (
        <Confirm
          open
          onClose={() => setAsk(null)}
          title={i18n.t((ask.action === "move" ? "Move the services of" : TEXT[ask.action][0]) + " {{name}}?", { name: nameOf(x) })}
          message={TEXT[ask.action][1]}
          confirmLabel={TEXT[ask.action][0]}
          tone={ask.action === "move" ? "primary" : "danger"}
          onConfirm={() => {
            if (ask.action === "move" && !to) throw new Error("Choose a category.");
            return change(x, ask.action, ask.action === "move" ? { to } : {}).then(() => ask.done?.());
          }}
        >
          {ask.action === "move" && (
            <label className="ef-label">
              {i18n.t("New category")}
              <select value={to} onChange={(e) => setTo(e.target.value)}>
                <option value="">{i18n.t("Choose a category")}</option>
                {cat.categories.filter((c) => c._id !== x._id && !c.archived).map((c) => <option key={c._id} value={c._id}>{nameOf(c)}</option>)}
              </select>
            </label>
          )}
        </Confirm>
      )}
    </>
  );
  return { menu, dialogs, remove: (item, done) => setAsk({ x: item, action: "delete", done }) };
}

// ---------------- detail windows ----------------
// The other actions of a record, next to Edit and Delete at the foot of its window.
const FootActions = ({ items }) => (
  <div className="ef-foot-sep">
    {items.filter((x) => x && x.label !== "Edit" && x.label !== "Delete").map((x) => (
      <button key={x.label} type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={x.onClick}>{x.label}</button>
    ))}
  </div>
);

const FIELD = {
  name: "name", te: "Telugu name", description: "description", teDescription: "Telugu description", active: "status", category: "category", professions: "required professions", skills: "required skills",
  qualifications: "qualifications", duration: "duration", areas: "locations", image: "image", alt: "image description", fee: "default inspection fee", problems: "common problems", parent: "profession it belongs to",
  "pricing.type": "price type", "pricing.inspection": "inspection fee", "pricing.base": "starting price", "pricing.cancellation": "cancellation charge", "pricing.quotation": "quotation note",
};
const historyTab = (r) => ({
  id: "history",
  label: "Activity History",
  icon: History,
  render: () =>
    r.data?.history.length ? (
      <Timeline items={r.data.history.map((h, i) => ({ key: i, title: h.action, time: when(h.at), note: [h.changes.length && i18n.t("Changed:") + " " + h.changes.map((c) => FIELD[c] || c).join(", "), i18n.t("By") + " " + h.by].filter(Boolean).join(". ") }))} />
    ) : (
      <p className="ef-muted">{i18n.t(r.data ? "No change has been recorded yet." : "Loading…")}</p>
    ),
});
const where = (areas) => (areas?.length ? areas.join(", ") : "All active service locations");

function ServiceDetails({ x, cat, tab: first = "overview", onEdit, onDelete, onClose, menu }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState(first);
  const r = useRecord("services", x._id);
  const category = cat.categories.find((c) => c._id === x.category);
  const p = x.pricing || {};
  const tabs = [
    {
      id: "overview", label: "Overview", render: () => (
        <div className="ef-cat-overview">
          <CatalogImage id={x.image} alt={x.alt} full />
          <Section title="Service">
            <Fields columns={1} items={[["Category", nameOf(category)], ["Description", x.description], ["Telugu name", x.te && <span lang="te">{x.te}</span>], ["Telugu description", x.teDescription && <span lang="te">{x.teDescription}</span>], ["Usual duration", lengthOf(x.duration, t) || "Not set"], ["Image description", x.alt]]} />
          </Section>
        </div>
      ),
    },
    {
      id: "pricing", label: "Pricing", render: () => (
        <Section title="Pricing" icon={IndianRupee}>
          <Fields items={[["Price type", p.type === "starting" ? "Starting price" : "Inspection fee"], ["Inspection fee", inr(p.inspection)], ["Starting price", p.type === "starting" ? inr(p.base) : "Not used"], ["Cancellation charge", p.cancellation ? inr(p.cancellation) : "None"], ["Final price", "Quoted by the worker and approved by the customer"], ["Quotation covers", p.quotation || "Not set"]]} />
        </Section>
      ),
    },
    {
      id: "skills", label: "Profession & Skills", render: () => (
        <Section title="Who can do this work" icon={Briefcase}>
          <Fields items={[["Required professions (any one)", listed(x.professions)], ["Required skills (all)", listed(x.skills) || "None"], ["Qualifications", x.qualifications || "None"], ["Approved workers who qualify", r.data ? r.data.workers : "…"]]} />
        </Section>
      ),
    },
    {
      id: "availability", label: "Availability", render: () => (
        <Section title="Availability" icon={MapPin}>
          <Fields items={[["Service status", <Status value={statusOf(x)} />], ["Category status", category ? <Status value={statusOf(category)} /> : "Not found"], ["Offered in", where(x.areas)], ["Category offered in", where(category?.areas)], ["Bookings so far", x.bookings]]} />
        </Section>
      ),
    },
    historyTab(r),
  ];
  return (
    <Dialog
      open
      size="xl"
      label={x.name}
      onClose={onClose}
      header={<DetailHeader icon={Wrench} eyebrow="Service" title={x.name} status={<Status value={statusOf(x)} />} meta={[nameOf(category), x.te]} stats={[{ label: p.type === "starting" ? "Starting price" : "Inspection fee", value: inr(priceOf(x)) }, { label: "Bookings", value: x.bookings }]} />}
      footer={
        <>
          <FootActions items={menu} />
          <button type="button" className="ef-btn ef-btn-danger-outline" onClick={onDelete}><Trash2 size={15} />{" "}{t("Delete")}</button>
          <button type="button" className="ef-btn ef-btn-primary" onClick={onEdit}><Pencil size={15} />{" "}{t("Edit")}</button>
        </>
      }
    >
      <Tabs tabs={tabs} value={tab} onChange={setTab} label="Service sections" />
    </Dialog>
  );
}

function CategoryDetails({ x, cat, onEdit, onDelete, onClose, menu, onService, onAdd }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("overview");
  const r = useRecord("categories", x._id);
  const services = cat.services.filter((s) => s.category === x._id);
  const tabs = [
    {
      id: "overview", label: "Overview", render: () => (
        <div className="ef-cat-overview">
          <CatalogImage id={x.image} alt={x.alt} full />
          <Section title="Category">
            <Fields columns={1} items={[["Description", x.description], ["Telugu name", x.te && <span lang="te">{x.te}</span>], ["Telugu description", x.teDescription && <span lang="te">{x.teDescription}</span>], ["Default inspection fee", inr(x.fee)], ["Offered in", where(x.areas)], ["Common problems", (x.problems || []).join(", ") || "None"]]} />
          </Section>
        </div>
      ),
    },
    {
      id: "services", label: "Services", badge: services.length, render: () => (
        <Section title="Services in this category" actions={<button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={onAdd}><Plus size={15} />{" "}{t("Add service")}</button>}>
          <DataTable caption="Services" rows={services} empty="This category has no services yet." onRowClick={onService} rowLabel={(s) => i18n.t("Open") + " " + s.name} columns={[
            { key: "name", label: "Service", sort: (s) => s.name, render: (s) => <b>{s.name}</b> },
            { key: "price", label: "Price", sort: priceOf, render: (s) => inr(priceOf(s)) },
            { key: "st", label: "Status", render: (s) => <Status value={statusOf(s)} /> },
          ]} />
        </Section>
      ),
    },
    historyTab(r),
  ];
  return (
    <Dialog
      open
      size="xl"
      label={nameOf(x)}
      onClose={onClose}
      header={<DetailHeader icon={LayoutGrid} eyebrow="Category" title={nameOf(x)} status={<Status value={statusOf(x)} />} meta={[x.te]} stats={[{ label: "Services", value: services.length }]} />}
      footer={
        <>
          <FootActions items={menu} />
          <button type="button" className="ef-btn ef-btn-danger-outline" onClick={onDelete}><Trash2 size={15} />{" "}{t("Delete")}</button>
          <button type="button" className="ef-btn ef-btn-primary" onClick={onEdit}><Pencil size={15} />{" "}{t("Edit")}</button>
        </>
      }
    >
      <Tabs tabs={tabs} value={tab} onChange={setTab} label="Category sections" />
    </Dialog>
  );
}

// ---------------- pages ----------------
const STATUSES = ["Active", "Inactive", "Archived", ["any", "All, with archived"]];
const inStatus = (x, status) => (status === "any" || (status === "no-image" ? !x.image : status ? statusOf(x) === status : !x.archived));

export function AdminCategories({ d, send }) {
  const { t } = useTranslation();
  const { data: cat, ready, error } = useCatalog();
  const [q, setQ] = useState("");
  const [f, setF] = useRouteFilters({ status: "" });
  const [openId, setOpenId] = useState(null);
  const [edit, setEdit] = useState(null); // a category, or {} for a new one
  const [service, setService] = useState(null);
  const act = useActions("categories", send, cat);
  const all = cat.categories;
  const rows = all.filter((x) => inStatus(x, f.status) && matches(q, x._id, x.name, x.te, x.description));
  const here = adminBase() + "/Categories?status=";
  const count = (x) => cat.services.filter((s) => s.category === x._id && !s.archived).length;
  const open = openId && all.find((x) => x._id === openId);
  const items = (x) => act.menu(x, { rows: all, onEdit: () => setEdit(x) });
  return (
    <>
      <PageHeader title="Service Categories" count={all.length} description="The groups customers see first. Each category holds its own services." actions={<button type="button" className="ef-btn ef-btn-primary" onClick={() => setEdit({})}><Plus size={16} />{" "}{t("Add Category")}</button>} />
      <Metrics items={[{ label: "Categories", value: all.length, tone: "lavender", to: here + "any" }, { label: "Active", value: all.filter((x) => statusOf(x) === "Active").length, tone: "sage", to: here + "Active" }, { label: "Inactive", value: all.filter((x) => statusOf(x) === "Inactive").length, to: here + "Inactive" }, { label: "Services", value: cat.services.filter((s) => !s.archived).length, tone: "steel", to: adminBase() + "/Services" }]} />
      <Toolbar onReset={() => (setQ(""), setF({ status: "" }))} resetDisabled={!q && !f.status}>
        <SearchBox value={q} onChange={setQ} label="Search categories" placeholder="Search category" />
        <Select label="Status" all="Active and inactive" value={f.status} onChange={(status) => setF({ status })} options={STATUSES} />
      </Toolbar>
      {act.dialogs}
      {!ready ? <Loading error={error} /> : !rows.length ? <Empty title="No categories match these filters" /> : (
        <CatalogGrid label="Service categories">
          {rows.map((x) => (
            <article key={x._id} className="ef-cat-card ef-row-click" role="listitem" {...cardOpen(() => setOpenId(x._id), nameOf(x))}>
              <CatalogImage id={x.image} alt={x.alt} />
              <div className="ef-cat-body">
                <div className="ef-card-head">
                  <div className="min-w-0 flex-1">
                    <h3 className="ef-card-title">{nameOf(x)}</h3>
                    {x.te && <p className="ef-muted truncate" lang="te">{x.te}</p>}
                  </div>
                  <Status value={statusOf(x)} />
                  <ActionMenu label={i18n.t("Actions for") + " " + nameOf(x)} items={items(x)} />
                </div>
                <p className="ef-clamp ef-muted">{x.description || "No description"}</p>
                <div className="ef-card-foot"><span className="ef-muted">{count(x)} {count(x) === 1 ? "service" : "services"}</span></div>
              </div>
            </article>
          ))}
        </CatalogGrid>
      )}
      {open && <CategoryDetails x={open} cat={cat} menu={items(open)} onClose={() => setOpenId(null)} onEdit={() => setEdit(open)} onDelete={() => act.remove(open, () => setOpenId(null))} onService={(s) => setService({ id: s._id })} onAdd={() => setService({ category: open._id })} />}
      {service && (service.category ? <ServiceForm category={service.category} cat={cat} d={d} send={send} onClose={() => setService(null)} /> : <OneService id={service.id} cat={cat} d={d} send={send} onClose={() => setService(null)} />)}
      {edit && <CategoryForm x={edit._id ? edit : null} d={d} send={send} onClose={() => setEdit(null)} />}
    </>
  );
}

// One service with its window, form and actions, wherever it was opened from.
function OneService({ id, tab, cat, d, send, onClose }) {
  const [editing, setEditing] = useState(false);
  const act = useActions("services", send, cat);
  const x = cat.services.find((s) => s._id === id);
  if (!x) return null;
  const rows = cat.services.filter((s) => s.category === x.category);
  return (
    <>
      <ServiceDetails x={x} cat={cat} tab={tab} menu={act.menu(x, { rows })} onClose={onClose} onEdit={() => setEditing(true)} onDelete={() => act.remove(x, onClose)} />
      {editing && <ServiceForm x={x} cat={cat} d={d} send={send} onClose={() => setEditing(false)} />}
      {act.dialogs}
    </>
  );
}

const PRICES = [["0-199", "Up to ₹199"], ["200-499", "₹200 to ₹499"], ["500-", "₹500 and above"]];
const SORTS = [["", "Catalog order"], ["name", "Name"], ["low", "Price, low to high"], ["high", "Price, high to low"], ["booked", "Most booked"], ["new", "Newest"]];

export function AdminServices({ d, send }) {
  const { t } = useTranslation();
  const { data: cat, ready, error } = useCatalog();
  const blank = { category: "", profession: "", status: "", price: "", sort: "" };
  const [q, setQ] = useState("");
  const [f, setF] = useRouteFilters(blank);
  const [openId, setOpenId] = useState(null);
  const [edit, setEdit] = useState(null);
  const act = useActions("services", send, cat);
  const set = (k) => (v) => setF({ ...f, [k]: v });
  const group = Object.fromEntries(cat.categories.map((c, i) => [c._id, { ...c, at: i }]));
  const rows = useMemo(() => {
    const [low, high] = f.price.split("-").map((n) => (n ? Number(n) : null));
    const by = { name: (a, b) => a.name.localeCompare(b.name), low: (a, b) => priceOf(a) - priceOf(b), high: (a, b) => priceOf(b) - priceOf(a), booked: (a, b) => b.bookings - a.bookings, new: (a, b) => (b.created || 0) - (a.created || 0) }[f.sort];
    return cat.services
      .filter((x) => inStatus(x, f.status) && (!f.category || x.category === f.category) && (!f.profession || (x.professions || []).includes(f.profession) || (x.skills || []).includes(f.profession)) && (!f.price || (priceOf(x) >= (low || 0) && (high == null || priceOf(x) <= high))) && matches(q, x.name, x.te, x.description, nameOf(group[x.category]), ...(x.professions || []), ...(x.skills || [])))
      .sort(by || ((a, b) => (group[a.category]?.at ?? 99) - (group[b.category]?.at ?? 99) || (a.order || 0) - (b.order || 0)));
  }, [cat, f, q]);
  const all = cat.services;
  const here = adminBase() + "/Services?status=";
  return (
    <>
      <PageHeader title="All Services" count={all.length} description="Everything customers can book, with its photo, price and the profession it needs." actions={<button type="button" className="ef-btn ef-btn-primary" onClick={() => setEdit({})}><Plus size={16} />{" "}{t("Add Service")}</button>} />
      <Metrics items={[{ label: "Services", value: all.length, tone: "lavender", to: here + "any" }, { label: "Active", value: all.filter((x) => statusOf(x) === "Active").length, tone: "sage", to: here + "Active" }, { label: "Inactive", value: all.filter((x) => statusOf(x) === "Inactive").length, to: here + "Inactive" }, { label: "Archived", value: all.filter((x) => x.archived).length, to: here + "Archived" }, { label: "Without an image", value: all.filter((x) => !x.image).length, tone: "steel", to: here + "no-image" }]} />
      <Toolbar onReset={() => (setQ(""), setF(blank))} resetDisabled={!q && !Object.values(f).some(Boolean)}>
        <SearchBox value={q} onChange={setQ} label="Search services" placeholder="Search service, category or skill" />
        <Select label="Category" all="All categories" value={f.category} onChange={set("category")} options={cat.categories.map((c) => [c._id, nameOf(c)])} />
        <Select label="Profession" all="All professions" value={f.profession} onChange={set("profession")} options={cat.professions.map((p) => p._id)} />
        <Select label="Status" all="Active and inactive" value={f.status} onChange={set("status")} options={[...STATUSES, ["no-image", "Without an image"]]} />
        <Select label="Price" all="All prices" value={f.price} onChange={set("price")} options={PRICES} />
        <Select label="Sort by" all={null} value={f.sort} onChange={set("sort")} options={SORTS} />
      </Toolbar>
      {act.dialogs}
      {!ready ? <Loading error={error} /> : !rows.length ? <Empty title="No services match these filters" /> : (
        <CatalogGrid label="Services">
          {rows.map((x) => (
            <article key={x._id} className="ef-cat-card ef-row-click" role="listitem" data-off={statusOf(x) !== "Active" || undefined} {...cardOpen(() => setOpenId(x._id), x.name)}>
              <CatalogImage id={x.image} alt={x.alt} />
              <div className="ef-cat-body">
                <div className="ef-card-head">
                  <div className="min-w-0 flex-1">
                    <h3 className="ef-card-title">{x.name}</h3>
                    <p className="ef-muted truncate">{nameOf(group[x.category])}</p>
                  </div>
                  <Status value={statusOf(x)} />
                </div>
                <p className="ef-clamp ef-muted">{x.description || "No description"}</p>
                <p className="ef-cat-price"><b>{inr(priceOf(x)).replace(/\.00$/, "")}</b> <span className="ef-muted">{x.pricing?.type === "starting" ? "starting price" : "inspection fee"}</span></p>
                <p className="ef-cat-line"><Briefcase size={14} aria-hidden="true" /> <span className="truncate">{listed([...(x.professions || []), ...(x.skills || [])])}</span></p>
                <div className="ef-card-foot">
                  <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" aria-label={i18n.t("Edit") + " " + x.name} onClick={() => setEdit(x)}><Pencil size={14} aria-hidden="true" />{" "}{t("Edit")}</button>
                  <button type="button" className="ef-btn ef-btn-danger-outline ef-btn-sm" aria-label={i18n.t("Delete") + " " + x.name} onClick={() => act.remove(x)}><Trash2 size={14} aria-hidden="true" />{" "}{t("Delete")}</button>
                </div>
              </div>
            </article>
          ))}
        </CatalogGrid>
      )}
      {openId && <OneService id={openId} cat={cat} d={d} send={send} onClose={() => setOpenId(null)} />}
      {edit && <ServiceForm x={edit._id ? edit : null} category={f.category} cat={cat} d={d} send={send} onClose={() => setEdit(null)} />}
    </>
  );
}

function ProfessionDetails({ x, cat, menu, onEdit, onClose }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("overview");
  const r = useRecord("professions", x._id);
  const uses = cat.services.filter((s) => (s.professions || []).includes(x._id) || (s.skills || []).includes(x._id));
  return (
    <Dialog open size="lg" label={x._id} onClose={onClose}
      header={<DetailHeader icon={Briefcase} eyebrow={x.kind === "skill" ? "Skill" : "Profession"} title={x._id} status={<Status value={statusOf(x)} />} meta={[x.te]} stats={[{ label: "Approved workers", value: x.workers }, { label: "Services", value: uses.length }]} />}
      footer={<><FootActions items={menu} /><button type="button" className="ef-btn ef-btn-primary" onClick={onEdit}><Pencil size={15} />{" "}{t("Edit")}</button></>}
    >
      <Tabs value={tab} onChange={setTab} label="Profession sections" tabs={[
        { id: "overview", label: "Overview", render: () => <Section title="Details"><Fields items={[["Type", x.kind === "skill" ? "Specialised skill" : "Profession"], x.kind === "skill" && ["Belongs to", x.parent], ["Description", x.description], ["Telugu name", x.te && <span lang="te">{x.te}</span>], ["Used by services", listed(uses.map((s) => s.name)) || "None"]].filter(Boolean)} /></Section> },
        historyTab(r),
      ]} />
    </Dialog>
  );
}

export function AdminProfessions({ send }) {
  const { t } = useTranslation();
  const { data: cat, ready, error } = useCatalog();
  const blank = { kind: "", status: "" };
  const [q, setQ] = useState("");
  const [f, setF] = useRouteFilters(blank);
  const [edit, setEdit] = useState(null);
  const [openId, setOpenId] = useState(null);
  const act = useActions("professions", send, cat);
  const all = cat.professions;
  const uses = (x) => cat.services.filter((s) => (s.professions || []).includes(x._id) || (s.skills || []).includes(x._id)).length;
  const rows = all.filter((x) => inStatus(x, f.status) && (!f.kind || (x.kind || "profession") === f.kind) && matches(q, x._id, x.te, x.parent));
  const open = openId && all.find((x) => x._id === openId);
  const items = (x) => act.menu(x, { rows: all, onEdit: () => setEdit(x) });
  return (
    <>
      <PageHeader title="Professions & Skills" count={all.length} description="What workers can be verified for, and what each service requires."
        actions={<><button type="button" className="ef-btn ef-btn-secondary" onClick={() => setEdit({ kind: "skill" })}><Plus size={16} />{" "}{t("Add Skill")}</button><button type="button" className="ef-btn ef-btn-primary" onClick={() => setEdit({ kind: "profession" })}><Plus size={16} />{" "}{t("Add Profession")}</button></>} />
      <Toolbar onReset={() => (setQ(""), setF(blank))} resetDisabled={!q && !f.kind && !f.status}>
        <SearchBox value={q} onChange={setQ} label="Search professions" placeholder="Search profession or skill" />
        <Select label="Type" all="Professions and skills" value={f.kind} onChange={(kind) => setF({ ...f, kind })} options={[["profession", "Professions"], ["skill", "Skills"]]} />
        <Select label="Status" all="Active and inactive" value={f.status} onChange={(status) => setF({ ...f, status })} options={STATUSES} />
      </Toolbar>
      {act.dialogs}
      {!ready ? <Loading error={error} /> : (
        <RecordCards caption="Professions and skills" icon={Briefcase} rows={rows} onOpen={(x) => setOpenId(x._id)} rowLabel={(x) => x._id} empty="No professions match these filters." columns={[
          { key: "name", label: "Name", slot: "title", render: (x) => x._id },
          { key: "te", label: "Telugu name", slot: "subtitle", render: (x) => (x.kind === "skill" ? i18n.t("Skill of") + " " + x.parent : x.te ? <span lang="te">{x.te}</span> : i18n.t("Profession")) },
          { key: "menu", label: "Actions", slot: "menu", render: (x) => <ActionMenu label={i18n.t("Actions for") + " " + x._id} items={items(x)} /> },
          { key: "kind", more: true, label: "Type", render: (x) => i18n.t(x.kind === "skill" ? "Skill" : "Profession") },
          { key: "status", label: "Status", slot: "tag", render: (x) => <Status value={statusOf(x)} /> },
          { key: "parent", more: true, label: "Belongs to", render: (x) => (x.kind === "skill" ? x.parent : null) },
          { key: "workers", label: "Approved workers", slot: "stat", render: (x) => x.workers },
          { key: "uses", label: "Services", slot: "stat", render: uses },
        ]} />
      )}
      {open && <ProfessionDetails x={open} cat={cat} menu={items(open)} onEdit={() => setEdit(open)} onClose={() => setOpenId(null)} />}
      {edit && <ProfessionForm x={edit._id ? edit : null} kind={edit.kind} cat={cat} send={send} onClose={() => setEdit(null)} />}
    </>
  );
}
