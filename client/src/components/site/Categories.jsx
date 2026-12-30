// Every category of the Admin's catalog.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import CatalogImage from "../CatalogImage";
import { brand } from "../../services/app";
import { useChoice } from "../../stores/choice";
import { Unserved } from "./LocationDialog";
import { offeredIn, unserved, useCatalog, useWords } from "./data";

/** Categories with at least one service in the chosen locality. */
export const liveCategories = (catalog, area) =>
  (catalog?.services || []).filter((c) => (catalog.items || []).some((x) => x.category === c._id && offeredIn(catalog, x, area)));

const CARD = 164;
const GAP = 18;
/** Cards a row: as many as fit, then evened out so that the rows are as equal as they can be (ten become five and five). */
const perRow = (width, count) => {
  const most = Math.max(2, Math.floor((width + GAP) / (CARD + GAP)));
  return Math.ceil(count / Math.ceil(count / most));
};

function Grid({ rows }) {
  const { name } = useWords();
  const box = useRef(null);
  const [cols, setCols] = useState(5);
  useLayoutEffect(() => {
    const fit = () => setCols(perRow(box.current.parentElement.clientWidth, rows.length));
    const watch = new ResizeObserver(fit);
    fit();
    watch.observe(box.current.parentElement);
    return () => watch.disconnect();
  }, [rows.length]);
  return (
    <ul className="site-cats" ref={box} style={{ "--cols": cols }}>
      {rows.map((c, i) => (
        <li key={c._id} data-category={c._id}>
          <Link to={"/services?category=" + encodeURIComponent(c._id)} data-tone={i % 4}>
            <CatalogImage id={c.image} alt="" />
            <span>{name(c)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function Categories({ account }) {
  const { t, lang } = useWords();
  const catalog = useCatalog();
  const { place } = useChoice();
  const rows = liveCategories(catalog.data, place?.area);
  useEffect(() => {
    document.title = t("Categories") + " | " + brand.name;
  }, [lang]);
  return (
    <>
      <main className="site-wrap site-market">
        {!unserved(catalog.data, place) && <div className="site-section-head"><h1>{t("What needs fixing today?")}</h1></div>}
        {unserved(catalog.data, place) ? (
          <Unserved catalog={catalog.data} />
        ) : catalog.isError ? (
          <div className="site-empty" role="alert">
            <p>{t("Services could not be loaded.")}</p>
            <button type="button" className="ef-btn ef-btn-primary" onClick={() => catalog.refetch()}>{t("Retry")}</button>
          </div>
        ) : !catalog.data ? (
          <div className="site-wait" aria-hidden="true" />
        ) : rows.length ? (
          <Grid rows={rows} />
        ) : (
          <div className="site-empty"><h3>{t("No matching services")}</h3></div>
        )}
      </main>
    </>
  );
}
