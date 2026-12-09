export const SUPPORTED_TRANSLATION_LANGUAGES = Object.freeze([
  // Top-priority Indian languages pinned first in exact requested order
  { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', priority: true },
  { code: 'te', label: 'Telugu', nativeLabel: 'తెలుగు', priority: true },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', priority: true },
  { code: 'pa', label: 'Punjabi', nativeLabel: 'ਪੰਜਾਬੀ', priority: true },
  // Additional Indian & reference languages
  { code: 'bn', label: 'Bengali', nativeLabel: 'বাংলা', priority: false },
  { code: 'mr', label: 'Marathi', nativeLabel: 'मराठी', priority: false },
  { code: 'gu', label: 'Gujarati', nativeLabel: 'ગુજરાતી', priority: false },
  { code: 'kn', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ', priority: false },
  { code: 'ml', label: 'Malayalam', nativeLabel: 'മലയാളം', priority: false },
  { code: 'or', label: 'Odia', nativeLabel: 'ଓଡ଼ିଆ', priority: false },
  { code: 'as', label: 'Assamese', nativeLabel: 'অসমীয়া', priority: false },
  { code: 'ur', label: 'Urdu', nativeLabel: 'اردو', priority: false },
  { code: 'en', label: 'English', nativeLabel: 'English', priority: false },
]);

const LANGUAGE_MAP = new Map(SUPPORTED_TRANSLATION_LANGUAGES.map((l) => [l.code, l]));
const MAX_CACHE_ENTRIES = 1000;
const translationCache = new Map();

function getCachedTranslation(key) {
  if (!translationCache.has(key)) return null;
  const value = translationCache.get(key);
  // Refresh LRU order
  translationCache.delete(key);
  translationCache.set(key, value);
  return value;
}

function setCachedTranslation(key, value) {
  if (translationCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = translationCache.keys().next().value;
    if (oldestKey) translationCache.delete(oldestKey);
  }
  translationCache.set(key, value);
}

async function fetchWithTimeout(url, fetchImpl = globalThis.fetch, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function translateViaGtx(text, targetLanguage, sourceLanguage = 'auto', fetchImpl = globalThis.fetch) {
  const params = new URLSearchParams({
    client: 'gtx',
    sl: sourceLanguage || 'auto',
    tl: targetLanguage,
    dt: 't',
    q: text,
  });
  const res = await fetchWithTimeout(
    `https://translate.googleapis.com/translate_a/single?${params.toString()}`,
    fetchImpl
  );
  if (!res.ok) {
    throw new Error(`GTX HTTP ${res.status}`);
  }
  const json = await res.json();
  const segments = Array.isArray(json?.[0]) ? json[0] : [];
  const translatedText = segments.map((part) => part?.[0] || '').join('').trim();
  if (!translatedText) {
    throw new Error('Empty GTX translation response');
  }
  return {
    translatedText,
    detectedSourceLanguage: typeof json?.[2] === 'string' ? json[2] : sourceLanguage || 'auto',
  };
}

async function translateViaMyMemory(text, targetLanguage, sourceLanguage = 'en', fetchImpl = globalThis.fetch) {
  const effectiveSource = sourceLanguage && sourceLanguage !== 'auto' ? sourceLanguage : 'en';
  const params = new URLSearchParams({
    q: text,
    langpair: `${effectiveSource}|${targetLanguage}`,
  });
  const res = await fetchWithTimeout(
    `https://api.mymemory.translated.net/get?${params.toString()}`,
    fetchImpl
  );
  if (!res.ok) {
    throw new Error(`MyMemory HTTP ${res.status}`);
  }
  const json = await res.json();
  const translatedText = String(json?.responseData?.translatedText || '').trim();
  if (!translatedText || json?.responseStatus === 403) {
    throw new Error('MyMemory translation unavailable');
  }
  return {
    translatedText,
    detectedSourceLanguage: effectiveSource,
  };
}

/**
 * Translates a chat message into one of the curated Indian / workflow languages,
 * using an in-memory LRU cache and provider fallback when needed.
 */
export async function translateMessageText(
  { text, targetLanguage, sourceLanguage = 'auto' },
  { fetchImpl = globalThis.fetch, bypassCache = false } = {}
) {
  const cleanText = String(text || '').trim();
  const langMeta = LANGUAGE_MAP.get(String(targetLanguage || '').toLowerCase());
  if (!langMeta) {
    const err = new Error(`Unsupported target language: ${targetLanguage}`);
    err.statusCode = 400;
    err.code = 'UNSUPPORTED_TRANSLATION_LANGUAGE';
    throw err;
  }

  if (!cleanText) {
    return {
      translatedText: '',
      detectedSourceLanguage: sourceLanguage || 'auto',
      targetLanguage: langMeta.code,
      targetLabel: langMeta.label,
      nativeLabel: langMeta.nativeLabel,
      cached: false,
    };
  }

  const cacheKey = `${langMeta.code}:${sourceLanguage || 'auto'}:${cleanText}`;
  if (!bypassCache) {
    const cached = getCachedTranslation(cacheKey);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  let output;
  try {
    output = await translateViaGtx(cleanText, langMeta.code, sourceLanguage, fetchImpl);
  } catch {
    output = await translateViaMyMemory(cleanText, langMeta.code, sourceLanguage, fetchImpl);
  }

  const result = {
    translatedText: output.translatedText,
    detectedSourceLanguage: output.detectedSourceLanguage,
    targetLanguage: langMeta.code,
    targetLabel: langMeta.label,
    nativeLabel: langMeta.nativeLabel,
    cached: false,
  };
  if (!bypassCache) {
    setCachedTranslation(cacheKey, result);
  }
  return result;
}
