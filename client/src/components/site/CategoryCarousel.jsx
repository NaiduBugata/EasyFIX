// The categories of the Admin's catalog as an endless row (ring.js). Turning it only highlights a category; a click selects it.
import { Link } from "react-router-dom";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import CatalogImage from "../CatalogImage";
import { useWords } from "./data";
import { useRing } from "./ring";

const SIZES = [1.3, 0.8, 0.65, 0.55, 0.45];
const TURNS = [0, 14, 20, 24, 26];

export default function CategoryCarousel({ rows, chosen }) {
  const { t, name } = useWords();
  const n = rows.length;
  const { track, slots, go, toSlot } = useRing({ name: "categories", rows, chosen, sizes: SIZES, turns: TURNS, wheel: true });

  return (
    <section className="site-explore" aria-labelledby="explore-categories">
      <div className="site-section-head">
        <h2 id="explore-categories">{t("Explore All Categories")}</h2>
        <Link className="site-all" to="/categories">{t("View All Categories")} <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      <div className="site-carousel">
        {n > 1 && <button type="button" aria-label={t("Previous")} onClick={() => go(-1)}><ChevronLeft size={20} aria-hidden="true" /></button>}
        <ul ref={track}>
          {slots.map((slot) => {
            const c = rows[slot % n];
            const repeat = slot >= n;
            return (
              <li key={slot} data-category={c._id} aria-hidden={repeat || undefined}>
                <Link
                  to={"/services?category=" + encodeURIComponent(c._id)}
                  data-tone={(slot % n) % 4}
                  aria-current={c._id === chosen ? "true" : undefined}
                  tabIndex={repeat ? -1 : undefined}
                  onClick={() => toSlot(slot)}
                  onFocus={(e) => e.currentTarget.matches(":focus-visible") && toSlot(slot)}
                >
                  <CatalogImage id={c.image} alt="" />
                  <span>{name(c)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
        {n > 1 && <button type="button" aria-label={t("Next")} onClick={() => go(1)}><ChevronRight size={20} aria-hidden="true" /></button>}
      </div>
    </section>
  );
}
