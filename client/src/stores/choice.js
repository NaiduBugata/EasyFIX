// Centralized customer service location & active address state.
// - `easyfix.choice` (sessionStorage): booking mode/time and current tab place
// - `easyfix.place` (localStorage): active place summary for visitors
// - `easyfix.selectedAddress` (localStorage): { userId, addressId } for the signed-in customer's active address.
//   Cleared on explicit login/logout, and lost if browser storage is cleared (prompting re-selection when >1 addresses exist).
import { create } from "zustand";

const KEY = "easyfix.choice";
const PLACE = "easyfix.place";
const ACTIVE_ADDR = "easyfix.selectedAddress";

const read = (store, key) => {
  try {
    return JSON.parse(store().getItem(key));
  } catch {
    return null;
  }
};
const here = () => sessionStorage;
const device = () => localStorage;

const readActiveAddress = () => {
  const row = read(device, ACTIVE_ADDR);
  return row && row.userId && row.addressId ? row : null;
};

export function addressToPlace(addr, catalog) {
  if (!addr) return null;
  const loc = (catalog?.localities || []).find((x) => x._id === addr.area);
  const avail = addr.availability ? addr.availability.available : Boolean(loc);
  return {
    addressId: addr._id,
    label: addr.label || "Home",
    area: addr.area,
    name: loc?.name || addr.area,
    te: loc?.te || "",
    pins: addr.pinCode ? [addr.pinCode] : loc?.pins || [],
    pinCode: addr.pinCode || "",
    mandal: loc?.mandal || "",
    municipality: loc?.municipality || addr.city || "",
    city: addr.city || loc?.city || "",
    district: addr.district || loc?.district || "",
    state: addr.state || loc?.state || "",
    address: addr.address || "",
    point: addr.lat != null && addr.lng != null ? [addr.lng, addr.lat] : undefined,
    available: Boolean(avail),
    status: loc ? "active" : "none",
  };
}

export const useChoice = create((set, get) => ({
  type: "immediate",
  when: "",
  ...read(here, KEY),
  place: read(here, KEY)?.place || read(device, PLACE) || null,
  activeAddress: readActiveAddress(),
  choose: (next) => {
    set(next);
    const { place, type, when } = get();
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ place, type, when }));
      if (!("place" in next)) return;
      const { point, address, ...locality } = place || {};
      place ? localStorage.setItem(PLACE, JSON.stringify(locality)) : localStorage.removeItem(PLACE);
    } catch {}
  },
  selectAddress: (userId, addr, catalog) => {
    const activeAddress = userId && addr?._id ? { userId, addressId: addr._id } : null;
    const place = addr ? addressToPlace(addr, catalog) : null;
    set({ activeAddress, place });
    try {
      if (activeAddress) localStorage.setItem(ACTIVE_ADDR, JSON.stringify(activeAddress));
      else localStorage.removeItem(ACTIVE_ADDR);
      const { type, when } = get();
      sessionStorage.setItem(KEY, JSON.stringify({ place, type, when }));
      const { point, address, ...locality } = place || {};
      place ? localStorage.setItem(PLACE, JSON.stringify(locality)) : localStorage.removeItem(PLACE);
    } catch {}
  },
  clearActiveAddress: () => {
    set({ activeAddress: null, place: null });
    try {
      localStorage.removeItem(ACTIVE_ADDR);
      localStorage.removeItem(PLACE);
      const { type, when } = get();
      sessionStorage.setItem(KEY, JSON.stringify({ place: null, type, when }));
    } catch {}
  },
}));

export const chosenPlace = () => useChoice.getState().place || null;
/** Signing out or signing in resets the active session address so selection runs cleanly. */
export const forgetPlace = () => useChoice.getState().clearActiveAddress();
