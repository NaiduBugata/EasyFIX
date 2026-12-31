"""Speech recognition, language detection, and booking text localization routes."""
import base64
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from app.services import scope
from app.services.engine import db, require
from app.services.language import detect_language, localize_booking_text
from app.services.speech import capabilities, transcribe_audio


class DetectIn(BaseModel):
    text: str = Field(default='', max_length=15000)


class TranscribeIn(BaseModel):
    audio: str = Field(min_length=1, max_length=15000000)
    contentType: str = Field(default='audio/webm', max_length=80)
    language: str = Field(default='', max_length=16)


def routes(auth):
    r = APIRouter()
    me = Depends(auth)

    @r.get('/api/speech/capabilities')
    async def speech_caps():
        return capabilities()

    @r.post('/api/speech/transcribe')
    async def transcribe(body: TranscribeIn, u=me):
        try:
            raw = body.audio.split(',', 1)[-1]
            data = base64.b64decode(raw, validate=True)
        except Exception:
            raise HTTPException(422, 'Invalid audio payload.')
        ext = 'wav' if 'wav' in body.contentType else ('mp4' if 'mp4' in body.contentType else 'webm')
        result = await transcribe_audio(data, f'voice.{ext}', body.contentType, body.language)
        detected = detect_language(result['text'])
        return {
            'text': result['text'],
            'detectedLang': detected if detected != 'unknown' else (result.get('language') or 'en'),
            'provider': result['provider'],
        }

    @r.post('/api/language/detect')
    async def detect(body: DetectIn, u=me):
        return {'language': detect_language(body.text)}

    @r.post('/api/bookings/{key}/localize')
    async def localize_job(key: str, u=me):
        job = await db.service_requests.find_one({'_id': key})
        require(job, 404)
        party = u['_id'] in (job.get('customer'), job.get('worker'))
        agent_ok = u['role'] == 'agent' and bool(await db.agent_assignments.find_one({'agent': u['_id'], 'locality': job.get('area'), 'active': True}, {'_id': 1}))
        require(scope.sees_job(u, job) or party or agent_ok, 403)

        updates = {}
        orig_text = (job.get('text') or '').strip()
        if orig_text and (not job.get('textTranslations') or job.get('textTranslationStatus') in ('', None, 'unavailable', 'partial')):
            loc_t = await localize_booking_text(orig_text, job.get('textLang', ''))
            updates['textLang'] = loc_t['sourceLang']
            updates['textTranslations'] = loc_t['translations']
            updates['textTranslationStatus'] = loc_t['status']
            updates['textTranslationError'] = loc_t['error']

        orig_inst = (job.get('instructions') or '').strip()
        if orig_inst and (not job.get('instructionsTranslations') or job.get('instructionsTranslationStatus') in ('', None, 'unavailable', 'partial')):
            loc_i = await localize_booking_text(orig_inst, job.get('instructionsLang', ''))
            updates['instructionsLang'] = loc_i['sourceLang']
            updates['instructionsTranslations'] = loc_i['translations']
            updates['instructionsTranslationStatus'] = loc_i['status']
            updates['instructionsTranslationError'] = loc_i['error']

        if updates:
            # Never modify original 'text' or 'instructions' columns when saving/updating cached translations.
            await db.service_requests.update_one({'_id': key}, {'$set': updates})

        return {
            'textLang': updates.get('textLang', job.get('textLang', '')),
            'textTranslations': updates.get('textTranslations', job.get('textTranslations', {})),
            'textTranslationStatus': updates.get('textTranslationStatus', job.get('textTranslationStatus', '')),
            'textTranslationError': updates.get('textTranslationError', job.get('textTranslationError', '')),
            'instructionsLang': updates.get('instructionsLang', job.get('instructionsLang', '')),
            'instructionsTranslations': updates.get('instructionsTranslations', job.get('instructionsTranslations', {})),
            'instructionsTranslationStatus': updates.get('instructionsTranslationStatus', job.get('instructionsTranslationStatus', '')),
            'instructionsTranslationError': updates.get('instructionsTranslationError', job.get('instructionsTranslationError', '')),
        }

    return r
