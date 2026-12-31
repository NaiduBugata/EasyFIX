// The navigation bar, location choice, service card and footer shared by the public pages.
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronDown, Heart, House, LayoutGrid, LogIn, MapPin, MessageCircleWarning, Star, Wallet, Wrench } from "lucide-react";
import CatalogImage from "../CatalogImage";
import { lengthOf, priceOf } from "../catalogPrice";
import { placeName } from "../locations/search";
import PlaceDialog from "./LocationDialog";
import { SelectAddressDialog } from "../addresses/AddressFlowDialogs";
import ProfileMenu from "../ProfileMenu";
import { brand, send } from "../../services/app";
import { askSignIn, intendAuth } from "../../stores/authWindow";
import { forgetPlace, useChoice } from "../../stores/choice";
import { asPlace, useWords } from "./data";
import { Brand } from "../navigation/PublicNav";
import { BackButton, BellButton, SearchField } from "../navigation/TopBar";

/** A link of a signed-out visitor to a Customer page opens the sign-in window in place. */
export const signedOut = (account, e, options) => {
  if (account.pending || account.failed || account.user || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  askSignIn(options);
};

/** The Customer's own pages that are only tabs of My Profile. */
export const ACCOUNT_LINKS = [
  ["Payments", Wallet],
  ["Favourites", Heart],
  ["Reviews", Star],
  ["Disputes", MessageCircleWarning],
];

const useSignOut = () => {
  const { pathname } = useLocation();
  const nav = useNavigate();
  return () => send("logout", {}, () => (forgetPlace(), pathname.startsWith("/customer") && nav("/services", { replace: true })));
};

export function Account({ account, label = "Sign in" }) {
  const { t } = useWords();
  const signOut = useSignOut();
  if (account.user) return <ProfileMenu user={account.user} short={account.user.role === "customer"} onSignOut={signOut} />;
  return (
    <button type="button" className="site-tool site-signin" aria-haspopup="dialog" disabled={account.pending} onClick={() => askSignIn()}>
      <LogIn size={17} aria-hidden="true" /> {t(label)}
    </button>
  );
}

/** Home, Services, Categories and Profile; everything about the account is in the menu of Profile. */
function QuickNav({ account, pathname, home }) {
  const { t } = useWords();
  const signOut = useSignOut();
  const { user } = account;
  const boxes = [
    ["home", House, "Home", "/services", home],
    ["services", Wrench, "Services", "/all-services", pathname === "/all-services" || (pathname.startsWith("/services") && !home)],
    ["categories", LayoutGrid, "Categories", "/categories", pathname === "/categories"],
  ];
  return (
    <nav className="shop-row shop-boxes" aria-label={t("Quick navigation")}>
      {boxes.map(([kind, Icon, label, to, here]) => (
        <Link key={kind} to={to} className="shop-box" data-kind={kind} data-here={here || undefined} aria-current={here ? "page" : undefined}>
          <Icon size={18} aria-hidden="true" /> <span>{t(label)}</span>
        </Link>
      ))}
      <ProfileMenu user={user || {}} short={user?.role === "customer"} box={{ here: /^\/(customer|help)(\/|$)/i.test(pathname), wait: account.pending }} onSignIn={user ? undefined : () => askSignIn()} onSignOut={signOut} />
    </nav>
  );
}

/** Brand, search, location and messages in the first row; the four navigation boxes in the second. */
export function NavBar({ account, catalog }) {
  const { t, lang } = useWords();
  const nav = useNavigate();
  const { pathname, key } = useLocation();
  const [params, setParams] = useSearchParams();
  const { place } = useChoice();
  const [open, setOpen] = useState(false);
  const customer = account.user?.role === "customer";
  const service = pathname.match(/^\/services\/([^/]+)/)?.[1];
  const home = pathname === "/services" && !params.has("category");
  // A list is filtered while typing; from every other page the search opens All Services.
  const list = pathname === "/all-services" || (pathname === "/services" && !home);
  const [text, setText] = useState("");
  const q = list ? params.get("q") || "" : text;
  // The home page starts with an empty search, also when it was already open.
  useEffect(() => {
    if (home) setText("");
  }, [key]);
  const search = (value) => {
    if (!list) return setText(value);
    const next = new URLSearchParams(params);
    value ? next.set("q", value) : next.delete("q");
    setParams(next, { replace: true, state: { quiet: true } });
  };
  return (
    <>
      <header className="top-bar shop-bar" data-live-nav>
        <div className="shop-row">
          <Brand to={customer ? "/services" : "/"} />
          <div className="shop-find">
            {service && <BackButton home="/services" />}
            <SearchField value={q} onChange={search} label={t("Search for a service")} onSubmit={() => list || nav("/all-services" + (text.trim() ? "?q=" + encodeURIComponent(text.trim()) : ""))} />
          </div>
          <div className="shop-actions">
            <button type="button" className="site-place" onClick={() => setOpen(true)} aria-haspopup="dialog" title={t("Select location")}>
              <MapPin size={17} aria-hidden="true" />
              <span>{place ? (place.label ? `${t(place.label)}: ${titled(placeName(place, lang))}` : titled(placeName(place, lang))) : t("Select location")}</span>
              <ChevronDown size={16} aria-hidden="true" />
            </button>
            {customer && <BellButton unread={account.state?.unread || 0} />}
          </div>
        </div>
        <QuickNav account={account} pathname={pathname} home={home} />
      </header>
      {customer ? (
        <SelectAddressDialog
          open={open}
          onClose={() => setOpen(false)}
          user={account.user}
          addresses={account.state?.addresses || []}
          catalog={catalog}
        />
      ) : (
        <PlaceDialog open={open} onClose={() => setOpen(false)} catalog={catalog} />
      )}
    </>
  );
}

export function Rating({ value, long }) {
  const { t } = useWords();
  if (!value?.count) return null;
  return (
    <span className="site-rating">
      <Star size={15} aria-hidden="true" /> <b>{value.average.toFixed(1)}</b> <span>{long ? t("{{n}} customer ratings", { n: value.count }) : "(" + value.count + ")"}</span>
    </span>
  );
}

/** Booking starts at once when the location is known and the person is signed in; otherwise the service page asks for what is missing. */
/** In a row that turns, `repeat` marks a second copy of a card and `onSeat` brings the card to the centre. */
export function ServiceTile({ item, rating, account, open, at = 0, repeat, onSeat }) {
  const { t, name, about } = useWords();
  const ready = open && account?.user?.role === "customer";
  const kind = item.pricing?.type;
  return (
    <li data-service={item._id} data-accent={at % 3} style={{ "--at": Math.min(at, 7) }} aria-hidden={repeat || undefined} onClick={onSeat} onFocus={onSeat && ((e) => e.target.matches(":focus-visible") && onSeat())}>
      <Link to={"/services/" + item._id} className="site-tile" tabIndex={repeat ? -1 : undefined}>
        <CatalogImage id={item.image} alt={item.alt} />
        <h3>{name(item)}</h3>
        {(rating?.count > 0 || item.duration > 0) && (
          <p className="site-tile-facts">
            <Rating value={rating} />
            {item.duration > 0 && <span>{lengthOf(item.duration, t)}</span>}
          </p>
        )}
        <p className="site-tile-text">{about(item)}</p>
      </Link>
      <div className="site-tile-foot">
        <p className="site-tile-price">
          <b>₹{priceOf(item)}</b> {t(kind === "starting" ? "starting price" : kind === "fixed" ? "fixed price" : "inspection fee")}
        </p>
        <Link className="ef-btn ef-btn-secondary" tabIndex={repeat ? -1 : undefined} to={"/services/" + item._id + (ready ? "/book" : "")} aria-label={t("Book Service") + ": " + name(item)}>{t("Book")}</Link>
      </div>
    </li>
  );
}

/** Services as cards of one size; a row that is not full stands in the middle. */
export const Tiles = ({ rows, ratings = {}, ...props }) => (
  <div className="site-tiles-box">
    <ul className="site-tiles">{rows.map((x, i) => <ServiceTile key={x._id} item={x} at={i} rating={ratings[x._id]} {...props} />)}</ul>
  </div>
);

// Some locality names are stored in small letters; they are only shown with a capital.
export const titled = (text) => text.replace(/(^|[\s(])([a-z])/g, (_, gap, letter) => gap + letter.toUpperCase());

const Rights = () => {
  const { t } = useWords();
  return <p>© {new Date().getFullYear()} {brand.name}. {t("All rights reserved.")}</p>;
};
/** The end of every page that does not have the full footer. */
export const Copyright = () => <footer className="site-copyright"><Rights /></footer>;

export function Footer({ catalog, account }) {
  const { t, lang, name } = useWords();
  const nav = useNavigate();
  const [all, setAll] = useState(false);
  const live = (catalog?.services || []).filter((c) => (catalog.items || []).some((x) => x.category === c._id));
  const places = catalog?.localities || [];
  const { choose } = useChoice();
  const column = (title, links, more) => (
    <nav aria-label={t(title)}>
      <h2>{t(title)}</h2>
      <ul>
        {links.map(([label, to, onClick]) => (
          <li key={label}>
            <Link to={to} onClick={onClick}>{label}</Link>
          </li>
        ))}
        {more && <li>{more}</li>}
      </ul>
    </nav>
  );
  const customer = account
    ? [[t("My Profile"), "/customer/Profile"]]
    : [[t("Customer Sign In"), "/customer/login", (e) => signedOut({}, e)], [t("Customer Registration"), "/customer/register", (e) => signedOut({}, e, { view: "register" })]];
  return (
    <footer className="site-footer">
      <div className="site-wrap">
        <div className="site-footer-columns">
          <div className="site-footer-brand">
            <Brand />
            <p>{t("Professional home repairs, right at your doorstep.")}</p>
          </div>
          {column("Company", [[t("About Us"), "/#about"], [t("How It Works"), "/#how-it-works"], [t("Help & Support"), "/help"]])}
          {column("Services", [...live.slice(0, 5).map((c) => [name(c), "/services?category=" + encodeURIComponent(c._id)]), [t("View All Services"), "/all-services"]])}
          {places.length > 0 && column("Service Locations", places.slice(0, 5).map((x) => [titled(placeName(x, lang)), "/services", () => choose({ place: asPlace(x) })]), places.length > 5 && <button type="button" onClick={() => setAll(true)}>{t("View All Locations")}</button>)}
          {column("Quick Links", [...customer, [t("My Bookings"), "/customer/Bookings", (e) => signedOut({ user: account }, e, { next: "/customer/Bookings", why: "Sign in to see your bookings." })], [t("Worker Registration"), "/worker/register", () => intendAuth({ portal: "worker", view: "register" })], [t("Worker Sign In"), "/worker/login", () => intendAuth({ portal: "worker" })]])}
        </div>
        <div className="site-footer-end">
          <Rights />
        </div>
      </div>
      <PlaceDialog open={all} every onClose={() => setAll(false)} catalog={catalog} onChosen={() => nav("/services")} />
    </footer>
  );
}
