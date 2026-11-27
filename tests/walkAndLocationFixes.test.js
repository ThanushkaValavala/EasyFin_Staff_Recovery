const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

require('dotenv').config();
if (!process.env.PLACES_API_KEY) {
  process.env.PLACES_API_KEY = 'test_places_api_key';
}

// Pure geo functions matching mobile/src/utils/geo.js
function distanceMeters(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function isValidMovement(prev, next) {
  if (!next) return false;

  const nextAcc = typeof next.accuracy === 'number' ? next.accuracy : 10;
  if (nextAcc > 20) return false;

  if (!prev) return true;

  const dist = distanceMeters(prev, next);
  const prevTime = prev.timestamp ? new Date(prev.timestamp).getTime() : 0;
  const nextTime = next.timestamp ? new Date(next.timestamp).getTime() : 0;
  const timeDiffSeconds = prevTime && nextTime ? (nextTime - prevTime) / 1000 : 0;

  if (timeDiffSeconds > 0) {
    const calcSpeed = dist / timeDiffSeconds;
    if (calcSpeed > 45) return false;
  } else if (timeDiffSeconds <= 0 && prevTime && nextTime && dist > 0) {
    return false;
  }

  const speed = typeof next.speed === 'number' ? next.speed : 0;

  const minRequired = Math.max(2, 0.5 * nextAcc);
  const meetsDist = dist >= minRequired;
  const meetsSpeed = speed > 0.5;

  if (!meetsDist && !meetsSpeed) {
    return false;
  }

  return true;
}

function cleanDivisionLabel(addr) {
  if (!addr || typeof addr !== 'string') return addr;
  return addr
    .split(',')
    .map((part) => part.trim())
    .filter((part) => !part.toLowerCase().includes('division'))
    .join(', ');
}

const placesController = require('../src/controllers/placesController');

describe('Fix 1: WALK Distance Tracking & Movement Validation', () => {
  it('Reject point with accuracy > 20m', () => {
    const pt1 = { latitude: 12.9138, longitude: 77.6775, accuracy: 25, timestamp: new Date().toISOString() };
    assert.strictEqual(isValidMovement(null, pt1), false);
  });

  it('Accept first fix with accuracy <= 20m', () => {
    const pt1 = { latitude: 12.9138, longitude: 77.6775, accuracy: 12, timestamp: new Date().toISOString() };
    assert.strictEqual(isValidMovement(null, pt1), true);
  });

  it('Filters stationary jitter when coordinates fluctuate within noise radius and low speed', () => {
    const anchor = { latitude: 12.91380, longitude: 77.67750, accuracy: 10, speed: 0, timestamp: '2026-11-27T10:00:00Z' };
    const jitterPt = { latitude: 12.91381, longitude: 77.67751, accuracy: 10, speed: 0.1, timestamp: '2026-11-27T10:00:02Z' };
    const dist = distanceMeters(anchor, jitterPt);
    assert.ok(dist < 5, `Jitter distance ${dist} should be < 5m`);
    assert.strictEqual(isValidMovement(anchor, jitterPt), false, 'Stationary jitter should not be counted as movement');
  });

  it('Accumulates distance when staff walks beyond noise threshold', () => {
    const anchor = { latitude: 12.91380, longitude: 77.67750, accuracy: 8, speed: 0.2, timestamp: '2026-11-27T10:00:00Z' };
    const walkedPt1 = { latitude: 12.91386, longitude: 77.67754, accuracy: 8, speed: 0.8, timestamp: '2026-11-27T10:00:06Z' };
    const dist1 = distanceMeters(anchor, walkedPt1);
    assert.ok(dist1 >= 4, `Walk distance ${dist1} should be >= 4m`);
    assert.strictEqual(isValidMovement(anchor, walkedPt1), true, 'Walking movement should be valid');

    const walkedPt2 = { latitude: 12.91394, longitude: 77.67758, accuracy: 7, speed: 1.1, timestamp: '2026-11-27T10:00:12Z' };
    const dist2 = distanceMeters(walkedPt1, walkedPt2);
    assert.ok(dist2 >= 4);
    assert.strictEqual(isValidMovement(walkedPt1, walkedPt2), true);

    const totalWalked = dist1 + dist2;
    assert.ok(totalWalked > 15, `Total walked ${totalWalked} should be > 15m`);
  });

  it('Verifies ActiveRecoveryScreen contains WALK-specific isValidMovement distance calculation', () => {
    const content = fs.readFileSync(path.join(__dirname, '../mobile/src/screens/ActiveRecoveryScreen.js'), 'utf8');
    assert.ok(content.includes("effectiveMode === 'WALK'"), 'Must contain effectiveMode === WALK check');
    assert.ok(content.includes('isValidMovement(anchor, p)'), 'Must use isValidMovement for WALK tracking');
    assert.ok(content.includes('metersRef.current += dist'), 'Must accumulate distance');
    assert.ok(content.includes("profile.method === 'speed'"), 'Must preserve speed method for Bike/Car');
  });
});

describe('Fix 2A: Address Formatting & Division Cleaning', () => {
  it('cleanDivisionLabel removes administrative "Bangalore Division" while keeping locality and city', () => {
    const rawAddr = '10th Main Road, Indiranagar, Bangalore Division, Bengaluru, Karnataka, 560038';
    const cleaned = cleanDivisionLabel(rawAddr);
    assert.strictEqual(cleaned, '10th Main Road, Indiranagar, Bengaluru, Karnataka, 560038');
    assert.ok(!cleaned.includes('Bangalore Division'));
    assert.ok(!cleaned.toLowerCase().includes('division'));
  });

  it('cleanDivisionLabel handles null/empty/clean addresses gracefully', () => {
    assert.strictEqual(cleanDivisionLabel(null), null);
    assert.strictEqual(cleanDivisionLabel(''), '');
    const cleanAddr = 'Kaikondrahalli, Bengaluru, Karnataka, 560035';
    assert.strictEqual(cleanDivisionLabel(cleanAddr), cleanAddr);
  });

  it('CompleteScreen and offlineStore format geocoded addresses without Division labels', () => {
    const completeContent = fs.readFileSync(path.join(__dirname, '../mobile/src/screens/CompleteScreen.js'), 'utf8');
    assert.ok(completeContent.includes('formatGeocodedAddress'), 'CompleteScreen should use formatGeocodedAddress');
    assert.ok(completeContent.includes("s.toLowerCase().includes('division')"), 'CompleteScreen should filter division');

    const offlineContent = fs.readFileSync(path.join(__dirname, '../mobile/src/utils/offlineStore.js'), 'utf8');
    assert.ok(offlineContent.includes('formatGeocodedAddress'), 'offlineStore should use formatGeocodedAddress');
  });
});

describe('Fix 2B: Location Search Relevance & Kaikondrahalli Ranking', () => {
  it('Prioritizes exact name matches and locality matches above unrelated or general POIs', () => {
    const query = 'Kaikondrahalli';
    const exactLocality = {
      properties: {
        name: 'Kaikondrahalli',
        quarter: 'Kaikondrahalli',
        city: 'Bengaluru',
        result_type: 'locality',
      },
    };
    const namedPlace = {
      properties: {
        name: 'Kaikondrahalli Lake',
        quarter: 'Kaikondrahalli',
        city: 'Bengaluru',
        result_type: 'poi',
      },
    };
    const distantPOI = {
      properties: {
        name: 'Medical Store',
        quarter: 'Kaikondrahalli',
        city: 'Bengaluru',
        result_type: 'shop',
      },
    };

    const scoreExact = placesController.scoreFeature(exactLocality, query, query);
    const scoreNamed = placesController.scoreFeature(namedPlace, query, query);
    const scoreDistant = placesController.scoreFeature(distantPOI, query, query);

    assert.ok(scoreExact > scoreNamed, `Exact match score (${scoreExact}) should exceed named place score (${scoreNamed})`);
    assert.ok(scoreNamed > scoreDistant, `Named place score (${scoreNamed}) should exceed distant POI score (${scoreDistant})`);
  });

  it('searchPlaces ranks exact and prefix matches first and deduplicates results', async () => {
    const originalProvider = placesController.provider;
    placesController._queryCache.clear();
    placesController.provider = async () => ({
      features: [
        {
          properties: {
            name: 'Local Pharmacy',
            quarter: 'Kaikondrahalli',
            city: 'Bengaluru',
            postcode: '560035',
            lat: 12.9135,
            lon: 77.6770,
          },
        },
        {
          properties: {
            name: 'Kaikondrahalli Lake',
            quarter: 'Kaikondrahalli',
            city: 'Bengaluru',
            postcode: '560035',
            lat: 12.9138,
            lon: 77.6775,
          },
        },
        {
          properties: {
            name: 'Kaikondrahalli',
            quarter: 'Kaikondrahalli',
            city: 'Bengaluru',
            postcode: '560035',
            result_type: 'locality',
            lat: 12.9140,
            lon: 77.6772,
          },
        },
        // Duplicate entry
        {
          properties: {
            name: 'Kaikondrahalli Lake',
            quarter: 'Kaikondrahalli',
            city: 'Bengaluru',
            postcode: '560035',
            lat: 12.9138,
            lon: 77.6775,
          },
        },
      ],
    });

    try {
      const res = {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(data) { this.body = data; return this; },
      };

      await placesController.searchPlaces({ query: { q: 'Kaikondrahalli' }, ip: '127.0.0.1' }, res);
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);

      // Top result must be exact or prefix match
      assert.strictEqual(res.body.results[0].name.startsWith('Kaikondrahalli'), true);
      // Deduplication: 3 unique items instead of 4
      assert.strictEqual(res.body.results.length, 3);
      // Coordinates retained correctly
      assert.strictEqual(typeof res.body.results[0].latitude, 'number');
      assert.strictEqual(typeof res.body.results[0].longitude, 'number');
    } finally {
      placesController.provider = originalProvider;
    }
  });
});

describe('Fix 3: Removal of Separate Completed Recovery History Section', () => {
  it('ProfileScreen file does not contain "Completed Recovery History" section', () => {
    const content = fs.readFileSync(path.join(__dirname, '../mobile/src/screens/ProfileScreen.js'), 'utf8');

    assert.strictEqual(content.includes('Completed Recovery History'), false, 'Should not contain the separate Completed Recovery History heading');
    assert.strictEqual(content.includes('Recoveries Per Day'), true, 'Should retain Recoveries Per Day section');
    assert.strictEqual(content.includes('filteredSessions'), true, 'Should retain filter functionality');
    assert.strictEqual(content.includes('Filter Recoveries'), true, 'Should retain Filter Recoveries card');
  });
});
