const DEFAULT_INTERVAL_MS = 30_000;
// A ping counts as missed once the silence is longer than this many intervals. 2 leaves room for
// normal jitter (a slow GPS fix, a delayed alarm) without hiding a genuinely skipped ping for long.
const DEFAULT_GAP_FACTOR = 2;

/** "30 Seconds" / "5 Minutes" / 30 (seconds) -> milliseconds, matching the Android tracker's parsing. */
function parseIntervalMs(value) {
  if (typeof value === 'number') {
    return (Number.isFinite(value) && value > 0) ? value * 1000 : DEFAULT_INTERVAL_MS;
  }
  const text = String(value || '').toLowerCase().trim();
  if (text.startsWith('-')) return DEFAULT_INTERVAL_MS;
  const digits = text.replace(/[^0-9]/g, '');
  if (!digits) return DEFAULT_INTERVAL_MS;
  const multiplier = (text.includes('hour') || text.includes('hr')) ? 3600 : (text.includes('min') ? 60 : 1);
  const seconds = Number(digits) * multiplier;
  return seconds > 0 ? seconds * 1000 : DEFAULT_INTERVAL_MS;
}

const hasCoordinates = (f) => f.latitude !== null && f.latitude !== undefined && f.longitude !== null && f.longitude !== undefined;

/**
 * Measures how completely a tracking window was recorded: how many pings were expected at the
 * configured interval, how many arrived (with or without a position), and every stretch where
 * pings are missing. `from`/`to` (ms) bound the window, e.g. a shift's clock-in and clock-out;
 * they default to the first and last footprint.
 */
function computeCoverage(footprints, { intervalMs = DEFAULT_INTERVAL_MS, from, to, gapFactor = DEFAULT_GAP_FACTOR } = {}) {
  const inWindow = footprints
    .map((f) => ({ ...f, timestamp: Number(f.timestamp) }))
    .filter((f) => Number.isFinite(f.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp);

  const start = Number.isFinite(from) ? from : inWindow[0]?.timestamp;
  const end = Number.isFinite(to) ? to : inWindow[inWindow.length - 1]?.timestamp;
  const pings = inWindow.filter((f) => f.timestamp >= start && f.timestamp <= end);

  const noLocationReasons = {};
  for (const f of pings) {
    if (hasCoordinates(f)) continue;
    const reason = f.validationStatus || f.trackingMethod || 'UNKNOWN';
    noLocationReasons[reason] = (noLocationReasons[reason] || 0) + 1;
  }

  const summary = {
    from: start ?? null,
    to: end ?? null,
    intervalMs,
    expectedPings: 0,
    receivedPings: pings.length,
    pingsWithLocation: pings.filter(hasCoordinates).length,
    coveragePercent: 0,
    missingDurationMs: 0,
    gaps: [],
    noLocationReasons,
  };
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return summary;

  const thresholdMs = intervalMs * gapFactor;
  const addGapIfMissing = (gapFrom, gapTo) => {
    const durationMs = gapTo - gapFrom;
    if (durationMs > thresholdMs) {
      summary.gaps.push({ from: gapFrom, to: gapTo, durationMs, missedPings: Math.round(durationMs / intervalMs) - 1 });
      summary.missingDurationMs += durationMs;
    }
  };

  let previous = start;
  for (const f of pings) {
    addGapIfMissing(previous, f.timestamp);
    previous = f.timestamp;
  }
  addGapIfMissing(previous, end);

  summary.expectedPings = Math.floor((end - start) / intervalMs) + 1;
  summary.coveragePercent = Math.min(100, Math.round((pings.length / summary.expectedPings) * 100));
  return summary;
}

module.exports = { computeCoverage, parseIntervalMs, DEFAULT_GAP_FACTOR };
