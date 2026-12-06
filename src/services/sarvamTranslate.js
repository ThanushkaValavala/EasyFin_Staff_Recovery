const SARVAM_STT_ENDPOINT = 'https://api.sarvam.ai/speech-to-text';
const SARVAM_MODEL = 'saaras:v4';
const SARVAM_MODE = 'translate';
const SARVAM_TIMEOUT_MS = 25000;

class SarvamTranslateError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'SarvamTranslateError';
    this.status = status;
    this.code = code;
    this.isSarvamError = true;
  }
}

async function readErrorDetail(res) {
  try {
    const body = await res.json();
    if (!body || typeof body !== 'object') return '';
    return String(
      (body.error && body.error.message) ||
      body.detail ||
      body.message ||
      ''
    );
  } catch (_) {
    return '';
  }
}

/**
 * Translate spoken audio buffer to English text using Sarvam AI REST API.
 * Never logs or returns the API key, audio buffer, transcript, or raw request.
 */
async function translateToEnglish(buffer, filename = 'speech.m4a', mimeType = 'audio/mp4') {
  const apiKey = process.env.SARVAM_API_KEY;
  if (!apiKey || !String(apiKey).trim()) {
    throw new SarvamTranslateError(
      503,
      'SARVAM_NOT_CONFIGURED',
      'Speech translation service is not configured.'
    );
  }

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new SarvamTranslateError(
      400,
      'INVALID_AUDIO',
      'Audio recording is empty. Please try again.'
    );
  }

  const safeFilename = (filename && String(filename).trim()) || 'speech.m4a';
  const safeMime = (mimeType && String(mimeType).trim()) || 'audio/mp4';

  const form = new FormData();
  form.append('file', new Blob([buffer], { type: safeMime }), safeFilename);
  form.append('model', SARVAM_MODEL);
  form.append('mode', SARVAM_MODE);
  form.append('language_code', 'unknown');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SARVAM_TIMEOUT_MS);

  let res;
  try {
    res = await globalThis.fetch(SARVAM_STT_ENDPOINT, {
      method: 'POST',
      headers: {
        'api-subscription-key': String(apiKey).trim(),
      },
      body: form,
      signal: controller.signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new SarvamTranslateError(
        502,
        'SARVAM_TIMEOUT',
        'Speech translation timed out. Please try again.'
      );
    }
    throw new SarvamTranslateError(
      502,
      'SARVAM_NETWORK_ERROR',
      'Speech translation service is unreachable. Please try again.'
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    if (res.status === 403 || res.status === 401) {
      throw new SarvamTranslateError(
        502,
        'SARVAM_AUTH_ERROR',
        'Speech translation service is temporarily unavailable.'
      );
    }

    if (res.status === 429) {
      throw new SarvamTranslateError(
        503,
        'SARVAM_RATE_LIMIT',
        'Speech translation service is busy. Please try again.'
      );
    }

    if (res.status === 400 || res.status === 413) {
      const detail = await readErrorDetail(res);
      if (/too\s*long|duration|exceed|30\s*s|limit|length/i.test(detail) || res.status === 413) {
        throw new SarvamTranslateError(
          400,
          'AUDIO_TOO_LONG',
          'Recording is too long. Please keep it within 30 seconds.'
        );
      }
      throw new SarvamTranslateError(
        400,
        'INVALID_AUDIO',
        'Could not process the audio recording. Please try again.'
      );
    }

    throw new SarvamTranslateError(
      502,
      'SARVAM_UPSTREAM_ERROR',
      'Speech translation failed. Please try again.'
    );
  }

  let data;
  try {
    data = await res.json();
  } catch (_) {
    throw new SarvamTranslateError(
      502,
      'SARVAM_INVALID_RESPONSE',
      'Speech translation returned an invalid response. Please try again.'
    );
  }

  if (!data || typeof data !== 'object' || typeof data.transcript !== 'string') {
    throw new SarvamTranslateError(
      502,
      'SARVAM_INVALID_RESPONSE',
      'Speech translation returned an invalid response. Please try again.'
    );
  }

  return data.transcript.trim();
}

module.exports = {
  translateToEnglish,
  SarvamTranslateError,
  SARVAM_STT_ENDPOINT,
  SARVAM_MODEL,
  SARVAM_MODE,
  SARVAM_TIMEOUT_MS,
};
