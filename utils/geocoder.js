const axios = require('axios');

/**
 * Reverse geocodes a latitude/longitude pair using OpenStreetMap Nominatim.
 * Fails gracefully by returning null so GPS capture and upload flows never block.
 */
async function reverseGeocode(latitude, longitude) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) {
    return null;
  }

  try {
    const response = await axios.get('https://nominatim.openstreetmap.org/reverse', {
      params: {
        format: 'jsonv2',
        lat,
        lon: lng,
        zoom: 16,
      },
      headers: {
        'User-Agent': 'Orbit-Field-Tracker/1.0',
        'Accept-Language': 'en',
      },
      timeout: 4500,
    });

    if (response.data && response.data.display_name) {
      return response.data.display_name;
    }
    return null;
  } catch (err) {
    console.warn('[Geocoder] Nominatim reverse geocode fallback:', err.message);
    return null;
  }
}

module.exports = { reverseGeocode };
