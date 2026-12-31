"""Language detection, modular translation adapters, MongoDB caching, and Telugu transliteration.

Uses pluggable translation adapters without installing heavy local AI models:
- Google Cloud Translation v2 (when TRANSLATION_PROVIDER=google_cloud and GOOGLE_TRANSLATE_API_KEY is set)
- LibreTranslate (when TRANSLATION_PROVIDER=libretranslate and LIBRETRANSLATE_URL is set)
- MyMemory public HTTP API (default free adapter for local/testing/serverless Vercel)
- Set TRANSLATION_PROVIDER=none to test graceful offline/failure handling without fake fallbacks.
"""
import hashlib
import logging
import os
import re
from typing import Protocol
import httpx
from app.services.engine import db, now

log = logging.getLogger('uvicorn.error')
TIMEOUT = httpx.Timeout(12.0)

TELUGU_START = 0x0C00
TELUGU_END = 0x0C7F

# High-frequency colloquial Romanized Telugu tokens (lowercase) to distinguish typed te-Latn from English.
TE_LATN_MARKERS = {
    'avutundi', 'avuthundi', 'avutunnayi', 'avuthunnayi', 'ayindi', 'ayyindi', 'baga', 'cheppandi',
    'cheyandi', 'cheyyali', 'daggara', 'ekkuva', 'gurinchi', 'ikkada', 'akkada', 'ivvandi', 'kaavali',
    'kavali', 'kuda', 'laaga', 'ledu', 'ledhu', 'leedu', 'lo', 'maa', 'mee', 'mundu', 'neellu', 'neelu',
    'nenu', 'meeru', 'nundi', 'oka', 'pani', 'pettu', 'pettandi', 'raavadam', 'ravadam', 'thakkuva',
    'thappu', 'tharvatha', 'undi', 'undhi', 'unnayi', 'vachindi', 'vastundi', 'vasthundi', 'valla',
}

# Telugu Unicode tables for accurate deterministic script-to-Latin transliteration.
VOWELS = {
    '\u0c05': 'a', '\u0c06': 'aa', '\u0c07': 'i', '\u0c08': 'ee', '\u0c09': 'u', '\u0c0a': 'oo',
    '\u0c0b': 'ru', '\u0c0c': 'lu', '\u0c0e': 'e', '\u0c0f': 'e', '\u0c10': 'ai',
    '\u0c12': 'o', '\u0c13': 'o', '\u0c14': 'au', '\u0c60': 'roo',
}
MATRAS = {
    '\u0c3e': 'aa', '\u0c3f': 'i', '\u0c40': 'ee', '\u0c41': 'u', '\u0c42': 'oo',
    '\u0c43': 'ru', '\u0c44': 'roo', '\u0c46': 'e', '\u0c47': 'e', '\u0c48': 'ai',
    '\u0c4a': 'o', '\u0c4b': 'o', '\u0c4c': 'au',
}
CONSONANTS = {
    '\u0c15': 'k', '\u0c16': 'kh', '\u0c17': 'g', '\u0c18': 'gh', '\u0c19': 'ng',
    '\u0c1a': 'ch', '\u0c1b': 'chh', '\u0c1c': 'j', '\u0c1d': 'jh', '\u0c1e': 'ny',
    '\u0c1f': 't', '\u0c20': 'th', '\u0c21': 'd', '\u0c22': 'dh', '\u0c23': 'n',
    '\u0c24': 't', '\u0c25': 'th', '\u0c26': 'd', '\u0c27': 'dh', '\u0c28': 'n',
    '\u0c2a': 'p', '\u0c2b': 'ph', '\u0c2c': 'b', '\u0c2d': 'bh', '\u0c2e': 'm',
    '\u0c2f': 'y', '\u0c30': 'r', '\u0c31': 'r', '\u0c32': 'l', '\u0c33': 'l',
    '\u0c34': 'zh', '\u0c35': 'v', '\u0c36': 'sh', '\u0c37': 'sh', '\u0c38': 's',
    '\u0c39': 'h', '\u0c58': 'ts', '\u0c59': 'dz',
}
VIRAMA = '\u0c4d'
ANUSVARA = '\u0c02'
VISARGA = '\u0c03'
CHANDRABINDU = '\u0c01'
DIGITS = {chr(0x0C66 + i): str(i) for i in range(10)}
ANUSVARA_M_NEXT = {'\u0c2a', '\u0c2b', '\u0c2c', '\u0c2d', '\u0c2e', '\u0c32', '\u0c35', '\u0c38', '\u0c39'}


class TranslationUnavailable(Exception):
    """Raised when no configured translation provider can translate text."""


class TranslationProvider(Protocol):
    name: str

    async def translate(self, text: str, source: str, target: str) -> str: ...


def _is_telugu_char(ch: str) -> bool:
    code = ord(ch)
    return TELUGU_START <= code <= TELUGU_END


def detect_language(text: str) -> str:
    """Detect whether text is Telugu ('te'), English ('en'), Mixed Telugu-English ('mixed'), or Romanized Telugu ('te-Latn')."""
    clean = (text or '').strip()
    if not clean:
        return 'unknown'
    te_chars = sum(1 for ch in clean if _is_telugu_char(ch) and not ('\u0c66' <= ch <= '\u0c6f'))
    latin_words = re.findall(r"[A-Za-z]{2,}", clean)
    if te_chars > 0:
        return 'mixed' if latin_words else 'te'
    if latin_words:
        lower_words = [w.lower() for w in latin_words]
        hits = sum(1 for w in lower_words if w in TE_LATN_MARKERS)
        if hits >= 2 or (hits >= 1 and len(lower_words) <= 4):
            return 'te-Latn'
        return 'en'
    return 'unknown'


def _transliterate_telugu_run(chunk: str) -> str:
    out = []
    i = 0
    n = len(chunk)
    while i < n:
        ch = chunk[i]
        if ch in DIGITS:
            out.append(DIGITS[ch])
            i += 1
            continue
        if ch in VOWELS:
            out.append(VOWELS[ch])
            i += 1
            continue
        if ch in CONSONANTS:
            # Handle conjunct క + ్ + ష -> ksh cleanly.
            if ch == '\u0c15' and i + 2 < n and chunk[i + 1] == VIRAMA and chunk[i + 2] == '\u0c37':
                base = 'ksh'
                j = i + 3
            else:
                base = CONSONANTS[ch]
                j = i + 1
            if j < n and chunk[j] == VIRAMA:
                out.append(base)
                i = j + 1
            elif j < n and chunk[j] in MATRAS:
                out.append(base + MATRAS[chunk[j]])
                i = j + 1
            else:
                out.append(base + 'a')
                i = j
            continue
        if ch in MATRAS:
            out.append(MATRAS[ch])
            i += 1
            continue
        if ch == ANUSVARA:
            nxt = chunk[i + 1] if i + 1 < n else ''
            out.append('m' if (not nxt or nxt in ANUSVARA_M_NEXT or not _is_telugu_char(nxt)) else 'n')
            i += 1
            continue
        if ch == VISARGA:
            out.append('h')
            i += 1
            continue
        if ch in (CHANDRABINDU, '\u0c00'):
            out.append('n')
            i += 1
            continue
        if ch == VIRAMA or ch in ('\u0c55', '\u0c56'):
            i += 1
            continue
        out.append(ch)
        i += 1
    return ''.join(out)


def transliterate_te_to_latin(text: str) -> str:
    """Transliterate Telugu Unicode segments to English script while preserving Latin words, numbers, and punctuation."""
    clean = (text or '').strip()
    if not clean:
        return ''
    parts = []
    buf = []
    in_te = False
    for ch in clean:
        te = _is_telugu_char(ch)
        if te != in_te and buf:
            seg = ''.join(buf)
            parts.append(_transliterate_telugu_run(seg) if in_te else seg)
            buf = []
        in_te = te
        buf.append(ch)
    if buf:
        seg = ''.join(buf)
        parts.append(_transliterate_telugu_run(seg) if in_te else seg)
    res = ''.join(parts)
    if res and res[0].isalpha():
        res = res[0].upper() + res[1:]
    return res


def _split_translation_chunks(text: str, max_chars: int = 380) -> list[str]:
    """Split long descriptions into sentence/word-preserving chunks so MyMemory never hits its 500-char cap."""
    clean = (text or '').strip()
    if len(clean) <= max_chars:
        return [clean] if clean else []
    sentences = [s.strip() for s in re.split(r'(?<=[.!?।\n])\s+', clean) if s.strip()]
    chunks: list[str] = []
    cur = ''
    for sent in sentences:
        if len(sent) > max_chars:
            if cur:
                chunks.append(cur)
                cur = ''
            word_buf = ''
            for word in sent.split():
                if len(word) > max_chars:
                    if word_buf:
                        chunks.append(word_buf)
                        word_buf = ''
                    for i in range(0, len(word), max_chars):
                        chunks.append(word[i:i + max_chars])
                elif not word_buf:
                    word_buf = word
                elif len(word_buf) + 1 + len(word) <= max_chars:
                    word_buf = f'{word_buf} {word}'
                else:
                    chunks.append(word_buf)
                    word_buf = word
            if word_buf:
                chunks.append(word_buf)
        elif not cur:
            cur = sent
        elif len(cur) + 1 + len(sent) <= max_chars:
            cur = f'{cur} {sent}'
        else:
            chunks.append(cur)
            cur = sent
    if cur:
        chunks.append(cur)
    return chunks


class MyMemoryProvider:
    name = 'mymemory'

    async def translate(self, text: str, source: str, target: str) -> str:
        email = os.getenv('MYMEMORY_EMAIL', '').strip()
        src = 'te' if source in ('te', 'mixed', 'te-Latn') else 'en'
        if src == target:
            return text
        chunks = _split_translation_chunks(text, max_chars=380)
        if not chunks:
            return ''
        out_parts: list[str] = []
        async with httpx.AsyncClient(timeout=TIMEOUT) as http:
            for chunk in chunks:
                params = {'q': chunk, 'langpair': f'{src}|{target}'}
                if email:
                    params['de'] = email
                r = await http.get('https://api.mymemory.translated.net/get', params=params)
                if r.status_code != 200:
                    raise TranslationUnavailable(f'MyMemory HTTP {r.status_code}')
                data = r.json()
                if int(data.get('responseStatus') or 0) != 200:
                    raise TranslationUnavailable(data.get('responseDetails') or 'MyMemory translation failed')
                translated = ((data.get('responseData') or {}).get('translatedText') or '').strip()
                if not translated:
                    raise TranslationUnavailable('Empty translation returned')
                out_parts.append(translated)
        return ' '.join(out_parts).strip()


class LibreTranslateProvider:
    name = 'libretranslate'

    async def translate(self, text: str, source: str, target: str) -> str:
        base = os.getenv('LIBRETRANSLATE_URL', '').strip().rstrip('/')
        if not base:
            raise TranslationUnavailable('LIBRETRANSLATE_URL not configured')
        src = 'te' if source in ('te', 'mixed', 'te-Latn') else 'en'
        payload = {'q': text, 'source': src, 'target': target, 'format': 'text'}
        key = os.getenv('LIBRETRANSLATE_API_KEY', '').strip()
        if key:
            payload['api_key'] = key
        async with httpx.AsyncClient(timeout=TIMEOUT) as http:
            r = await http.post(f'{base}/translate', json=payload)
        if r.status_code != 200:
            raise TranslationUnavailable(f'LibreTranslate HTTP {r.status_code}')
        out = (r.json().get('translatedText') or '').strip()
        if not out:
            raise TranslationUnavailable('Empty LibreTranslate result')
        return out


class GoogleCloudProvider:
    name = 'google_cloud'

    async def translate(self, text: str, source: str, target: str) -> str:
        key = os.getenv('GOOGLE_TRANSLATE_API_KEY', '').strip()
        if not key:
            raise TranslationUnavailable('GOOGLE_TRANSLATE_API_KEY not configured')
        src = 'te' if source == 'te' else ('en' if source == 'en' else '')
        payload = {'q': text, 'target': target, 'format': 'text'}
        if src:
            payload['source'] = src
        async with httpx.AsyncClient(timeout=TIMEOUT) as http:
            r = await http.post('https://translation.googleapis.com/language/translate/v2', params={'key': key}, json=payload)
        if r.status_code != 200:
            raise TranslationUnavailable(f'Google Translate HTTP {r.status_code}')
        items = (r.json().get('data') or {}).get('translations') or []
        out = (items[0].get('translatedText') if items else '') or ''
        if not out.strip():
            raise TranslationUnavailable('Empty Google Translate result')
        return out.strip()


def _providers() -> list[TranslationProvider]:
    mode = os.getenv('TRANSLATION_PROVIDER', 'auto').strip().lower()
    if mode in ('none', 'off', 'disabled'):
        return []
    if mode == 'google_cloud':
        return [GoogleCloudProvider()]
    if mode == 'libretranslate':
        return [LibreTranslateProvider()]
    if mode == 'mymemory':
        return [MyMemoryProvider()]
    chain: list[TranslationProvider] = []
    if os.getenv('GOOGLE_TRANSLATE_API_KEY', '').strip():
        chain.append(GoogleCloudProvider())
    if os.getenv('LIBRETRANSLATE_URL', '').strip():
        chain.append(LibreTranslateProvider())
    chain.append(MyMemoryProvider())
    return chain


def _cache_key(source: str, target: str, text: str) -> str:
    return hashlib.sha256(f'{source}:{target}:{text.strip()}'.encode('utf8')).hexdigest()


async def translate_cached(text: str, source: str, target: str) -> tuple[str, str]:
    """Translate text using MongoDB cache first, then active provider chain."""
    clean = (text or '').strip()
    if not clean:
        return '', ''
    key = _cache_key(source, target, clean)
    try:
        hit = await db.translation_cache.find_one({'_id': key}, {'translated': 1, 'provider': 1})
        if hit and hit.get('translated'):
            return hit['translated'], hit.get('provider', 'cache')
    except Exception:
        pass
    providers = _providers()
    if not providers:
        raise TranslationUnavailable('Translation provider disabled')
    last_err = 'Translation provider unavailable'
    for prov in providers:
        try:
            translated = await prov.translate(clean, source, target)
            if translated:
                try:
                    await db.translation_cache.update_one(
                        {'_id': key},
                        {'$set': {'source': source, 'target': target, 'text': clean, 'translated': translated, 'provider': prov.name, 'at': now()}},
                        upsert=True,
                    )
                except Exception:
                    pass
                return translated, prov.name
        except Exception as exc:
            last_err = str(exc) or last_err
            log.warning('Translation failed with %s (%s->%s): %s', prov.name, source, target, last_err)
    raise TranslationUnavailable(last_err)


async def _translate_mixed_to_te(text: str) -> tuple[str, str]:
    """Translate Latin segments of mixed Telugu-English text into Telugu script while preserving existing Telugu words."""
    tokens = re.findall(r'[A-Za-z][A-Za-z0-9\'-]*(?:\s+[A-Za-z][A-Za-z0-9\'-]*)*|[^A-Za-z]+', text)
    out = []
    used_provider = ''
    for tok in tokens:
        if re.search(r'[A-Za-z]{2,}', tok):
            tr, prov = await translate_cached(tok, 'en', 'te')
            out.append(tr)
            used_provider = used_provider or prov
        else:
            out.append(tok)
    return ''.join(out).strip(), used_provider


async def localize_booking_text(text: str, explicit_source: str = '') -> dict:
    """Build original-preserving localized representations (en, te, te-Latn) for customer booking text or instructions."""
    clean = (text or '').strip()
    if not clean:
        return {
            'original': '',
            'sourceLang': '',
            'translations': {'en': '', 'te': '', 'te-Latn': ''},
            'status': 'empty',
            'provider': '',
            'error': '',
        }
    detected = detect_language(clean)
    source = explicit_source if explicit_source in ('en', 'te', 'mixed', 'te-Latn') and (detected in ('unknown', explicit_source) or (explicit_source == 'mixed' and detected in ('te', 'en'))) else detected
    if source == 'unknown':
        source = 'en'

    translations = {'en': '', 'te': '', 'te-Latn': ''}
    providers_used = set()
    errors = []

    if source == 'en':
        translations['en'] = clean
        try:
            te_val, prov = await translate_cached(clean, 'en', 'te')
            translations['te'] = te_val
            translations['te-Latn'] = transliterate_te_to_latin(te_val)
            if prov:
                providers_used.add(prov)
        except TranslationUnavailable as exc:
            errors.append(str(exc))

    elif source == 'te':
        translations['te'] = clean
        translations['te-Latn'] = transliterate_te_to_latin(clean)
        try:
            en_val, prov = await translate_cached(clean, 'te', 'en')
            translations['en'] = en_val
            if prov:
                providers_used.add(prov)
        except TranslationUnavailable as exc:
            errors.append(str(exc))

    elif source == 'mixed':
        # Transliterating mixed text keeps English loanwords intact and renders Telugu words in Latin script.
        translations['te-Latn'] = transliterate_te_to_latin(clean)
        try:
            en_val, prov = await translate_cached(clean, 'mixed', 'en')
            translations['en'] = en_val
            if prov:
                providers_used.add(prov)
        except TranslationUnavailable as exc:
            errors.append(str(exc))
        try:
            if translations['en']:
                te_val, prov = await translate_cached(translations['en'], 'en', 'te')
            else:
                te_val, prov = await _translate_mixed_to_te(clean)
            translations['te'] = te_val
            if prov:
                providers_used.add(prov)
        except TranslationUnavailable as exc:
            errors.append(str(exc))

    elif source == 'te-Latn':
        translations['te-Latn'] = clean
        try:
            en_val, prov = await translate_cached(clean, 'te', 'en')
            translations['en'] = en_val
            if prov:
                providers_used.add(prov)
        except TranslationUnavailable as exc:
            errors.append(str(exc))
        try:
            te_val, prov = await translate_cached(translations['en'] or clean, 'en', 'te')
            translations['te'] = te_val
            if prov:
                providers_used.add(prov)
        except TranslationUnavailable as exc:
            errors.append(str(exc))

    filled = sum(1 for v in translations.values() if v)
    if filled == 3 and not errors:
        status = 'completed'
    elif filled > 0 and not errors:
        status = 'completed'
    elif errors and filled > 1:
        status = 'partial'
    elif errors:
        status = 'unavailable'
    else:
        status = 'completed'

    return {
        'original': clean,
        'sourceLang': source,
        'translations': translations,
        'status': status,
        'provider': ','.join(sorted(providers_used)),
        'error': errors[0] if errors else '',
    }
