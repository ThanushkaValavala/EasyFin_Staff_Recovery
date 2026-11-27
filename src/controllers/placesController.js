// src/controllers/placesController.js
const https = require('https');

// Per-agent rate limiting: 3 requests per second
const agentRequests = new Map();
const RATE_LIMIT_WINDOW_MS = 1000;
const MAX_REQUESTS_PER_WINDOW = 3;

// In-memory query cache: 60 seconds TTL, cap 500 entries
const queryCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

function isRateLimited(agentKey) {
  const key = agentKey || 'anonymous';
  const now = Date.now();
  let timestamps = agentRequests.get(key);
  if (!timestamps) {
    timestamps = [];
    agentRequests.set(key, timestamps);
  }
  timestamps = timestamps.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (timestamps.length >= MAX_REQUESTS_PER_WINDOW) {
    agentRequests.set(key, timestamps);
    return true;
  }
  timestamps.push(now);
  agentRequests.set(key, timestamps);

  // Periodic cleanup if map gets large
  if (agentRequests.size > 1000) {
    for (const [k, times] of agentRequests.entries()) {
      if (!times.some((t) => now - t < RATE_LIMIT_WINDOW_MS)) {
        agentRequests.delete(k);
      }
    }
  }

  return false;
}

function getCached(key) {
  const entry = queryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    queryCache.delete(key);
    return null;
  }
  return entry.results;
}

function setCached(key, results) {
  const now = Date.now();
  if (queryCache.size >= MAX_CACHE_ENTRIES) {
    for (const [k, item] of queryCache.entries()) {
      if (now > item.expiresAt) {
        queryCache.delete(k);
      }
    }
  }
  while (queryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = queryCache.keys().next().value;
    if (oldestKey === undefined) break;
    queryCache.delete(oldestKey);
  }
  queryCache.set(key, {
    results,
    expiresAt: now + CACHE_TTL_MS
  });
}

function provider(actionOrOptions, maybeParams) {
  let action;
  let params;
  if (typeof actionOrOptions === 'object' && actionOrOptions !== null) {
    action = actionOrOptions.type || actionOrOptions.action;
    params = actionOrOptions;
  } else {
    action = actionOrOptions;
    params = maybeParams || {};
  }

  const apiKey = (process.env.PLACES_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('Place search is not configured.');
    err.name = 'ConfigError';
    err.statusCode = 503;
    return Promise.reject(err);
  }

  let path;
  const apiKeyEnc = encodeURIComponent(apiKey);
  const limit = params.limit || 5;

  if (action === 'search') {
    const text = params.text || params.q || params.query || '';
    const filter = params.filter ? encodeURIComponent(params.filter) : 'countrycode:in';
    path = `/v1/geocode/search?text=${encodeURIComponent(text)}&filter=${filter}&limit=${encodeURIComponent(limit)}&apiKey=${apiKeyEnc}`;
  } else if (action === 'autocomplete') {
    const text = params.text || params.q || params.query || '';
    const filter = params.filter ? encodeURIComponent(params.filter) : 'countrycode:in';
    path = `/v1/geocode/autocomplete?text=${encodeURIComponent(text)}&filter=${filter}&limit=${encodeURIComponent(limit)}&apiKey=${apiKeyEnc}`;
  } else if (action === 'reverse') {
    const lat = params.lat;
    const lon = params.lon;
    path = `/v1/geocode/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&apiKey=${apiKeyEnc}`;
  } else {
    const err = new Error('Unsupported provider action');
    err.name = 'ProviderError';
    err.statusCode = 400;
    return Promise.reject(err);
  }

  const options = {
    hostname: 'api.geoapify.com',
    path,
    method: 'GET',
    headers: {
      'User-Agent': 'EasyFinRecoveryApp/1.0'
    },
    timeout: 5000
  };

  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const err = new Error('Provider returned non-200 status');
          err.name = 'ProviderError';
          err.statusCode = res.statusCode;
          return reject(err);
        }
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          const err = new Error('Invalid JSON from provider');
          err.name = 'ParseError';
          err.statusCode = 502;
          reject(err);
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      const err = new Error('Provider request timed out');
      err.name = 'TimeoutError';
      err.code = 'ETIMEDOUT';
      err.statusCode = 504;
      reject(err);
    });

    req.on('error', (e) => {
      const err = new Error('Provider request failed');
      err.name = e.name || 'NetworkError';
      err.code = e.code;
      err.statusCode = 502;
      reject(err);
    });

    req.end();
  });
}

function normalizeLocality(str) {
  if (!str || typeof str !== 'string') return '';
  let s = str.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  // Spelling variants
  s = s.replace(/hally$/g, 'halli');
  s = s.replace(/hally/g, 'halli');
  s = s.replace(/pura$/g, 'pur');
  s = s.replace(/puram$/g, 'pur');
  s = s.replace(/nagara$/g, 'nagar');
  s = s.replace(/haralur/g, 'harlur');
  return s;
}

function detectLocality(query) {
  const trimmed = String(query || '').trim();
  if (!trimmed) return '';

  const inMatch = trimmed.match(/(?:in|at|near)\s+([a-zA-Z0-9\s]+)$/i);
  if (inMatch && inMatch[1].trim().length >= 3) {
    return inMatch[1].trim();
  }

  const words = trimmed.split(/\s+/);
  if (words.length === 1) return trimmed;

  const suffixPattern = /(?:halli|hally|pur|pura|puram|nagar|nagara|palya|sandra|kere|kunte|mangala|godi|layout|circle|colony|board)$/i;
  for (const w of words) {
    if (suffixPattern.test(w) && w.length >= 4) {
      return w;
    }
  }

  return trimmed;
}

function matchesLocality(feature, typedLocality) {
  if (!feature || !feature.properties) return false;
  const p = feature.properties;
  const normTarget = normalizeLocality(typedLocality);
  if (!normTarget) return false;

  const structuredFields = [
    p.quarter,
    p.suburb,
    p.neighbourhood,
    p.district,
    p.city_district,
    p.name,
    p.village,
    p.town,
    p.city,
  ].filter(Boolean);

  let hasMatch = false;
  for (const fld of structuredFields) {
    const norm = normalizeLocality(fld);
    if (!norm) continue;
    if (norm === normTarget || norm.startsWith(normTarget) || norm.endsWith(normTarget)) {
      hasMatch = true;
      break;
    }
  }

  if (!hasMatch) return false;

  // Strict check: if suburb or neighbourhood is another distinct locality, exclude it
  // unless quarter or name specifically matches the target locality.
  const nameNorm = normalizeLocality(p.name);
  const quarterNorm = normalizeLocality(p.quarter);
  const isTargetInNameOrQuarter =
    (nameNorm && (nameNorm === normTarget || nameNorm.startsWith(normTarget))) ||
    (quarterNorm && (quarterNorm === normTarget || quarterNorm.startsWith(normTarget)));

  if (!isTargetInNameOrQuarter && p.suburb) {
    const suburbNorm = normalizeLocality(p.suburb);
    if (suburbNorm && suburbNorm !== normTarget && !suburbNorm.startsWith(normTarget)) {
      return false;
    }
  }

  return true;
}

function formatFeature(feature, typedLocality) {
  const p = feature.properties || {};
  const coords = feature.geometry && feature.geometry.coordinates;
  const longitude = (p.lon !== undefined && p.lon !== null)
    ? p.lon
    : (coords && coords[0] !== undefined ? coords[0] : null);
  const latitude = (p.lat !== undefined && p.lat !== null)
    ? p.lat
    : (coords && coords[1] !== undefined ? coords[1] : null);

  const rawName = p.name || '';
  const locality = p.quarter || p.suburb || p.neighbourhood || p.district || p.city_district || typedLocality || '';
  const city = p.city || p.county || '';
  const pin = p.postcode || '';

  // Readable line: name, locality, city, PIN
  const parts = [];
  if (rawName) parts.push(rawName);
  if (locality && locality.toLowerCase() !== rawName.toLowerCase()) parts.push(locality);
  if (city && city.toLowerCase() !== locality.toLowerCase() && city.toLowerCase() !== rawName.toLowerCase()) parts.push(city);
  if (pin) parts.push(pin);

  const readableLine = parts.join(', ');

  return {
    name: readableLine,
    displayName: readableLine,
    address: readableLine,
    rawName,
    locality,
    city,
    postcode: pin,
    latitude,
    longitude,
    state: p.state || '',
    country: p.country || '',
    type: p.result_type || p.category || p.type || p.osm_type || ''
  };
}

function scoreFeature(feature, typedLocality, query) {
  const p = feature.properties || {};
  const normQuery = normalizeLocality(query);
  const normLoc = normalizeLocality(typedLocality);

  const normName = normalizeLocality(p.name || '');
  const normQuarter = normalizeLocality(p.quarter || '');
  const normSuburb = normalizeLocality(p.suburb || '');
  const normNeighbourhood = normalizeLocality(p.neighbourhood || '');

  let score = 0;

  // 1. Exact match on the locality name itself (e.g. name === "Kaikondrahalli")
  if (normName === normLoc || normName === normQuery) {
    score += 1000;
  }
  // 2. Name starts with the query/locality (e.g. "Kaikondrahalli Lake")
  else if (normName.startsWith(normLoc) || normName.startsWith(normQuery)) {
    score += 800;
  }
  // 3. Name contains the query/locality
  else if (normName.includes(normLoc) || normName.includes(normQuery)) {
    score += 600;
  }

  // 4. Locality / quarter / suburb matches
  if (normQuarter === normLoc || normSuburb === normLoc || normNeighbourhood === normLoc) {
    score += 400;
  } else if (normQuarter.startsWith(normLoc) || normSuburb.startsWith(normLoc)) {
    score += 200;
  }

  // 5. Geographic preference for local metro area (Bengaluru / Bangalore)
  const cityNorm = normalizeLocality(p.city || '');
  if (cityNorm.includes('bengaluru') || cityNorm.includes('bangalore')) {
    score += 100;
  }

  // 6. Result type preference
  const type = p.result_type || '';
  if (type === 'suburb' || type === 'locality' || type === 'quarter') {
    score += 50;
  }

  return score;
}

const getProvider = () => exports.provider || provider;

function photonSearch(query) {
  return getProvider()('autocomplete', { text: query, limit: 5 });
}

function photonReverse(lat, lon) {
  return getProvider()('reverse', { lat, lon });
}

// GET /recovery/places/search?q=...
exports.searchPlaces = async (req, res) => {
  try {
    const agentId = (req.agent && req.agent._id) || (req.staff && req.staff._id);
    const agentKey = agentId ? agentId.toString() : req.ip;

    if (isRateLimited(agentKey)) {
      return res.status(429).json({ success: false, message: 'Too many requests. Please wait a moment.' });
    }

    const query = String(req.query.q || '').trim();
    if (!query || query.length < 3) {
      return res.status(400).json({ success: false, message: 'Query must be at least 3 characters.' });
    }
    if (query.length > 200) {
      return res.status(400).json({ success: false, message: 'Query too long.' });
    }

    const cacheKey = query.toLowerCase();
    const cached = getCached(cacheKey);
    if (cached) {
      return res.status(200).json({ success: true, results: cached.results || cached, typedLocality: cached.typedLocality });
    }

    const apiKey = (process.env.PLACES_API_KEY || '').trim();
    if (!apiKey) {
      return res.status(503).json({ success: false, message: 'Place search is not configured.' });
    }

    const typedLocality = detectLocality(query);
    const cleanQuery = query.replace(/hally\b/gi, 'halli').replace(/haralur\b/gi, 'harlur');

    // 1. Fetch from search and autocomplete
    const [searchData, autoData] = await Promise.all([
      getProvider()('search', { text: cleanQuery, limit: 10 }).catch(() => ({ features: [] })),
      getProvider()('autocomplete', { text: cleanQuery, limit: 15 }).catch(() => ({ features: [] }))
    ]);

    // 2. Check if there is an exact locality hit with bbox
    const searchFeatures = searchData?.features || [];
    const exactLocalityHit = searchFeatures.find((f) => {
      const p = f.properties || {};
      return matchesLocality(f, typedLocality) &&
        (p.result_type === 'suburb' || p.result_type === 'locality' || p.result_type === 'quarter' || p.result_type === 'neighbourhood');
    });

    let bboxFeatures = [];
    if (exactLocalityHit && exactLocalityHit.bbox) {
      try {
        const bboxData = await getProvider()('autocomplete', {
          text: cleanQuery,
          filter: `rect:${exactLocalityHit.bbox.join(',')}`,
          limit: 10
        });
        bboxFeatures = bboxData?.features || [];
      } catch (_) {}
    }

    // 3. Pool and strictly filter for the typed locality
    const allCandidates = [...searchFeatures, ...bboxFeatures, ...(autoData?.features || [])];
    const matchedFeatures = allCandidates.filter((f) => matchesLocality(f, typedLocality));

    // Sort by relevance score (prioritize exact and partial name matches)
    matchedFeatures.sort((a, b) => scoreFeature(b, typedLocality, query) - scoreFeature(a, typedLocality, query));

    // 4. Deduplicate by formatted name and coordinates
    const seen = new Set();
    const uniqueResults = [];
    for (const f of matchedFeatures) {
      const formatted = formatFeature(f, typedLocality);
      const nameKey = (formatted.name || '').toLowerCase().trim();
      const lat = formatted.latitude != null ? Number(formatted.latitude).toFixed(4) : '';
      const lon = formatted.longitude != null ? Number(formatted.longitude).toFixed(4) : '';
      const coordKey = `${lat}_${lon}`;
      const comboKey = `${nameKey}_${coordKey}`;
      if (!seen.has(nameKey) && !seen.has(comboKey)) {
        seen.add(nameKey);
        seen.add(comboKey);
        uniqueResults.push(formatted);
      }
    }

    // 5. Limit to 5 results
    const results = uniqueResults.slice(0, 5);

    setCached(cacheKey, { results, typedLocality });

    if (results.length === 0) {
      return res.status(200).json({
        success: true,
        results: [],
        typedLocality,
        message: `No locations found in ${typedLocality}`
      });
    }

    return res.status(200).json({ success: true, results, typedLocality });
  } catch (error) {
    if (error.statusCode === 503 || error.name === 'ConfigError') {
      return res.status(503).json({ success: false, message: 'Place search is not configured.' });
    }
    const errType = error.name || error.code || 'Error';
    const errStatus = error.statusCode || 502;
    console.error(`searchPlaces error: type=${errType}, status=${errStatus}`);
    return res.status(502).json({ success: false, message: 'Places search unavailable. Please try again.' });
  }
};

// GET /recovery/places/reverse?lat=...&lon=...
exports.reverseGeocode = async (req, res) => {
  try {
    const agentId = (req.agent && req.agent._id) || (req.staff && req.staff._id);
    const agentKey = agentId ? agentId.toString() : req.ip;

    if (isRateLimited(agentKey)) {
      return res.status(429).json({ success: false, message: 'Too many requests. Please wait a moment.' });
    }

    const lat = parseFloat(req.query.lat);
    const lon = parseFloat(req.query.lon);

    if (isNaN(lat) || isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return res.status(400).json({ success: false, message: 'Invalid lat/lon.' });
    }

    const apiKey = (process.env.PLACES_API_KEY || '').trim();
    if (!apiKey) {
      return res.status(503).json({ success: false, message: 'Place search is not configured.' });
    }

    const data = await getProvider()('reverse', { lat, lon });
    const features = (data && data.features ? data.features : []).slice(0, 1);
    const results = features.map(formatFeature);

    return res.status(200).json({ success: true, results });
  } catch (error) {
    if (error.statusCode === 503 || error.name === 'ConfigError') {
      return res.status(503).json({ success: false, message: 'Place search is not configured.' });
    }
    const errType = error.name || error.code || 'Error';
    const errStatus = error.statusCode || 502;
    console.error(`reverseGeocode error: type=${errType}, status=${errStatus}`);
    return res.status(502).json({ success: false, message: 'Reverse geocoding unavailable. Please try again.' });
  }
};

exports.provider = provider;
exports.photonSearch = photonSearch;
exports.photonReverse = photonReverse;
exports.normalizeLocality = normalizeLocality;
exports.detectLocality = detectLocality;
exports.matchesLocality = matchesLocality;
exports.formatFeature = formatFeature;
exports.scoreFeature = scoreFeature;
exports._queryCache = queryCache;
exports._agentRequests = agentRequests;
