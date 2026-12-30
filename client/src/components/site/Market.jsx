// The marketplace: the home page with an endless row of services, and one list for a category, a search or all services.
// Services always come first and the categories stand below them; selecting a category, there or in the list at the top, narrows the services.
import React, { useEffect, useLayoutEffect } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, ChevronLeft, ChevronRight, MapPin } from "lucide-react";
import { priceOf, priced } from "../catalogPrice";
import { placeName } from "../locations/search";
import { matches } from "../admin/ui";
import { brand } from "../../services/app";
import { useChoice } from "../../stores/choice";
import { ServiceTile, Tiles, titled } from "./parts";
import { liveCategories } from "./Categories";
import CategoryCarousel from "./CategoryCarousel";
import { useRing } from "./ring";
import { arrival } from "./visit";
import FilterMenu from "./FilterMenu";
import PlaceDialog, { Unserved } from "./LocationDialog";
import { offeredIn, unserved, useCatalog, useFigures, useWords } from "./data";

const SORTS = {
  "": ["Recommended", null],
  low: ["Price: low to high", (a, b) => priceOf(a) - priceOf(b)],
  high: ["Price: high to low", (a, b) => priceOf(b) - priceOf(a)],
  rating: ["Customer rating", (a, b, r) => (r[b._id]?.average || 0) - (r[a._id]?.average || 0)],
};


/** What the chosen place offers, narrowed by what the address asks for. */
function useListing() {
  const { t, lang, name } = useWords();
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const nav = useNavigate();
  const catalog = useCatalog();
  const { data: figures } = useFigures();
  const { place } = useChoice();
  const data = catalog.data;
  const f = Object.fromEntries(["q", "category", "sort", "fee", "price", "rated"].map((k) => [k, params.get(k) || ""]));
  // The list stays where it is, so Back leads to the page it was opened from. /services without a category is the home page.
  const set = (next) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) v ? p.set(k, v) : p.delete(k);
    const path = pathname.startsWith("/services") && !p.get("category") ? "/all-services" : pathname;
    nav({ pathname: path, search: p.toString() }, { replace: true, state: { quiet: true } });
  };
  const ratings = figures?.ratings || {};
  const here = (data?.items || []).filter((x) => offeredIn(data, x, place?.area)).map((x) => priced(x, place?.area));
  const categories = liveCategories(data, place?.area);
  const group = Object.fromEntries(categories.map((c) => [c._id, c]));
  const rows = here.filter(
    (x) =>
      (!f.category || x.category === f.category) &&
      (!f.fee || (x.pricing?.type === "starting") === (f.fee === "starting")) &&
      (!f.price || priceOf(x) <= Number(f.price)) &&
      (!f.rated || ratings[x._id]?.average >= 4) &&
      matches(f.q, x.name, x.te, x.description, x.teDescription, x.category, group[x.category]?.name, group[x.category]?.te, ...(group[x.category]?.problems || [])),
  );
  const order = SORTS[f.sort]?.[1];
  if (order) rows.sort((a, b) => order(a, b, ratings));
  const where = place ? titled(placeName(place, lang)) : "";
  return { t, lang, name, catalog, data, place, where, f, set, ratings, here, categories, chosen: group[f.category], rows, closed: unserved(data, place) };
}

function Filters({ list }) {
  const { t, name, f, set, categories } = list;
  const count = [f.fee, f.price, f.rated].filter(Boolean).length;
  const select = (key, label, options) => (
    <select aria-label={t(label)} value={f[key]} data-on={f[key] ? "" : undefined} onChange={(e) => set({ [key]: e.target.value })}>
      {options.map(([v, text]) => (
        <option key={v} value={v}>{text}</option>
      ))}
    </select>
  );
  return (
    <div className="site-filters">
      {select("category", "Category", [["", t("All categories")], ...categories.map((c) => [c._id, name(c)])])}
      {select("sort", "Sort", Object.entries(SORTS).map(([k, [label]]) => [k, t(label)]))}
      <FilterMenu count={count} onClear={() => set({ fee: "", price: "", rated: "" })}>
        <label>{t("Pricing")}{select("fee", "Pricing", [["", t("All pricing")], ["inspection", t("Inspection visit")], ["starting", t("Starting price")]])}</label>
        <label>{t("Price")}{select("price", "Price", [["", t("Any price")], ...[200, 500, 1000].map((n) => [String(n), t("Up to ₹{{n}}", { n })])])}</label>
        <label className="site-filter-check"><input type="checkbox" checked={Boolean(f.rated)} onChange={(e) => set({ rated: e.target.checked ? "4" : "" })} /> {t("Rated 4 and above")}</label>
      </FilterMenu>
    </div>
  );
}

function SelectPlace({ list }) {
  const [open, setOpen] = React.useState(false);
  if (list.place) return null;
  return (
    <p className="site-place-note">
      <MapPin size={17} aria-hidden="true" />
      <span>{list.t("Select your location to see what is available near you.")}</span>
      <button type="button" onClick={() => setOpen(true)}>{list.t("Select location")}</button>
      <PlaceDialog open={open} onClose={() => setOpen(false)} catalog={list.data} />
    </p>
  );
}

function Results({ list, account }) {
  const { t, data, rows, ratings, place, set, here, f } = list;
  if (!data) return <div className="site-wait" aria-hidden="true" />;
  if (rows.length) return <Tiles rows={rows} ratings={ratings} account={account} open={Boolean(place)} />;
  const narrowed = f.q || f.fee || f.price || f.rated;
  return (
    <div className="site-empty">
      <h3>{t(here.length && narrowed ? "No matching services" : "No services are available here yet.")}</h3>
      {narrowed && <p>{t("Try another word or clear the filters.")}</p>}
      {narrowed && <button type="button" className="ef-btn ef-btn-secondary" onClick={() => set({ q: "", fee: "", price: "", rated: "" })}>{t("Clear all")}</button>}
    </div>
  );
}

function Page({ list, account, title, children }) {
  const { t, catalog, data, closed, lang } = list;
  useEffect(() => {
    if (title) document.title = title + " | " + brand.name;
  }, [title, lang]);
  return (
    <>
      <main className="site-wrap site-market">
        {catalog.isError && !data ? (
          <div className="site-empty" role="alert">
            <h1>{t("Services could not be loaded.")}</h1>
            <button type="button" className="ef-btn ef-btn-primary" onClick={() => catalog.refetch()}>{t("Retry")}</button>
          </div>
        ) : closed ? (
          <Unserved catalog={data} />
        ) : children}
      </main>
    </>
  );
}

const SIZES = [1.2, 0.85, 0.65, 0.5];
const TURNS = [0, 12, 18, 22];

/** Services as an endless row. Up to three simply stand in the middle, the first one in the centre. */
function ServiceCarousel({ rows: list, ratings, account, open }) {
  const { t } = useWords();
  const rows = list.length === 3 ? [list[2], list[0], list[1]] : list;
  const { track, slots, go, toSlot } = useRing({ name: "services", rows, sizes: SIZES, turns: TURNS, wheel: true, pair: true });
  const n = rows.length;
  return (
    <div className="svc-ring" role="group" aria-label={t("Services")}>
      {n > 2 && <button type="button" aria-label={t("Previous")} onClick={() => go(-1)}><ChevronLeft size={20} aria-hidden="true" /></button>}
      <ul ref={track}>
        {slots.map((slot) => {
          const x = rows[slot % n];
          return <ServiceTile key={x._id + slot} item={x} at={slot % n} rating={ratings[x._id]} account={account} open={open} repeat={slot >= n} onSeat={() => toSlot(slot)} />;
        })}
      </ul>
      {n > 2 && <button type="button" aria-label={t("Next")} onClick={() => go(1)}><ChevronRight size={20} aria-hidden="true" /></button>}
    </div>
  );
}

/** "Plumbing Services in Gorantla" */
const servicesOf = ({ t, name, place, where }, category) =>
  place ? t("{{category}} Services in {{place}}", { category: titled(name(category)), place: where }) : t("{{category}} Services", { category: titled(name(category)) });

/** The home page: every service of the chosen place. */
function Home({ list, account }) {
  const { t, data, here, categories, place, where, ratings } = list;
  const title = place ? t("Services in {{place}}", { place: where }) : t("Services");
  // Home and the logo start the page afresh; Back finds it as it was left.
  useLayoutEffect(() => {
    if (arrival.type !== "POP") window.scrollTo(0, 0);
  }, []);
  useEffect(() => {
    document.title = title + " | " + brand.name;
  }, [title]);
  return (
    <>
      <section className="home-services" data-fit="" aria-label={t("Services")}>
        <div className="site-section-head">
          <h1>{title}</h1>
          <Link className="site-all" to="/all-services">{t("View All Services")} <ArrowRight size={16} aria-hidden="true" /></Link>
        </div>
        <SelectPlace list={list} />
        {!data ? (
          <div className="site-wait" aria-hidden="true" />
        ) : here.length ? (
          <ServiceCarousel key={place?.area} rows={here} ratings={ratings} account={account} open={Boolean(place)} />
        ) : (
          <div className="site-empty"><h3>{t("No services are available here yet.")}</h3></div>
        )}
      </section>
      {categories.length > 0 && <CategoryCarousel rows={categories} />}
    </>
  );
}

/** One category, a search or all services: the list first, the categories below. */
function Listing({ list, account }) {
  const { t, f, categories, chosen, place, where } = list;
  const title = chosen ? servicesOf(list, chosen) : place ? t("All services in {{place}}", { place: where }) : t("All services");
  return (
    <Page list={list} account={account} title={title}>
      <section className="cat-sheet" aria-label={title}>
        <div className="site-section-head site-list-head">
          <h1 aria-live="polite">{title}</h1>
          <Filters list={list} />
        </div>
        <SelectPlace list={list} />
        <Results list={list} account={account} />
      </section>
      {categories.length > 0 && <CategoryCarousel rows={categories} chosen={f.category} />}
    </Page>
  );
}

/** /services is the home page; with a category, and at /all-services, it is a list. */
export default function Market({ account }) {
  const list = useListing();
  const { f } = list;
  const [params] = useSearchParams();
  const { pathname, key } = useLocation();
  if (pathname.startsWith("/all-services") || f.category) return <Listing list={list} account={account} />;
  // Searches and filters without a category belong to All Services.
  if (f.q || f.sort || f.fee || f.price || f.rated) return <Navigate replace to={"/all-services?" + params} />;
  return (
    <Page list={list} account={account}>
      <Home key={key} list={list} account={account} />
    </Page>
  );
}
