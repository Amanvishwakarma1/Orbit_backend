const DEFAULT_MAX_FIX_AGE_MS = Number(process.env.FOOTPRINT_MAX_FIX_AGE_MS) || 120000;
const DEFAULT_MAX_ACCURACY_M = Number(process.env.FOOTPRINT_MAX_ACCURACY_M) || 150;

const isFiniteNumber = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

/**
 * Age of the fix at the moment the device captured the record — never relative to server time,
 * so a fix that was fresh at capture stays valid when an offline queue uploads it hours later.
 * Returns null when the client did not report enough to tell (older app versions).
 */
function captureFixAgeMs(item) {
  if (isFiniteNumber(item.fixAgeMs)) return Number(item.fixAgeMs);
  if (isFiniteNumber(item.fixTimestamp) && isFiniteNumber(item.timestamp)) {
    const age = Number(item.timestamp) - Number(item.fixTimestamp);
    // A fix "after" its own capture means the two clocks disagree; the age is unknowable.
    return age >= 0 ? age : null;
  }
  return null;
}

/**
 * Decides whether a footprint's coordinates may be stored as a trustworthy position.
 * Rejected footprints are still stored (for audit) but without coordinates.
 */
function evaluateFootprint(item, options = {}) {
  const maxFixAgeMs = options.maxFixAgeMs ?? DEFAULT_MAX_FIX_AGE_MS;
  const maxAccuracyM = options.maxAccuracyM ?? DEFAULT_MAX_ACCURACY_M;

  if (item.trackingMethod === 'GPS_OFF') {
    return { status: 'GPS_OFF', keepCoordinates: false, fixAgeMs: null };
  }

  const fixAgeMs = captureFixAgeMs(item);

  if (!isFiniteNumber(item.latitude) || !isFiniteNumber(item.longitude)) {
    return { status: item.validationStatus || 'NO_FIX', keepCoordinates: false, fixAgeMs };
  }

  if (item.validationStatus && item.validationStatus !== 'ACCEPTED') {
    return { status: item.validationStatus, keepCoordinates: false, fixAgeMs };
  }

  const lat = Number(item.latitude);
  const lng = Number(item.longitude);
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) {
    return { status: 'REJECTED_INVALID_COORDINATES', keepCoordinates: false, fixAgeMs };
  }

  if (fixAgeMs !== null && fixAgeMs > maxFixAgeMs) {
    return { status: 'REJECTED_STALE', keepCoordinates: false, fixAgeMs };
  }

  if (!isFiniteNumber(item.accuracy) || Number(item.accuracy) <= 0) {
    return { status: 'REJECTED_NO_ACCURACY', keepCoordinates: false, fixAgeMs };
  }
  if (Number(item.accuracy) > maxAccuracyM) {
    return { status: 'REJECTED_LOW_ACCURACY', keepCoordinates: false, fixAgeMs };
  }

  return { status: item.isMockLocation ? 'MOCK_FLAGGED' : 'ACCEPTED', keepCoordinates: true, fixAgeMs };
}

module.exports = { evaluateFootprint, captureFixAgeMs, DEFAULT_MAX_FIX_AGE_MS, DEFAULT_MAX_ACCURACY_M };
