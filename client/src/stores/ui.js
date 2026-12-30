import { create } from "zustand";
export const useUI = create((set) => ({
  error: "",
  update: set,
}));
