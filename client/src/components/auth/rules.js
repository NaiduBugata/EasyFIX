// Checks shared by the registration forms. The backend repeats every one of them.
import { PHONE_ERROR, isPhone } from "../../services/phone";

export const USERNAME = /^[A-Za-z][A-Za-z0-9_.-]{2,39}$/;
export const EMAIL = /^[A-Za-z0-9_+%-]+(\.[A-Za-z0-9_+%-]+)*@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

export function accountErrors(a, minimum = 10) {
  const e = {};
  if ((a.name || "").trim().length < 2) e.name = "Enter your full name.";
  if (!isPhone(a.phone)) e.phone = PHONE_ERROR;
  if (!USERNAME.test(a.username || "")) e.username = "Use 3 to 40 letters, numbers, dots, dashes or underscores, starting with a letter.";
  if (a.email && !EMAIL.test(a.email)) e.email = "Enter a valid email address.";
  if ((a.password || "").length < minimum) e.password = minimum === 12 ? "Use at least 12 characters." : "Use at least 10 characters.";
  if (a.password !== a.confirmPassword) e.confirmPassword = "Passwords do not match.";
  return e;
}

export function locationErrors(a, { place, pinned, confirmed, needPin }) {
  const e = {};
  if (!place?.area) e.area = "Select your locality from the active EasyFIX service locations.";
  if ((a.address || "").trim().length < 4) e.address = "Enter your complete address.";
  if (needPin && !pinned) e.pin = "Mark your home on the map.";
  if (pinned && !confirmed) e.pin = "Confirm that the pin marks your home.";
  return e;
}

/** Messages stay only while they are true. What the server refused stays until the next attempt. */
export const current = (errors, found) => Object.fromEntries(Object.entries(errors).filter(([k]) => k === errors.server || k === "form" || found[k]));

/** Which field a refusal from the server is about, so the form can show it there. */
export function serverField(message) {
  const m = message.toLowerCase();
  if (m.includes("username")) return "username";
  if (m.includes("mobile number") || m.startsWith("phone")) return "phone";
  if (m.includes("email")) return "email";
  if (m.includes("password")) return "password";
  return "";
}

export function placeFields(place, a) {
  const at = a.lat === "" || a.lat == null || a.lng === "" || a.lng == null ? {} : { lat: Number(a.lat), lng: Number(a.lng) };
  return { area: place.area, state: place.state || "", district: place.district || "", ...(place.pinCode || place.pins?.length === 1 ? { pinCode: place.pinCode || place.pins[0] } : {}), ...at };
}
