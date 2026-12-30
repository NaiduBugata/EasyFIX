// What the Super Admin's pages share: charts, groups of figures and the location filters.
import { Suspense, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../services/api";
import { chosenLocation } from "../../services/portal";
import { useUI } from "../../stores/ui";
import { DateField, KpiGrid, Select, Toolbar, inrPaise, uniq } from "../admin/ui";
import { adminBase } from "../../services/portal";
import { useRouteFilters } from "../admin/route";
import { OUTDATED } from "../locations/search";
import { lazyPage } from "../../services/lazyPage";
import "./super.css";

const Bars = lazyPage(() => import("../admin/Bars"), true);

/** Changes when bookings, workers or accounts change, so that figures are read again only then. */
export const useStamp = (d) => useMemo(() => [d.jobs, d.workers, d.accounts, d.areas].map((list) => (list || []).map((x) => x._id + (x.status || x.state || "") + (x.paymentStatus || "") + x.active).join()).join("|"), [d.jobs, d.workers, d.accounts, d.areas]);

/** Build an authorized Admin portal link preserving active Super Admin locality/category/date filters where the target page supports them. */
export function adminRoute(page, query = {}) {
  const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== "")).toString();
  return adminBase() + "/" + page + (q ? "?" + q : "");
}

export function Figures({ title, icon: Icon, items, columns, note, actions }) {
  return <KpiGrid title={title} icon={Icon} items={items} columns={columns} note={note} actions={actions} />;
}

const NONE = { state: "", district: "", city: "", location: "", admin: "", category: "", start: "", end: "" };
export function useFigureFilters() {
  const [f, setF] = useRouteFilters(NONE);
  // The location chosen in the top bar counts for every figure and takes the place of the filters for places.
  useUI((s) => s.location);
  const place = chosenLocation();
  const params = Object.fromEntries(Object.entries({ ...f, ...(place && { state: "", district: "", city: "", location: place }) }).filter(([, v]) => v));
  return [f, setF, params];
}
/** State, district, city and locality narrow each other; a choice further up clears those below it. */
export function FigureFilters({ d, catalog, f, setF }) {
  const [admins, setAdmins] = useState([]);
  useEffect(() => {
    api.get("/platform/admins").then(setAdmins, () => {});
  }, []);
  const at = (...keys) => (d.areas || []).filter((x) => keys.every((k) => !f[k] || x[k] === f[k]));
  const set = (key, ...below) => (value) => setF({ ...f, [key]: value, ...Object.fromEntries(below.map((k) => [k, ""])) });
  return (
    <Toolbar onReset={() => setF(NONE)} resetDisabled={!Object.values(f).some(Boolean)}>
      {!chosenLocation() && [
        <Select key="State" label="State" all="All states" value={f.state} onChange={set("state", "district", "city", "location")} options={uniq((d.areas || []).map((x) => x.state))} />,
        <Select key="District" label="District" all="All districts" value={f.district} onChange={set("district", "city", "location")} options={uniq(at("state").map((x) => x.district))} />,
        <Select key="City" label="City" all="All cities" value={f.city} onChange={set("city", "location")} options={uniq(at("state", "district").map((x) => x.city))} />,
        <Select key="Locality" label="Locality" all="All localities" value={f.location} onChange={set("location")} options={at("state", "district", "city").map((x) => [x.lid, x._id])} />,
      ]}
      <Select label="Administrator" all="All administrators" value={f.admin} onChange={set("admin")} options={admins.map((x) => [x._id, x.name])} />
      <Select label="Category" all="All categories" value={f.category} onChange={set("category")} options={(catalog?.services || []).map((x) => [x._id, x.name || x._id])} />
      <DateField label="From" value={f.start} onChange={set("start")} />
      <DateField label="Through" value={f.end} onChange={set("end")} />
    </Toolbar>
  );
}

const TIP = { borderRadius: 8, border: "1px solid rgba(105,65,165,0.2)", fontSize: 12, background: "var(--ef-white)", color: "var(--ef-ink)" };
/** `at` is a day (2026-12-29) or a month (2026-12). */
const dateName = (at) => {
  const [y, m, day] = String(at).split("-").map(Number);
  return new Date(y, m - 1, day || 1).toLocaleDateString("en-IN", day ? { day: "numeric", month: "short" } : { month: "short", year: "2-digit" });
};
/** Columns over time. Amounts and counts never share one chart, because they have no common scale. */
export function Columns({ rows, series, money, label }) {
  const { t } = useTranslation();
  const show = (v) => (money ? inrPaise(v) : v);
  const data = rows.map((x) => ({ ...x, name: dateName(x.at) }));
  return (
    <>
      <div className="ef-legend">
        {series.map(([key, name, color]) => <span key={key}><i style={{ background: color }} />{t(name)} <b>{show(rows.reduce((n, x) => n + x[key], 0))}</b></span>)}
      </div>
      <div className="chart-box fig-chart" role="img" aria-label={t(label) + ": " + data.map((x) => x.name + " " + series.map(([k]) => show(x[k])).join("/")).join(", ")}>
        <Suspense fallback={null}>
          <Bars
            data={data}
            bars={series.map(([key, name, color]) => [key, t(name), color])}
            chart={{ barGap: 2, barCategoryGap: "26%", margin: { top: 8, right: 4, left: money ? 0 : -18, bottom: 0 } }}
            size={24}
            tick={{ fill: "var(--ef-muted)" }}
            format={money ? (v) => "₹" + Math.round(v / 100).toLocaleString("en-IN") : undefined}
            tooltip={{ cursor: { fill: "rgba(204,163,255,0.18)" }, contentStyle: TIP, itemStyle: { color: "var(--ef-ink)" }, formatter: (v, name) => [show(v), name] }}
          />
        </Suspense>
      </div>
    </>
  );
}
const Row = ({ x, format, top }) => <><span>{x.name}</span><b>{format(x.value)}</b><i aria-hidden="true"><i style={{ width: (100 * x.value) / top + "%" }} /></i></>;
/** Named amounts, longest first, each with its value written beside it. */
export function Ranking({ rows, format = (v) => v, empty = "No bookings match these filters.", label }) {
  const { t } = useTranslation();
  const top = Math.max(1, ...rows.map((x) => x.value));
  if (!rows.some((x) => x.value)) return <div className="ef-empty">{t(empty)}</div>;
  return (
    <ul className="fig-rank" aria-label={t(label)}>
      {rows.map((x) => (
        <li key={x.name}>
          {x.onClick ? <button type="button" onClick={x.onClick}><Row x={x} format={format} top={top} /></button> : <Row x={x} format={format} top={top} />}
        </li>
      ))}
    </ul>
  );
}
export function Switch({ label, value, onChange, options }) {
  const { t } = useTranslation();
  return (
    <div className="fig-switch" role="group" aria-label={t(label)}>
      {options.map(([id, name]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{t(name)}</button>)}
    </div>
  );
}

/** An answer in another shape comes from a server that does not run the version of this page. Saying so is safer than showing its administrators without districts. */
const outdated = () => Object.assign(new Error("outdated server"), { mismatch: OUTDATED });
export function readAdmin(x) {
  if (!Array.isArray(x?.districts) || !Array.isArray(x.locations)) throw outdated();
  return { ...x, permissions: x.permissions || [] };
}
export function readAdmins(rows) {
  if (!Array.isArray(rows)) throw outdated();
  return rows.map(readAdmin);
}
export function readRegions(x) {
  if (![x?.states, x?.districts, x?.cities].every(Array.isArray)) throw outdated();
  return x;
}
