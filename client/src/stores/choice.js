// What a Customer or visitor picked: the place, and when the visit should happen. The visit and the exact position are kept for
// this tab only, through sign-in and registration; the locality is remembered on this device until somebody signs out.
import { create } from "zustand";

const KEY = "easyfix.choice";
const PLACE = "easyfix.place";
const read = (store, key) => {
  try {
    return JSON.parse(store().getItem(key));
  } catch {
    return null;
  }
};
const here = () => sessionStorage;
const device = () => localStorage;
export const useChoice = create((set, get) => ({
  type: "immediate",
  when: "",
  ...read(here, KEY),
  place: read(here, KEY)?.place || read(device, PLACE) || null,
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
}));
export const chosenPlace = () => useChoice.getState().place || null;
/** Signing out forgets the place, so the next person on this device starts with their own. */
export const forgetPlace = () => useChoice.getState().choose({ place: null });
