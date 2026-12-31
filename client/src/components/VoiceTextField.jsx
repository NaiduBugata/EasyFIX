// Compact text input / textarea with integrated microphone voice capture and language detection.
// Supports continuous dictation up to maxWords without overwriting existing text.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Mic, Square } from "lucide-react";
import {
  LANG_NAMES,
  MAX_VOICE_WORDS,
  SPEECH_LANGS,
  countWords,
  detectLanguageFromText,
  getSpeechCapabilities,
  startVoiceCapture,
} from "../services/speech";

export default function VoiceTextField({
  label,
  required = false,
  multiline = false,
  maxWords = MAX_VOICE_WORDS,
  name,
  value = "",
  placeholder = "",
  onChangeValue,
  detectedLang = "",
  onDetectedLangChange,
  className = "",
  registerProps = {},
}) {
  const { t } = useTranslation();
  const [speechLang, setSpeechLang] = useState("auto");
  const [voiceState, setVoiceState] = useState("idle"); // idle | requesting | listening | processing
  const [interim, setInterim] = useState("");
  const [voiceErr, setVoiceErr] = useState("");
  const [caps, setCaps] = useState(null);
  const ctrlRef = useRef(null);
  const ctrlFieldRef = useRef(null);
  const sessionRef = useRef(0);
  const latestRef = useRef(value);
  latestRef.current = value;

  useEffect(() => {
    let live = true;
    getSpeechCapabilities().then((c) => live && setCaps(c));
    return () => {
      live = false;
      ++sessionRef.current;
      ctrlRef.current?.cancel();
    };
  }, []);

  const wordCount = countWords(value);
  const detected = detectedLang || detectLanguageFromText(value);
  const active = voiceState === "listening" || voiceState === "requesting";
  const busyVoice = voiceState === "processing";

  function appendTranscript(chunk, hintedLang) {
    const clean = (chunk || "").trim();
    if (!clean) return;
    const base = String(latestRef.current || "").trimEnd();
    const baseWords = countWords(base);
    if (maxWords > 0 && baseWords >= maxWords) {
      ctrlRef.current?.stop();
      setVoiceErr(t("Maximum {{max}} words reached. Voice recording stopped.", { max: maxWords }));
      return;
    }
    const chunkWords = clean.split(/\s+/).filter(Boolean);
    let added = clean;
    let hitLimit = false;
    if (maxWords > 0 && baseWords + chunkWords.length >= maxWords) {
      const allowed = maxWords - baseWords;
      added = chunkWords.slice(0, allowed).join(" ");
      hitLimit = true;
    }
    const next = base ? (added ? `${base} ${added}` : base) : added;
    const resolved = detectLanguageFromText(next) || hintedLang || "";
    onChangeValue?.(next, resolved);
    onDetectedLangChange?.(resolved);
    if (hitLimit) {
      ctrlRef.current?.stop();
      setVoiceErr(t("Maximum {{max}} words reached. Voice recording stopped.", { max: maxWords }));
    }
  }

  function beginCapture(lang, resolvedCaps) {
    const sid = ++sessionRef.current;
    const controller = startVoiceCapture({
      speechLang: lang,
      capabilities: resolvedCaps,
      onState: (st) => {
        if (sessionRef.current === sid) setVoiceState(st);
      },
      onInterim: (txt) => {
        if (sessionRef.current === sid) setInterim(txt);
      },
      onFinal: (chunk, hintedLang) => {
        if (sessionRef.current === sid) appendTranscript(chunk, hintedLang);
      },
      onError: (err) => {
        if (sessionRef.current === sid) setVoiceErr(err);
      },
    });
    ctrlRef.current = controller;
  }

  async function toggleVoice() {
    setVoiceErr("");
    if (active) {
      ctrlRef.current?.stop();
      return;
    }
    if (busyVoice) return;
    if (maxWords > 0 && countWords(latestRef.current) >= maxWords) {
      setVoiceErr(t("Maximum {{max}} words reached. Edit your description to record more.", { max: maxWords }));
      return;
    }
    const resolvedCaps = caps || (await getSpeechCapabilities());
    if (!caps) setCaps(resolvedCaps);
    beginCapture(speechLang, resolvedCaps);
  }

  function handleFallbackLangChange(nextLang) {
    setSpeechLang(nextLang);
    setVoiceErr("");
    if (active) {
      ++sessionRef.current;
      ctrlRef.current?.cancel();
      ctrlRef.current = null;
      setInterim("");
      beginCapture(nextLang, caps);
    }
  }

  const Control = multiline ? "textarea" : "input";

  return (
    <div className="ef-label ef-voice-field">
      <div className="ef-voice-head">
        <label htmlFor={`voice-${name}`} className="ef-label-row">
          {t(label)} {required ? <span className="ef-req" aria-hidden="true">*</span> : <small className="ef-opt">({t("optional")})</small>}
        </label>
        <div className="ef-voice-meta">
          {detected && LANG_NAMES[detected] && (
            <span className="ef-lang-chip" title={t("Detected language")}>
              {t(LANG_NAMES[detected])}
            </span>
          )}
          {maxWords > 0 && (
            <span className="ef-word-count" data-limit={wordCount > maxWords ? "" : undefined}>
              {wordCount}/{maxWords} {t("words")}
            </span>
          )}
        </div>
      </div>

      <div
        className="ef-voice-input-wrap"
        data-recording={active ? "" : undefined}
        data-invalid={maxWords > 0 && wordCount > maxWords ? "" : undefined}
        onClick={(e) => {
          if (!e.target.closest(".ef-voice-mic")) ctrlFieldRef.current?.focus();
        }}
      >
        <Control
          ref={ctrlFieldRef}
          id={`voice-${name}`}
          name={name}
          required={required}
          placeholder={t(placeholder)}
          className={className}
          value={value}
          {...registerProps}
          onChange={(e) => {
            setVoiceErr("");
            const nextVal = e.target.value;
            const resolved = detectLanguageFromText(nextVal);
            onChangeValue?.(nextVal, resolved);
            onDetectedLangChange?.(resolved);
          }}
        />
        <button
          type="button"
          className="ef-voice-mic"
          data-active={active ? "" : undefined}
          disabled={busyVoice}
          aria-pressed={active}
          aria-label={t(active ? "Stop voice input" : "Start voice input for {{field}}", { field: t(label) })}
          title={t(active ? "Stop recording" : "Speak in English, Telugu or mixed")}
          onClick={toggleVoice}
        >
          {busyVoice ? (
            <Loader2 size={22} className="animate-spin" aria-hidden="true" />
          ) : active ? (
            <Square size={18} fill="currentColor" aria-hidden="true" />
          ) : (
            <Mic size={22} strokeWidth={1.9} aria-hidden="true" />
          )}
        </button>
      </div>

      {(active || busyVoice) && (
        <div className="ef-voice-status" role="status" aria-live="polite">
          <div className="ef-voice-status-main">
            <span className="ef-voice-dot" aria-hidden="true" />
            {active && <span className="ef-voice-rec-tag">{t("Recording")}</span>}
            <span className="ef-voice-status-msg">
              {voiceState === "requesting"
                ? t("Waiting for microphone permission…")
                : voiceState === "processing"
                  ? t("Transcribing speech…")
                  : interim
                    ? `${t("Listening:")} ${interim}`
                    : t("Listening… speak now")}
            </span>
          </div>
          {active && caps && !caps.autoDetect && (
            <select
              className="ef-voice-lang-fallback"
              aria-label={t("Spoken language for {{field}}", { field: t(label) })}
              title={t("Spoken language (independent of app language)")}
              value={speechLang}
              onChange={(e) => handleFallbackLangChange(e.target.value)}
            >
              {SPEECH_LANGS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.id === "auto" ? t("Auto (TE/EN)") : opt.label}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {voiceErr && (
        <p className="ef-voice-err" role="alert">
          {t(voiceErr)}
        </p>
      )}
    </div>
  );
}
