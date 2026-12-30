import { said } from "../locales";
/** The service with the price of one locality, where that differs from the standard price. */
export const priced = (x, area) => (x?.prices?.[area] ? { ...x, pricing: x.prices[area] } : x);
export const priceOf = (x) => (["starting", "fixed"].includes(x.pricing?.type) ? x.pricing.base : x.pricing?.inspection) ?? 0;
export const lengthOf = (minutes, t) =>
  !minutes ? "" : minutes < 60 ? t("{{n}} min", { n: minutes }) : t("{{n}} hr", { n: Math.floor(minutes / 60) }) + (minutes % 60 ? " " + t("{{n}} min", { n: minutes % 60 }) : "");
/** What a booking is called: the service that was booked, or the category of bookings made before services existed. */
export const plainTitle = (j) => j?.serviceName || j?.service;
/** The booked service in the chosen language. */
export const jobTitle = (j) => said({ name: plainTitle(j) });
/** Whether a worker may be offered the booking: one of its professions and every required skill. */
export const qualifies = (w, j) => {
  const has = (x) => (w.skills || []).includes(x);
  return (j.professions?.length ? j.professions : [j.service]).some(has) && (j.skillsRequired || []).every(has);
};
