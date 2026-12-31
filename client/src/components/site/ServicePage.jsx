import { apiUrl } from "../../services/server";
import { Suspense, useEffect, useState } from "react";
import { said } from "../../locales";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { ArrowRight, CalendarClock, CircleX, Clock, LayoutGrid, MapPin, Maximize2, ReceiptText, ShieldCheck, Zap } from "lucide-react";
import CatalogImage from "../CatalogImage";
import { lengthOf, priced } from "../catalogPrice";
import { placeName, placeWhere } from "../locations/search";
import { brand, send } from "../../services/app";
import { askSignIn } from "../../stores/authWindow";
import { useChoice } from "../../stores/choice";
import { Dialog } from "../admin/ui";
import { lazyPage } from "../../services/lazyPage";
import PlaceDialog, { Unserved } from "./LocationDialog";
import { SelectAddressDialog } from "../addresses/AddressFlowDialogs";
import { Rating, titled } from "./parts";
import { categoryOf, offeredIn, useCatalog, useFigures, useWords, unserved } from "./data";

const BookingForm = lazyPage(() => import("../BookingForm"));

function Frame({ account, children }) {
  const { data } = useCatalog();
  return (
    <>
      <main className="site-wrap site-market">{children}</main>
    </>
  );
}

function Missing({ catalog }) {
  const { t } = useWords();
  if (catalog.isPending) return <div className="site-wait" aria-hidden="true" />;
  return (
    <div className="site-empty" role="alert">
      <h1>{t(catalog.isError ? "Services could not be loaded." : "This service is currently unavailable.")}</h1>
      {catalog.isError ? <button type="button" className="ef-btn ef-btn-primary" onClick={() => catalog.refetch()}>{t("Retry")}</button> : <Link className="ef-btn ef-btn-primary" to="/services">{t("All services")}</Link>}
    </div>
  );
}

// The earliest time offered, in Indian time, as the date field writes it.
const soonest = () => new Date(Date.now() + 5.5 * 3600e3 + 3600e3).toISOString().slice(0, 16);

const SIGN_IN = "Sign in to finish your booking. Your service, location and time are kept.";

export function ServicePage({ account }) {
  const { id } = useParams();
  const { t, lang, name, about } = useWords();
  const nav = useNavigate();
  const catalog = useCatalog();
  const { data: figures } = useFigures();
  const { place, type, when, choose } = useChoice();
  const [asking, ask] = useState("");
  const [late, setLate] = useState(false);
  const [large, setLarge] = useState(false);
  const data = catalog.data;
  const item = (data?.items || []).find((x) => x._id === id);
  const customer = account.user?.role === "customer";
  const addresses = account.state?.addresses || [];
  useEffect(() => {
    document.title = (item ? name(item) : t("Home services")) + " | " + brand.name;
  }, [item?._id, lang]);
  if (!item) return <Frame account={account}><Missing catalog={catalog} /></Frame>;
  if (!customer && unserved(data, place)) return <Frame account={account}><Unserved catalog={data} /></Frame>;
  const category = categoryOf(data, item);
  const open = (area) => (data.localities || []).some((x) => x._id === area);
  const problem = place && (!open(place.area) || !offeredIn(data, item, place.area)) ? "This service is not offered in your selected location." : "";
  const trades = item.professions.map((p) => said({ name: p, te: (data.professions || []).find((x) => x._id === p)?.te })).join(", ");
  const others = data.items.filter((x) => x.category === item.category && x._id !== id && offeredIn(data, x, place?.area)).slice(0, 4);
  function go(area = place?.area) {
    const missed = type === "scheduled" && !(when >= soonest());
    setLate(missed);
    if (missed) return;
    const next = "/services/" + id + "/book";
    if (!account.pending && !account.failed && !account.user) {
      if (!area) return ask("book");
      if (!open(area) || !offeredIn(data, item, area)) return;
      return askSignIn({ next, why: SIGN_IN });
    }
    if (customer && addresses.length === 0) {
      // Allow reaching BookingForm where the customer can add a valid saved address before submitting.
      return nav(next);
    }
    if (!area) return ask("book");
    if (!open(area) || !offeredIn(data, item, area)) return;
    nav(next);
  }
  const mode = (value, Icon, title, text) => (
    <label data-on={type === value ? "" : undefined}>
      <input type="radio" name="when" checked={type === value} onChange={() => choose({ type: value })} />
      <Icon size={19} aria-hidden="true" />
      <span>
        <b>{t(title)}</b>
        <small>{t(text)}</small>
      </span>
    </label>
  );
  const { pricing } = priced(item, place?.area);
  const facts = [
    [LayoutGrid, "Category", name(category || { _id: item.category })],
    item.duration > 0 && [Clock, "Usual duration", lengthOf(item.duration, t)],
    [ReceiptText, "Pricing", t(pricing.type === "starting" ? "Starting price" : pricing.type === "fixed" ? "Fixed price" : "Inspection visit")],
    pricing.cancellation != null && [CircleX, "Cancellation charge", pricing.cancellation > 0 ? "₹" + pricing.cancellation : t("None")],
  ].filter(Boolean);
  return (
    <Frame account={account}>
      <div className="svc-sheet">
        <div className="svc-left">
          <div className="svc-photo" style={item.image ? { backgroundImage: `url(${apiUrl("/media/" + item.image)}/card)` } : undefined}>
            <CatalogImage id={item.image} alt={item.alt} full />
            {item.image && (
              <button type="button" className="svc-zoom" onClick={() => setLarge(true)}>
                <Maximize2 size={15} aria-hidden="true" /> {t("Enlarge photo")}
              </button>
            )}
          </div>
          <dl className="svc-facts">
            {facts.map(([Icon, label, value]) => (
              <div key={label}>
                <Icon size={17} aria-hidden="true" />
                <dt>{t(label)}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {others.length > 0 && (
            <nav className="svc-more" aria-label={t("More in {{category}}", { category: name(category) })}>
              <h2>{t("More in {{category}}", { category: name(category) })}</h2>
              <ul>
                {others.map((x) => (
                  <li key={x._id} data-service={x._id}>
                    <Link to={"/services/" + x._id}><CatalogImage id={x.image} alt="" /> <span>{name(x)}</span></Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
        <div className="svc-right">
          <div className="svc-title">
            <h1>{name(item)}</h1>
            <Rating value={figures?.ratings?.[id]} long />
            <p>{about(item)}</p>
          </div>
          <div className="svc-fee">
            <dl>
              {pricing.inspection != null && <div><dt>{t("Inspection fee")}</dt><dd>{pricing.discount > 0 && <s>₹{pricing.listed}</s>} ₹{pricing.inspection}</dd></div>}
              {pricing.type === "fixed" && <div><dt>{t("Fixed price")}</dt><dd>₹{pricing.base}</dd></div>}
              {pricing.type === "starting" && pricing.base != null && <div><dt>{t("Starting price")}</dt><dd>₹{pricing.base}</dd></div>}
            </dl>
            <p>{t("The inspection fee covers the visit only. The professional then sends a quotation, and the repair starts after you approve it.")}</p>
          </div>
          <p className="svc-verified">
            <ShieldCheck size={19} aria-hidden="true" />
            <span>{t(trades ? "Handled by a verified professional: {{trades}}" : "Handled by a verified professional", { trades })}</span>
          </p>
          <div className="site-choice">
            <button type="button" className="site-choice-place" onClick={() => ask("place")}>
              <MapPin size={19} aria-hidden="true" />
              <span>
                <b>{place ? titled(placeName(place, lang)) : t("Select your location")}</b>
                <small>{place ? placeWhere(place) : t("Services and availability depend on your locality.")}</small>
              </span>
              <u>{t(place ? "Change" : "Select")}</u>
            </button>
            {problem && <p className="ef-note" data-tone="danger" role="alert">{t(problem)}</p>}
            <fieldset aria-label={t("When do you need it?")}>
              {mode("immediate", Zap, "Book Now", "We look for an available professional now.")}
              {mode("scheduled", CalendarClock, "Schedule a Visit", "Choose a date and time.")}
            </fieldset>
            {type === "scheduled" && (
              <label className="ef-label">
                {t("Preferred date and time (IST)")}
                <input type="datetime-local" min={soonest()} value={when} onChange={(e) => (setLate(false), choose({ when: e.target.value }))} />
              </label>
            )}
            {late && <p className="ef-note" data-tone="danger" role="alert">{t("Choose a date and time at least one hour from now.")}</p>}
            <button type="button" className="site-cta site-cta-solid" disabled={Boolean(problem)} onClick={() => go()}>
              {t("Book Service")} <ArrowRight size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
      <Dialog open={large} onClose={() => setLarge(false)} size="photo" title={name(item)}>
        <CatalogImage id={item.image} alt={item.alt} full />
      </Dialog>
      {customer ? (
        <SelectAddressDialog
          open={Boolean(asking)}
          onClose={() => ask("")}
          user={account.user}
          addresses={addresses}
          catalog={data}
          onChosen={(addr) => asking === "book" && go(addr.area)}
        />
      ) : (
        <PlaceDialog open={Boolean(asking)} onClose={() => ask("")} catalog={data} onChosen={(p) => asking === "book" && go(p.area)} />
      )}
    </Frame>
  );
}

/** The existing booking form, reached with the service, locality and time already chosen. Only this step needs a Customer account. */
export function BookStep({ account }) {
  const { id } = useParams();
  const { t } = useWords();
  const nav = useNavigate();
  const catalog = useCatalog();
  const { place, type, when, choose } = useChoice();
  const item = (catalog.data?.items || []).find((x) => x._id === id);
  useEffect(() => {
    document.title = t("Book service") + " | " + brand.name;
  }, []);
  const { user } = account;
  if (!account.pending && !account.failed && !user) return <Navigate replace to="/customer/login" state={{ from: "/services/" + id + "/book", why: SIGN_IN }} />;
  if (user?.mustChange) return <Navigate replace to="/customer/Bookings" />;
  if (user && user.role !== "customer")
    return (
      <Frame account={account}>
        <div className="site-empty">
          <h1>{t("Bookings are made with a Customer account.")}</h1>
          <p>{t("You are signed in to another portal. Sign out to continue as a Customer.")}</p>
          <button type="button" className="ef-btn ef-btn-primary" onClick={() => send("logout", {})}>{t("Sign out")}</button>
        </div>
      </Frame>
    );
  return (
    <Frame account={account}>
      {account.failed ? (
        <div className="site-empty" role="alert"><h1>{t("Your account could not be loaded. Refresh the page to try again.")}</h1></div>
      ) : !item || !user ? (
        item ? <div className="site-wait" aria-hidden="true" /> : <Missing catalog={catalog} />
      ) : (
        <div className="admin-portal site-booking">
          <Suspense fallback={<div className="site-wait" aria-hidden="true" />}>
            <BookingForm
              catalog={catalog.data}
              addresses={account.state.addresses || []}
              user={user}
              item={item}
              start={{ area: place?.area, point: place?.point, address: place?.address, type, when }}
              onBack={() => nav("/services/" + id)}
              onBooked={() => choose({ type: "immediate", when: "" })}
            />
          </Suspense>
        </div>
      )}
    </Frame>
  );
}
