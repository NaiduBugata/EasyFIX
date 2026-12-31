// Modular client speech adapter: uses server Whisper-compatible STT when configured,
// otherwise uses the browser Web Speech API with independent spoken-language selection.
import { api } from "./api";

const TELUGU_RE = /[\u0C00-\u0C7F]/;
const TELUGU_LETTER_RE = /[\u0C00-\u0C65\u0C6E-\u0C7F]/g;
const LATIN_WORD_RE = /[A-Za-z]{2,}/g;
const TE_LATN_MARKERS = new Set([
  "avutundi", "avuthundi", "avutunnayi", "avuthunnayi", "ayindi", "ayyindi", "baga", "cheppandi",
  "cheyandi", "cheyyali", "daggara", "ekkuva", "gurinchi", "ikkada", "akkada", "ivvandi", "kaavali",
  "kavali", "kuda", "laaga", "ledu", "ledhu", "leedu", "lo", "maa", "mee", "mundu", "neellu", "neelu",
  "nenu", "meeru", "nundi", "oka", "pani", "pettu", "pettandi", "raavadam", "ravadam", "thakkuva",
  "thappu", "tharvatha", "undi", "undhi", "unnayi", "vachindi", "vastundi", "vasthundi", "valla",
]);

let cachedCaps = null;

export const MAX_VOICE_WORDS = 500;

export const countWords = (text = "") => {
  const clean = String(text || "").trim();
  return clean ? clean.split(/\s+/).length : 0;
};

export const SPEECH_LANGS = [
  { id: "auto", label: "Auto", bcp: "te-IN" },
  { id: "te", label: "తెలుగు", bcp: "te-IN" },
  { id: "en", label: "English", bcp: "en-IN" },
];

export const LANG_NAMES = {
  en: "English",
  te: "Telugu",
  mixed: "Telugu + English",
  "te-Latn": "Telugu (English Script)",
};

export function detectLanguageFromText(text = "") {
  const clean = String(text || "").trim();
  if (!clean) return "";
  const teMatches = clean.match(TELUGU_LETTER_RE) || [];
  const latinWords = clean.match(LATIN_WORD_RE) || [];
  if (teMatches.length > 0 && TELUGU_RE.test(clean)) {
    return latinWords.length ? "mixed" : "te";
  }
  if (latinWords.length) {
    const lower = latinWords.map((w) => w.toLowerCase());
    const hits = lower.filter((w) => TE_LATN_MARKERS.has(w)).length;
    if (hits >= 2 || (hits >= 1 && lower.length <= 4)) return "te-Latn";
    return "en";
  }
  return "";
}

export async function getSpeechCapabilities() {
  if (cachedCaps) return cachedCaps;
  try {
    cachedCaps = await api.get("/speech/capabilities");
  } catch {
    cachedCaps = { serverStt: false, provider: "browser", autoDetect: false };
  }
  return cachedCaps;
}

export const browserSpeechCtor = () =>
  (typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition)) || null;

export const isVoiceSupported = (caps) =>
  Boolean(browserSpeechCtor() || (caps?.serverStt && typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia));

const SPEECH_ERROR_TEXT = {
  "not-allowed": "Microphone permission was denied. Allow access in browser settings or type manually.",
  "service-not-allowed": "Speech service is blocked in this browser. Please type manually.",
  "no-speech": "No speech was detected. Please speak clearly and try again.",
  "audio-capture": "No microphone was found on this device. Please type manually.",
  network: "Speech recognition could not connect. Check your network or type manually.",
  "language-not-supported": "Selected speech language is not supported by this browser.",
  aborted: "",
};

/**
 * Starts a voice recording/recognition session ONLY on explicit customer action.
 * Returns { stop(), cancel() } controller, or null when unsupported.
 */
export function startVoiceCapture({
  speechLang = "auto",
  capabilities,
  onState,
  onInterim,
  onFinal,
  onError,
}) {
  const useServer = Boolean(capabilities?.serverStt && (speechLang === "auto" || !browserSpeechCtor()));

  if (useServer && typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined") {
    let recorder = null;
    let stream = null;
    let cancelled = false;
    const chunks = [];

    const releaseStream = () => {
      try {
        stream?.getTracks().forEach((tr) => tr.stop());
      } catch {
        // ignore cleanup error
      }
      stream = null;
    };

    (async () => {
      try {
        onState?.("requesting");
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) return releaseStream();
        recorder = new MediaRecorder(stream);
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };
        recorder.onstop = async () => {
          releaseStream();
          if (cancelled || !chunks.length) {
            onState?.("idle");
            return;
          }
          onState?.("processing");
          try {
            const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
            const base64 = await new Promise((resolve, reject) => {
              const rd = new FileReader();
              rd.onload = () => resolve(String(rd.result || "").split(",")[1] || "");
              rd.onerror = () => reject(new Error("Read error"));
              rd.readAsDataURL(blob);
            });
            const res = await api.post("/speech/transcribe", {
              audio: base64,
              contentType: blob.type || "audio/webm",
              language: speechLang === "en" || speechLang === "te" ? speechLang : "",
            });
            if (res?.text) onFinal?.(res.text, res.detectedLang || "");
            onState?.("idle");
          } catch (err) {
            onState?.("idle");
            const msg = err?.response?.data?.detail || "Unable to transcribe audio. Please type manually.";
            onError?.(msg);
          }
        };
        recorder.start();
        onState?.("listening");
      } catch (err) {
        releaseStream();
        onState?.("idle");
        const denied = err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError";
        onError?.(
          denied
            ? SPEECH_ERROR_TEXT["not-allowed"]
            : "Could not access microphone. Please check permissions or type manually.",
        );
      }
    })();

    return {
      stop: () => {
        if (recorder && recorder.state !== "inactive") recorder.stop();
        else {
          cancelled = true;
          releaseStream();
          onState?.("idle");
        }
      },
      cancel: () => {
        cancelled = true;
        if (recorder && recorder.state !== "inactive") recorder.stop();
        releaseStream();
        onState?.("idle");
      },
    };
  }

  const Ctor = browserSpeechCtor();
  if (!Ctor) {
    onError?.("Voice input is not supported in this browser. Please type your description.");
    return null;
  }

  let stoppedManually = false;
  let fatalError = false;
  let activeRec = null;
  let resumeTimer = null;
  let restarts = 0;

  function launchSession() {
    if (stoppedManually || fatalError) return;
    const rec = new Ctor();
    activeRec = rec;
    const chosen = SPEECH_LANGS.find((x) => x.id === speechLang) || SPEECH_LANGS[0];
    rec.lang = chosen.bcp;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      if (stoppedManually || fatalError || activeRec !== rec) return;
      restarts = 0;
      onState?.("listening");
    };

    rec.onresult = (event) => {
      if (stoppedManually || fatalError || activeRec !== rec) return;
      let interim = "";
      let finalChunk = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const text = event.results[i]?.[0]?.transcript || "";
        if (event.results[i].isFinal) finalChunk += text + " ";
        else interim += text;
      }
      if (finalChunk.trim()) {
        const clean = finalChunk.trim();
        onFinal?.(clean, detectLanguageFromText(clean));
      }
      onInterim?.(interim.trim());
    };

    rec.onerror = (event) => {
      if (activeRec !== rec) return;
      const code = event?.error || "network";
      if (code === "aborted" && stoppedManually) return;
      // Short silence / pause triggers 'no-speech' in Web Speech API: keep continuous listening active.
      if (code === "no-speech" && !stoppedManually) return;
      fatalError = true;
      clearTimeout(resumeTimer);
      const msg = SPEECH_ERROR_TEXT[code] ?? "Voice recognition failed. Please try again or type manually.";
      if (msg) onError?.(msg);
      onInterim?.("");
      onState?.("idle");
    };

    rec.onend = () => {
      if (activeRec !== rec) return;
      onInterim?.("");
      if (stoppedManually || fatalError) {
        onState?.("idle");
        return;
      }
      // Browser ended continuous recognition early after a pause/turn: safely resume preserving captured text.
      if (restarts < 60) {
        restarts += 1;
        resumeTimer = setTimeout(() => launchSession(), 120);
      } else {
        onState?.("idle");
      }
    };

    try {
      rec.start();
    } catch {
      fatalError = true;
      onState?.("idle");
      onError?.("Could not start voice recognition. Please try again.");
    }
  }

  launchSession();
  if (fatalError) return null;

  return {
    stop: () => {
      stoppedManually = true;
      clearTimeout(resumeTimer);
      onInterim?.("");
      try {
        activeRec?.stop();
      } catch {
        // ignore stop errors
      }
      onState?.("idle");
    },
    cancel: () => {
      stoppedManually = true;
      fatalError = true;
      clearTimeout(resumeTimer);
      onInterim?.("");
      try {
        activeRec?.abort();
      } catch {
        // ignore abort errors
      }
      onState?.("idle");
    },
  };
}
