require('dotenv').config();
if (!process.env.PLACES_API_KEY) {
  process.env.PLACES_API_KEY = 'test_places_api_key';
}
const { describe, test, beforeEach } = require('node:test');
const assert = require('node:assert');
const placesController = require('../src/controllers/placesController');

describe('Places Locality Search & Strict Locality Filtering', () => {
  beforeEach(() => {
    placesController._queryCache.clear();
    placesController._agentRequests.clear();
  });

  describe('1. Locality Normalization & Spelling Variants', () => {
    test('Normalizes case, whitespace, and "halli/hally" variants', () => {
      assert.strictEqual(placesController.normalizeLocality('Kaikondrahalli'), 'kaikondrahalli');
      assert.strictEqual(placesController.normalizeLocality('kaikondrahally'), 'kaikondrahalli');
      assert.strictEqual(placesController.normalizeLocality('Kasavanahally'), 'kasavanahalli');
      assert.strictEqual(placesController.normalizeLocality('Doddakannahalli'), 'doddakannahalli');
    });

    test('Normalizes "pura/puram" and "haralur/harlur" variants', () => {
      assert.strictEqual(placesController.normalizeLocality('Sarjapura'), 'sarjapur');
      assert.strictEqual(placesController.normalizeLocality('Sarjapur'), 'sarjapur');
      assert.strictEqual(placesController.normalizeLocality('Haralur'), 'harlur');
      assert.strictEqual(placesController.normalizeLocality('Harlur'), 'harlur');
    });

    test('Detects locality from single-word or phrase queries', () => {
      assert.strictEqual(placesController.detectLocality('Kaikondrahalli'), 'Kaikondrahalli');
      assert.strictEqual(placesController.detectLocality('ATM in Kaikondrahalli'), 'Kaikondrahalli');
      assert.strictEqual(placesController.detectLocality('Kaikondrahalli lake'), 'Kaikondrahalli');
      assert.strictEqual(placesController.detectLocality('Sarjapur'), 'Sarjapur');
    });
  });

  describe('2. Structured Locality Matching & Exclusion of Nearby Localities', () => {
    test('Matches result when structured field (quarter/suburb/name) matches typed locality', () => {
      const kaikondrahalliPlace = {
        properties: {
          name: 'Stanford Speciality Hospital',
          quarter: 'Kaikondrahalli',
          suburb: 'Kasavanahalli',
          city: 'Bengaluru',
          postcode: '560035',
        },
      };
      assert.strictEqual(placesController.matchesLocality(kaikondrahalliPlace, 'Kaikondrahalli'), true);
      assert.strictEqual(placesController.matchesLocality(kaikondrahalliPlace, 'kaikondrahally'), true);
    });

    test('Strictly excludes nearby localities (Sarjapur, Harlur, Panathur) when Kaikondrahalli is typed', () => {
      const sarjapurPlace = {
        properties: {
          name: 'Sarjapura Road Clinic',
          suburb: 'Sarjapura',
          district: 'Sarjapur',
          city: 'Bengaluru',
        },
      };
      const harlurPlace = {
        properties: {
          name: 'Harlur Pharmacy',
          suburb: 'Harlur',
          city: 'Bengaluru',
        },
      };
      const panathurPlace = {
        properties: {
          name: 'Axis Bank',
          suburb: 'Panathur',
          city: 'Bengaluru',
        },
      };

      assert.strictEqual(placesController.matchesLocality(sarjapurPlace, 'Kaikondrahalli'), false);
      assert.strictEqual(placesController.matchesLocality(harlurPlace, 'Kaikondrahalli'), false);
      assert.strictEqual(placesController.matchesLocality(panathurPlace, 'Kaikondrahalli'), false);
    });
  });

  describe('3. Formatted Result Structure & Readable Line', () => {
    test('Formats result with readable line: name, locality, city, PIN and returns { name, latitude, longitude, address }', () => {
      const feature = {
        properties: {
          name: 'Addresshealth Child Health Clinic',
          quarter: 'Kaikondrahalli',
          city: 'Bengaluru',
          postcode: '560034',
          lat: 12.9138,
          lon: 77.6775,
        },
      };

      const formatted = placesController.formatFeature(feature, 'Kaikondrahalli');
      assert.strictEqual(
        formatted.name,
        'Addresshealth Child Health Clinic, Kaikondrahalli, Bengaluru, 560034'
      );
      assert.strictEqual(
        formatted.address,
        'Addresshealth Child Health Clinic, Kaikondrahalli, Bengaluru, 560034'
      );
      assert.strictEqual(formatted.latitude, 12.9138);
      assert.strictEqual(formatted.longitude, 77.6775);
      assert.strictEqual(formatted.locality, 'Kaikondrahalli');
      assert.strictEqual(formatted.postcode, '560034');
    });

    test('Deduplicates locality if name equals locality', () => {
      const feature = {
        properties: {
          name: 'Kaikondrahalli',
          quarter: 'Kaikondrahalli',
          city: 'Bengaluru',
          postcode: '560035',
          lat: 12.9138,
          lon: 77.6775,
        },
      };

      const formatted = placesController.formatFeature(feature, 'Kaikondrahalli');
      assert.strictEqual(formatted.name, 'Kaikondrahalli, Bengaluru, 560035');
    });
  });

  describe('4. searchPlaces Controller & Mock Provider Behavior', () => {
    function mockRes() {
      const res = {
        statusCode: 200,
        body: null,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(data) {
          this.body = data;
          return this;
        },
      };
      return res;
    }

    test('"Kaikondrahalli" returns only that locality, excluding Sarjapur and Harlur', async () => {
      const originalProvider = placesController.provider;
      placesController.provider = async (action, params) => {
        return {
          features: [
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
                name: 'Panathur Bank',
                suburb: 'Panathur',
                city: 'Bengaluru',
                postcode: '560035',
                lat: 12.923,
                lon: 77.695,
              },
            },
            {
              properties: {
                name: 'Sarjapur MedPlus',
                suburb: 'Sarjapura',
                city: 'Bengaluru',
                postcode: '560035',
                lat: 12.913,
                lon: 77.679,
              },
            },
            {
              properties: {
                name: 'Harlur Medical',
                suburb: 'Harlur',
                city: 'Bengaluru',
                postcode: '560102',
                lat: 12.91,
                lon: 77.66,
              },
            },
          ],
        };
      };

      try {
        const req = {
          query: { q: 'Kaikondrahalli' },
          ip: '127.0.0.1',
        };
        const res = mockRes();
        await placesController.searchPlaces(req, res);

        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.body.success, true);
        assert.strictEqual(res.body.results.length, 1);
        assert.ok(res.body.results[0].name.includes('Kaikondrahalli Lake'));
        // Confirm Sarjapur, Harlur and Panathur results were excluded
        assert.strictEqual(res.body.results.some((r) => r.name.includes('Panathur')), false);
        assert.strictEqual(res.body.results.some((r) => r.name.includes('Sarjapur')), false);
        assert.strictEqual(res.body.results.some((r) => r.name.includes('Harlur')), false);
      } finally {
        placesController.provider = originalProvider;
      }
    });

    test('Misspelling "kaikondrahally" still resolves to Kaikondrahalli results', async () => {
      const originalProvider = placesController.provider;
      placesController.provider = async (action, params) => {
        return {
          features: [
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
        };
      };

      try {
        const req = {
          query: { q: 'kaikondrahally' },
          ip: '127.0.0.1',
        };
        const res = mockRes();
        await placesController.searchPlaces(req, res);

        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.body.success, true);
        assert.strictEqual(res.body.results.length, 1);
        assert.ok(res.body.results[0].name.includes('Kaikondrahalli Lake'));
      } finally {
        placesController.provider = originalProvider;
      }
    });

    test('Nonsense query shows empty list and "No locations found in <typed locality>"', async () => {
      const originalProvider = placesController.provider;
      placesController.provider = async () => ({ features: [] });

      try {
        const req = {
          query: { q: 'asdfghjklnonsense' },
          ip: '127.0.0.1',
        };
        const res = mockRes();
        await placesController.searchPlaces(req, res);

        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.body.success, true);
        assert.strictEqual(res.body.results.length, 0);
        assert.strictEqual(res.body.typedLocality, 'asdfghjklnonsense');
        assert.strictEqual(res.body.message, 'No locations found in asdfghjklnonsense');
      } finally {
        placesController.provider = originalProvider;
      }
    });

    test('Server rate limit returns 429 when exceeded', async () => {
      const originalProvider = placesController.provider;
      placesController.provider = async () => ({ features: [] });

      try {
        const req = { query: { q: 'Kaikondrahalli' }, ip: '192.168.1.100' };
        // 3 requests allowed per window (1000ms)
        const res1 = mockRes();
        const res2 = mockRes();
        const res3 = mockRes();
        const res4 = mockRes();

        await Promise.all([
          placesController.searchPlaces(req, res1),
          placesController.searchPlaces(req, res2),
          placesController.searchPlaces(req, res3),
          placesController.searchPlaces(req, res4),
        ]);

        assert.strictEqual(res4.statusCode, 429);
        assert.strictEqual(res4.body.success, false);
        assert.ok(res4.body.message.includes('Too many requests'));
      } finally {
        placesController.provider = originalProvider;
      }
    });
  });
});
