import { useEffect } from "react";
import { create } from "zustand";
import i18n from "i18next";
import { language } from "../locales";

const THEME_KEY = "easyfix.theme";
const LANG_KEY = "lang";
const USER_PREF_PREFIX = "easyfix.prefs.";

function readStoredTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "dark" || v === "light" || v === "system" ? v : "light";
  } catch {
    return "light";
  }
}

function readStoredLang() {
  try {
    return language(localStorage.getItem(LANG_KEY) || i18n.language);
  } catch {
    return "en";
  }
}

export function resolveTheme(theme) {
  if (theme === "system") {
    return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
  }
  return theme === "dark" ? "dark" : "light";
}

export function applyThemeToDom(theme) {
  const resolved = resolveTheme(theme);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themeMode = theme;
  return resolved;
}

function readUserPrefs(userId) {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(USER_PREF_PREFIX + userId);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeUserPrefs(userId, theme, lang) {
  try {
    localStorage.setItem(THEME_KEY, theme);
    localStorage.setItem(LANG_KEY, lang);
    if (userId) {
      localStorage.setItem(USER_PREF_PREFIX + userId, JSON.stringify({ theme, lang }));
    }
  } catch {}
}

// Apply stored theme immediately on module load to avoid flashes.
const initialTheme = readStoredTheme();
const initialLang = readStoredLang();
applyThemeToDom(initialTheme);

// What someone picks on a signed-out page wins over what their account last used in this browser.
let picked = {};

export const usePreferencesStore = create((set, get) => ({
  theme: initialTheme,
  resolvedTheme: resolveTheme(initialTheme),
  lang: initialLang,
  userId: null,

  syncForUser: (userId) => {
    const current = get();
    if (!userId) {
      set({ userId: null });
      return;
    }
    const saved = { ...readUserPrefs(userId), ...picked };
    picked = {};
    const nextTheme = saved?.theme && ["light", "dark", "system"].includes(saved.theme) ? saved.theme : current.theme;
    const nextLang = language(saved?.lang || current.lang);
    writeUserPrefs(userId, nextTheme, nextLang);
    const resolved = applyThemeToDom(nextTheme);
    if (i18n.language !== nextLang) {
      i18n.changeLanguage(nextLang);
    }
    set({ userId, theme: nextTheme, resolvedTheme: resolved, lang: nextLang });
  },

  setTheme: (nextTheme) => {
    if (!get().userId) picked.theme = nextTheme;
    const valid = ["light", "dark", "system"].includes(nextTheme) ? nextTheme : "light";
    const { userId, lang } = get();
    writeUserPrefs(userId, valid, lang);
    const resolved = applyThemeToDom(valid);
    set({ theme: valid, resolvedTheme: resolved });
  },

  setLanguage: (nextLang) => {
    if (!get().userId) picked.lang = nextLang;
    const valid = language(nextLang);
    const { userId, theme } = get();
    writeUserPrefs(userId, theme, valid);
    if (i18n.language !== valid) {
      i18n.changeLanguage(valid);
    }
    set({ lang: valid });
  },
}));

export function usePreferencesSync(userId) {
  const syncForUser = usePreferencesStore((s) => s.syncForUser);
  const theme = usePreferencesStore((s) => s.theme);

  useEffect(() => {
    syncForUser(userId || null);
  }, [userId, syncForUser]);

  useEffect(() => {
    if (theme !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const resolved = applyThemeToDom("system");
      usePreferencesStore.setState({ resolvedTheme: resolved });
    };
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, [theme]);
}
