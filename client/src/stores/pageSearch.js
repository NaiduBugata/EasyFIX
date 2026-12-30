// The one search field in the top bar also filters the list of the page that is open. A page's search registers here.
import { create } from "zustand";

export const usePageSearch = create((set) => ({
  bars: 0, // top bars on the page; without one a page shows its search itself
  entry: null, // { id, label, placeholder, value, change }
  mount: () => {
    set((s) => ({ bars: s.bars + 1 }));
    return () => set((s) => ({ bars: s.bars - 1 }));
  },
  put: (entry) => set({ entry }),
  drop: (id) => set((s) => (s.entry?.id === id ? { entry: null } : s)),
}));
