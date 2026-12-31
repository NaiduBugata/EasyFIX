"""Modular server-side speech-to-text adapter (Whisper-compatible REST providers).

Audio is processed purely in memory and never persisted to disk or database.
When STT_PROVIDER is unset/none, clients automatically use the browser Web Speech API
with clear spoken-language controls.
"""
import os
import httpx
from fastapi import HTTPException

TIMEOUT = httpx.Timeout(45.0)
MAX_AUDIO_BYTES = 10 * 1024 * 1024


def capabilities() -> dict:
    provider = os.getenv('STT_PROVIDER', 'none').strip().lower() or 'none'
    key = os.getenv('STT_API_KEY', '').strip()
    active = provider in ('openai', 'groq') and bool(key)
    return {
        'serverStt': active,
        'provider': provider if active else 'browser',
        'autoDetect': active,
        'supportedLanguages': ['en', 'te', 'mixed'],
    }


async def transcribe_audio(data: bytes, filename: str = 'voice.webm', content_type: str = 'audio/webm', language: str = '') -> dict:
    caps = capabilities()
    if not caps['serverStt']:
        raise HTTPException(503, 'Server speech recognition is not configured. Use browser voice input or type manually.')
    if not data:
        raise HTTPException(422, 'No audio captured. Please speak clearly and try again.')
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(413, 'Audio recording is too large.')

    provider = caps['provider']
    key = os.getenv('STT_API_KEY', '').strip()
    if provider == 'groq':
        url = os.getenv('STT_URL', 'https://api.groq.com/openai/v1/audio/transcriptions').strip()
        model = os.getenv('STT_MODEL', 'whisper-large-v3-turbo').strip()
    else:
        url = os.getenv('STT_URL', 'https://api.openai.com/v1/audio/transcriptions').strip()
        model = os.getenv('STT_MODEL', 'whisper-1').strip()

    form = {'model': model, 'response_format': 'verbose_json'}
    clean_lang = (language or '').strip().lower()
    if clean_lang in ('en', 'te'):
        form['language'] = clean_lang

    try:
        async with httpx.AsyncClient(timeout=TIMEOUT) as http:
            r = await http.post(
                url,
                headers={'Authorization': f'Bearer {key}'},
                data=form,
                files={'file': (filename or 'voice.webm', data, content_type or 'audio/webm')},
            )
    except httpx.HTTPError as exc:
        raise HTTPException(502, f'Speech service unreachable: {exc}')

    if r.status_code != 200:
        raise HTTPException(502, f'Speech service returned HTTP {r.status_code}.')
    body = r.json()
    text = (body.get('text') or '').strip()
    if not text:
        raise HTTPException(422, 'No speech recognized in the recording.')
    return {
        'text': text,
        'language': (body.get('language') or '').strip(),
        'provider': provider,
    }
