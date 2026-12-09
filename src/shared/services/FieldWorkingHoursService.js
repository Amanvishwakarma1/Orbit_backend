const { getDistance } = require('../../core/utils/siteCache');
const ShiftEngine = require('./ShiftEngine');

const HIGH_ACCURACY_THRESHOLD_METERS = 25; // Pings with accuracy <= 25m are considered High Accuracy
const LOW_ACCURACY_BUFFER_METERS = 200;    // Low accuracy pings get geofence radius + 200m buffer
const HOME_BUFFER_METERS = 50;             // Indoor GPS drift buffer for home geofence (50m handles standard residential drift)
const HOME_LOW_ACCURACY_CAP_METERS = 120;  // Extra indoor home buffer capped at 120m when GPS accuracy > 25m
const SPEED_KMPH = 30.0;                   // 30 km/h actual travel speed rule
const MIN_WORK_HOURS_BEFORE_RETURN = 2.0;  // Must be at least 2 hours after clock-in to trigger auto clock-out
const CONSECUTIVE_PINGS_FOR_CLOCKOUT = 5;  // 5 consecutive home pings trigger auto clock-out

class FieldWorkingHoursService {
  /**
   * Evaluates whether a GPS ping falls inside a specific site geofence
   * High accuracy (<=25m): distance <= radius
   * Low accuracy (>25m): distance <= radius + 200m
   */
  static isPingInsideSite(ping, site) {
    if (!ping || !site || ping.latitude == null || ping.longitude == null) return false;
    const pLat = parseFloat(ping.latitude);
    const pLon = parseFloat(ping.longitude);
    const sLat = parseFloat(site.latitude);
    const sLon = parseFloat(site.longitude);
    if (isNaN(pLat) || isNaN(pLon) || isNaN(sLat) || isNaN(sLon)) return false;

    const dist = getDistance(pLat, pLon, sLat, sLon);
    const baseRadius = parseFloat(site.radius) || 100;
    const accuracy = ping.accuracy != null ? parseFloat(ping.accuracy) : 10;
    
    // High GPS accuracy check vs Low GPS accuracy (+200m) check
    const isHighAccuracy = accuracy <= HIGH_ACCURACY_THRESHOLD_METERS;
    const effectiveRadius = isHighAccuracy ? baseRadius : (baseRadius + LOW_ACCURACY_BUFFER_METERS);

    return {
      isInside: dist <= effectiveRadius,
      distance: dist,
      effectiveRadius,
      isHighAccuracy
    };
  }

  /**
   * Checks if coordinate is inside home geofence (with 50m drift buffer + accuracy compensation)
   */
  static isPingInsideHome(ping, homeGf) {
    if (!ping || !homeGf || ping.latitude == null || ping.longitude == null) return false;
    const pLat = parseFloat(ping.latitude);
    const pLon = parseFloat(ping.longitude);
    const hLat = parseFloat(homeGf.latitude);
    const hLon = parseFloat(homeGf.longitude);
    if (isNaN(pLat) || isNaN(pLon) || isNaN(hLat) || isNaN(hLon)) return false;

    const dist = getDistance(pLat, pLon, hLat, hLon);
    const radius = parseFloat(homeGf.radius) || 30;
    const acc = ping.accuracy != null && !isNaN(parseFloat(ping.accuracy)) ? parseFloat(ping.accuracy) : 10;
    const accBuffer = acc > HIGH_ACCURACY_THRESHOLD_METERS ? Math.min(acc, HOME_LOW_ACCURACY_CAP_METERS) : 0;
    const threshold = radius + HOME_BUFFER_METERS + accBuffer;

    return {
      isInside: dist <= threshold,
      distance: dist,
      threshold
    };
  }

  /**
   * Returns closest matching site geofence for a ping, or null
   */
  static pickBestMatchingSite(ping, siteGeofences) {
    if (!siteGeofences || siteGeofences.length === 0) return null;
    let best = null;
    for (const site of siteGeofences) {
      const evalRes = this.isPingInsideSite(ping, site);
      if (evalRes && evalRes.isInside && (!best || evalRes.distance < best.evalRes.distance)) {
        best = { site, evalRes };
      }
    }
    return best;
  }

  /**
   * Formats hours float as 'HH:MM:SS'
   */
  static formatHoursToHHMMSS(hoursFloat) {
    if (!hoursFloat || isNaN(hoursFloat) || hoursFloat <= 0) return '00:00:00';
    const totalSeconds = Math.round(hoursFloat * 3600);
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  /**
   * Calculates actual road distance (in km) accumulated along telemetry path between two ping indices
   */
  static calculateActualTelemetryDistanceKm(footprints, startIndex, endIndex) {
    if (!footprints || startIndex < 0 || endIndex <= startIndex) return 0;
    let totalMeters = 0;
    for (let i = startIndex; i < endIndex && i < footprints.length - 1; i++) {
      const p1 = footprints[i];
      const p2 = footprints[i + 1];
      if (p1.latitude != null && p1.longitude != null && p2.latitude != null && p2.longitude != null) {
        totalMeters += getDistance(p1.latitude, p1.longitude, p2.latitude, p2.longitude);
      }
    }
    return totalMeters / 1000.0;
  }

  /**
   * Format milliseconds or hours into standard readable duration 'Xh Ym Zs'
   */
  static formatDuration(hoursFloat) {
    if (!hoursFloat || isNaN(hoursFloat) || hoursFloat <= 0) return '0s';
    const totalSeconds = Math.round(hoursFloat * 3600);
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
    if (mins > 0) return `${mins}m ${secs}s`;
    return `${secs}s`;
  }

  /**
   * Formats a millisecond timestamp to IST localized time (hh:mm:ss a)
   */
  static formatTimestamp(ts) {
    if (!ts) return null;
    return new Date(Number(ts)).toLocaleTimeString('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    });
  }

  /**
   * Core Master Calculation for Field Employee Total Working Hours:
   * 1. Departure Time (initial contiguous ping inside home within punch window before first site)
   * 2. Travel Time 1: Actual distance (Home/Departure -> First Visited Site) / 30 km/h
   * 3. Time spent under site geofences (excluding home geofence, High acc <= radius, Low acc <= radius + 200m)
   * 4. Travel Time 2: Actual distance (Last Visited Site -> Home) / 30 km/h (once left last site or clocked out)
   * 5. Lunch Time (35m) when >= 1 site visit occurred
   *
   * Total Working Hours = Travel 1 + Geofence Time + Inter-Site Travel + Travel 2 + Lunch
   */
  static buildEmptyBreakdown(departureTimestamp = null) {
    return {
      departureTime: departureTimestamp
        ? new Date(Number(departureTimestamp)).toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata' })
        : null,
      travel1: {
        distanceKm: '0.00',
        hours: 0,
        formatted: '0s',
        firstSite: null,
        startPingTime: null,
        arrivalPingTime: null,
        realHours: 0,
        realFormatted: '0s',
        diffHours: 0,
        diffFormatted: '+0s'
      },
      geofenceWork: {
        totalHours: 0,
        formatted: '0s',
        visitsCount: 0,
        visits: []
      },
      interSiteTravel: {
        totalHours: 0,
        distanceKm: '0.00',
        formatted: '0s',
        transitsCount: 0,
        transits: [],
        totalRealHours: 0,
        realFormatted: '0s',
        diffHours: 0,
        diffFormatted: '+0s'
      },
      travel2: {
        distanceKm: '0.00',
        hours: 0,
        formatted: '0s',
        lastSite: null,
        startPingTime: null,
        arrivalPingTime: null,
        realHours: 0,
        realFormatted: '0s',
        diffHours: 0,
        diffFormatted: '+0s'
      },
      lunch: {
        minutes: 0,
        hours: 0,
        formatted: '0s'
      },
      travelComparison: {
        rows: [],
        totals: {
          totalDistanceKm: '0.00',
          totalCalculatedHours: 0,
          totalCalculatedFormatted: '0s',
          totalRealHours: 0,
          totalRealFormatted: '0s',
          totalDiffHours: 0,
          totalDiffFormatted: '+0s',
          totalWithLunchCalculatedFormatted: '0s',
          totalWithLunchRealFormatted: '0s'
        }
      }
    };
  }

  static computeWorkingHours({ footprints, homeGeofence, siteGeofences, date = null, checkInTime = null, checkOutTime = null, isHomeClockIn = false, appCheckInTime = null }) {
    if (!footprints || footprints.length === 0) {
      return {
        totalWorkingHours: 0,
        formattedHours: '0s',
        hhmmss: '00:00:00',
        hasSiteOrHomeBreakdown: false,
        breakdown: this.buildEmptyBreakdown()
      };
    }

    // Sort footprints chronologically
    const allSorted = [...footprints].sort((a, b) => Number(a.timestamp) - Number(b.timestamp));

    // Restrict pings to actual attendance punch window so overnight sleeping pings before check-in
    // never corrupt departure detection or trigger false site hits.
    const effStartTime = (isHomeClockIn && appCheckInTime) ? appCheckInTime : checkInTime;
    const inMs = (date && effStartTime) ? ShiftEngine.parseISTDateTimeMs(date, effStartTime) : null;
    let outMs = (date && checkOutTime) ? ShiftEngine.parseISTDateTimeMs(date, checkOutTime) : null;
    if (inMs != null && outMs != null && outMs < inMs) {
      const inMins = ShiftEngine.parseTimeToMinutes(effStartTime);
      const outMins = ShiftEngine.parseTimeToMinutes(checkOutTime);
      if (inMins != null && outMins != null && inMins >= 19 * 60 && outMins <= 12 * 60) {
        outMs += 86400 * 1000;
      } else {
        outMs = null; // Inverted daytime punch: do not drop valid daytime pings
      }
    }

    const sortedPings = allSorted.filter((p) => {
      const ts = Number(p.timestamp);
      if (inMs != null && ts < (inMs - 2 * 60 * 1000)) return false;
      if (outMs != null && ts > (outMs + 2 * 60 * 1000)) return false;
      return true;
    });

    if (sortedPings.length === 0) {
      return {
        totalWorkingHours: 0,
        formattedHours: '0s',
        hhmmss: '00:00:00',
        hasSiteOrHomeBreakdown: false,
        breakdown: this.buildEmptyBreakdown()
      };
    }

    // Find earliest non-home site ping so morning home departure never skips over earlier site visits
    let rawFirstSiteIdx = -1;
    if (siteGeofences && siteGeofences.length > 0) {
      for (let i = 0; i < sortedPings.length; i++) {
        if (homeGeofence && this.isPingInsideHome(sortedPings[i], homeGeofence)?.isInside) continue;
        if (this.pickBestMatchingSite(sortedPings[i], siteGeofences)) {
          rawFirstSiteIdx = i;
          break;
        }
      }
    }

    // 1. Identify Morning Departure from Home (only before any site visit and only contiguous from initial home cluster)
    let departureIndex = -1;
    if (homeGeofence) {
      const limit = rawFirstSiteIdx !== -1 ? rawFirstSiteIdx : sortedPings.length;
      for (let i = 0; i < limit; i++) {
        const homeCheck = this.isPingInsideHome(sortedPings[i], homeGeofence);
        if (homeCheck && homeCheck.isInside) {
          if (departureIndex !== -1 || i === 0 || rawFirstSiteIdx !== -1) {
            departureIndex = i;
          } else {
            break;
          }
        } else if (departureIndex !== -1) {
          // Exited home!
          break;
        } else if (rawFirstSiteIdx === -1 && i === 0) {
          // Did not start at home and visited no site -> do not jump to a later return-home ping
          break;
        }
      }
    }
    const departurePing = departureIndex !== -1 ? sortedPings[departureIndex] : sortedPings[0];
    const startIndex = departureIndex !== -1 ? departureIndex : 0;

    // 2. Identify Visited Sites and Time Spent Under Geofence (home geofence takes priority)
    let firstSiteIndex = -1;
    let firstSite = null;
    let lastSiteExitIndex = -1;
    let lastSite = null;

    let totalGeofenceMs = 0;
    const siteVisits = [];
    let currentVisit = null;

    for (let i = startIndex; i < sortedPings.length; i++) {
      const ping = sortedPings[i];
      if (homeGeofence && this.isPingInsideHome(ping, homeGeofence)?.isInside) {
        if (currentVisit) {
          siteVisits.push(currentVisit);
          currentVisit = null;
        }
        continue;
      }

      const insideSite = this.pickBestMatchingSite(ping, siteGeofences);

      if (insideSite) {
        if (firstSiteIndex === -1) {
          firstSiteIndex = i;
          firstSite = insideSite.site;
        }
        lastSiteExitIndex = i;
        lastSite = insideSite.site;

        if (!currentVisit || currentVisit.siteId !== insideSite.site.id) {
          // Started visiting a site
          if (currentVisit) {
            siteVisits.push(currentVisit);
          }
          currentVisit = {
            siteId: insideSite.site.id,
            siteName: insideSite.site.name,
            site: insideSite.site,
            entryIndex: i,
            exitIndex: i,
            entryTimestamp: Number(ping.timestamp),
            exitTimestamp: Number(ping.timestamp),
            pingsCount: 1
          };
        } else {
          // Continued visiting same site
          currentVisit.exitIndex = i;
          currentVisit.exitTimestamp = Number(ping.timestamp);
          currentVisit.pingsCount++;
        }
      } else {
        if (currentVisit) {
          siteVisits.push(currentVisit);
          currentVisit = null;
        }
      }
    }
    if (currentVisit) siteVisits.push(currentVisit);

    // Sum time spent inside geofences
    siteVisits.forEach(v => {
      // Single ping site visit defaults to 15 minutes; multi-ping visits use actual entry-to-exit duration
      const duration = Math.max(v.exitTimestamp - v.entryTimestamp, v.pingsCount > 1 ? 0 : 15 * 60 * 1000);
      totalGeofenceMs += duration;
      v.durationMs = duration;
      v.formattedDuration = this.formatDuration(duration / (3600 * 1000));
    });
    const geofenceHours = totalGeofenceMs / (3600 * 1000);

    // 3. Travel Leg 1: Home/Start to First Visited Site (Actual Distance / 30 km/h)
    let travel1DistanceKm = 0;
    let travel1Hours = 0;
    if (siteVisits.length > 0) {
      if (departureIndex !== -1 && firstSiteIndex !== -1 && firstSiteIndex > departureIndex) {
        travel1DistanceKm = this.calculateActualTelemetryDistanceKm(sortedPings, departureIndex, firstSiteIndex);
      } else if (firstSiteIndex > startIndex) {
        travel1DistanceKm = this.calculateActualTelemetryDistanceKm(sortedPings, startIndex, firstSiteIndex);
      }
      if ((!travel1DistanceKm || travel1DistanceKm <= 0) && firstSite && homeGeofence && firstSite.latitude != null && homeGeofence.latitude != null) {
        const directMeters = getDistance(
          parseFloat(homeGeofence.latitude),
          parseFloat(homeGeofence.longitude),
          parseFloat(firstSite.latitude),
          parseFloat(firstSite.longitude)
        );
        travel1DistanceKm = directMeters / 1000.0;
      }
      travel1Hours = travel1DistanceKm / SPEED_KMPH;
    }

    // Real Telemetry Time for Travel Leg 1:
    // Start ping = departurePing (last ping inside home/start), End ping = first ping inside first site
    const firstSiteEntryTs = siteVisits.length > 0 ? siteVisits[0].entryTimestamp : (firstSiteIndex !== -1 ? Number(sortedPings[firstSiteIndex].timestamp) : null);
    const departureTs = Number(departurePing.timestamp);
    const realTravel1Ms = (firstSiteEntryTs && departureTs && firstSiteEntryTs > departureTs) ? (firstSiteEntryTs - departureTs) : 0;
    const realTravel1Hours = realTravel1Ms / (3600 * 1000);
    const travel1DiffHours = realTravel1Hours - travel1Hours;

    // 4. Inter-Site Travel: Transit moving from one visited site to the next (Distance / 30 km/h)
    let interSiteTravelHours = 0;
    let interSiteTravelDistanceKm = 0;
    let interSiteRealHours = 0;
    const interSiteTransits = [];

    if (siteVisits.length > 1) {
      for (let j = 0; j < siteVisits.length - 1; j++) {
        const v1 = siteVisits[j];
        const v2 = siteVisits[j + 1];

        let transitDistanceKm = 0;
        if (v2.entryIndex > v1.exitIndex) {
          transitDistanceKm = this.calculateActualTelemetryDistanceKm(sortedPings, v1.exitIndex, v2.entryIndex);
        }

        // Fallback to direct road distance between the two sites if telemetry was not continuous
        if ((!transitDistanceKm || transitDistanceKm <= 0) && v1.site && v2.site && v1.site.latitude != null && v2.site.latitude != null) {
          const directMeters = getDistance(
            parseFloat(v1.site.latitude),
            parseFloat(v1.site.longitude),
            parseFloat(v2.site.latitude),
            parseFloat(v2.site.longitude)
          );
          transitDistanceKm = directMeters / 1000.0;
        }

        const transitHours = transitDistanceKm / SPEED_KMPH;
        interSiteTravelHours += transitHours;
        interSiteTravelDistanceKm += transitDistanceKm;

        // Real Telemetry transit: difference between exit of v1 and entry of v2
        const realTransitMs = (v2.entryTimestamp && v1.exitTimestamp && v2.entryTimestamp > v1.exitTimestamp) ? (v2.entryTimestamp - v1.exitTimestamp) : 0;
        const realTransitHours = realTransitMs / (3600 * 1000);
        interSiteRealHours += realTransitHours;
        const transitDiffHours = realTransitHours - transitHours;

        interSiteTransits.push({
          fromSite: v1.siteName,
          toSite: v2.siteName,
          distanceKm: transitDistanceKm.toFixed(2),
          hours: transitHours,
          formatted: this.formatDuration(transitHours),
          startPingTime: this.formatTimestamp(v1.exitTimestamp),
          arrivalPingTime: this.formatTimestamp(v2.entryTimestamp),
          realHours: realTransitHours,
          realFormatted: this.formatDuration(realTransitHours),
          diffHours: transitDiffHours,
          diffFormatted: (transitDiffHours >= 0 ? '+' : '-') + this.formatDuration(Math.abs(transitDiffHours))
        });
      }
    }
    const interSiteDiffHours = interSiteRealHours - interSiteTravelHours;

    // 5. Return Home & 5 Consecutive Pings Auto Clock-Out
    let returnHomeStartIndex = -1;
    let autoClockOutIndex = -1;
    let autoClockOutTime = null;
    let consecutiveHomeCount = 0;
    const checkInTs = Number(departurePing.timestamp);

    if (homeGeofence && sortedPings.length > 0) {
      for (let i = Math.max(startIndex + 1, lastSiteExitIndex !== -1 ? lastSiteExitIndex : startIndex + 1); i < sortedPings.length; i++) {
        const ping = sortedPings[i];
        const pingTs = Number(ping.timestamp);
        const hoursSinceStart = (pingTs - checkInTs) / (3600 * 1000);

        if (hoursSinceStart >= MIN_WORK_HOURS_BEFORE_RETURN) {
          const homeCheck = this.isPingInsideHome(ping, homeGeofence);
          if (homeCheck && homeCheck.isInside) {
            if (returnHomeStartIndex === -1) returnHomeStartIndex = i;
            consecutiveHomeCount++;
            if (consecutiveHomeCount >= CONSECUTIVE_PINGS_FOR_CLOCKOUT) {
              autoClockOutIndex = i;
              const d = new Date(pingTs);
              autoClockOutTime = d.toLocaleTimeString('en-US', {
                timeZone: 'Asia/Kolkata',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: true
              });
            }
          } else {
            consecutiveHomeCount = 0;
          }
        }
      }
    }

    // 6. Travel Leg 2: Last Site to Home (Distance from last site to home / 30 km/h)
    // Included once the employee leaves the last site (or checks out) after visiting >= 1 site
    let travel2DistanceKm = 0;
    let travel2Hours = 0;
    const hasCompletedLastSiteLeg = Boolean(checkOutTime) || (lastSiteExitIndex !== -1 && lastSiteExitIndex < sortedPings.length - 1);
    if (siteVisits.length > 0 && lastSite && homeGeofence && lastSite.latitude != null && homeGeofence.latitude != null && hasCompletedLastSiteLeg) {
      const directMeters = getDistance(
        parseFloat(lastSite.latitude),
        parseFloat(lastSite.longitude),
        parseFloat(homeGeofence.latitude),
        parseFloat(homeGeofence.longitude)
      );
      travel2DistanceKm = directMeters / 1000.0;
      travel2Hours = travel2DistanceKm / SPEED_KMPH;
    }

    // Real Telemetry for Travel Leg 2:
    // Start ping = last ping inside last site
    // Arrival ping = first ping inside/near home after last site exit
    const lastSiteExitTs = (siteVisits.length > 0) ? siteVisits[siteVisits.length - 1].exitTimestamp : (lastSiteExitIndex !== -1 ? Number(sortedPings[lastSiteExitIndex].timestamp) : null);
    let returnHomeArrivalTs = null;
    if (homeGeofence && lastSiteExitIndex !== -1) {
      for (let i = lastSiteExitIndex + 1; i < sortedPings.length; i++) {
        const ping = sortedPings[i];
        const homeCheck = this.isPingInsideHome(ping, homeGeofence);
        if (homeCheck && (homeCheck.isInside || homeCheck.distance <= Math.max(parseFloat(homeGeofence.radius || 100), 150))) {
          returnHomeArrivalTs = Number(ping.timestamp);
          break;
        }
      }
    }
    if (!returnHomeArrivalTs && returnHomeStartIndex !== -1) {
      returnHomeArrivalTs = Number(sortedPings[returnHomeStartIndex].timestamp);
    }
    if (!returnHomeArrivalTs && autoClockOutIndex !== -1) {
      returnHomeArrivalTs = Number(sortedPings[autoClockOutIndex].timestamp);
    }
    if (!returnHomeArrivalTs && lastSiteExitIndex !== -1 && sortedPings.length > lastSiteExitIndex + 1) {
      returnHomeArrivalTs = Number(sortedPings[sortedPings.length - 1].timestamp);
    }

    const realTravel2Ms = (returnHomeArrivalTs && lastSiteExitTs && returnHomeArrivalTs > lastSiteExitTs) ? (returnHomeArrivalTs - lastSiteExitTs) : 0;
    const realTravel2Hours = realTravel2Ms / (3600 * 1000);
    const travel2DiffHours = realTravel2Hours - travel2Hours;

    // 7. Lunch Time (35 minutes standard for field work session when >= 1 site visit occurred)
    const LUNCH_MINUTES = 35;
    const hasSiteOrHomeBreakdown = siteVisits.length > 0;
    const lunchHours = hasSiteOrHomeBreakdown ? (LUNCH_MINUTES / 60.0) : 0;

    // 8. Total Working Hours
    const totalWorkingHours = hasSiteOrHomeBreakdown
      ? (travel1Hours + geofenceHours + interSiteTravelHours + travel2Hours + lunchHours)
      : 0;

    // 9. Build Tabular Travel Comparison Rows (Calculated vs Real Elapsed Telemetry)
    const travelComparisonRows = [];

    // Leg 1
    if (hasSiteOrHomeBreakdown && (travel1Hours > 0 || realTravel1Hours > 0 || firstSite)) {
      travelComparisonRows.push({
        legName: 'Leg 1: Departure Travel',
        from: 'Home',
        to: firstSite ? firstSite.name : 'First Visited Site',
        type: 'DEPARTURE',
        distanceKm: travel1DistanceKm.toFixed(2),
        calculatedHours: travel1Hours,
        calculatedFormatted: this.formatDuration(travel1Hours),
        realHours: realTravel1Hours,
        realFormatted: this.formatDuration(realTravel1Hours),
        startPingTime: this.formatTimestamp(departurePing.timestamp),
        arrivalPingTime: this.formatTimestamp(firstSiteEntryTs),
        diffHours: travel1DiffHours,
        diffFormatted: (travel1DiffHours >= 0 ? '+' : '-') + this.formatDuration(Math.abs(travel1DiffHours)),
        status: travel1DiffHours > 0.0833 ? 'DELAYED' : (travel1DiffHours < -0.05 ? 'FASTER' : 'ON_TRACK')
      });
    }

    // Inter-Site Transits
    interSiteTransits.forEach((t, idx) => {
      travelComparisonRows.push({
        legName: `Inter-Site Leg ${idx + 1}`,
        from: t.fromSite,
        to: t.toSite,
        type: 'INTER_SITE',
        distanceKm: t.distanceKm,
        calculatedHours: t.hours,
        calculatedFormatted: t.formatted,
        realHours: t.realHours,
        realFormatted: t.realFormatted,
        startPingTime: t.startPingTime,
        arrivalPingTime: t.arrivalPingTime,
        diffHours: t.diffHours,
        diffFormatted: t.diffFormatted,
        status: t.diffHours > 0.0833 ? 'DELAYED' : (t.diffHours < -0.05 ? 'FASTER' : 'ON_TRACK')
      });
    });

    // Leg 2
    if (hasSiteOrHomeBreakdown && (travel2Hours > 0 || realTravel2Hours > 0 || lastSite)) {
      travelComparisonRows.push({
        legName: 'Leg 2: Return Travel',
        from: lastSite ? lastSite.name : 'Last Visited Site',
        to: 'Home',
        type: 'RETURN',
        distanceKm: travel2DistanceKm.toFixed(2),
        calculatedHours: travel2Hours,
        calculatedFormatted: this.formatDuration(travel2Hours),
        realHours: realTravel2Hours,
        realFormatted: this.formatDuration(realTravel2Hours),
        startPingTime: this.formatTimestamp(lastSiteExitTs),
        arrivalPingTime: this.formatTimestamp(returnHomeArrivalTs),
        diffHours: travel2DiffHours,
        diffFormatted: (travel2DiffHours >= 0 ? '+' : '-') + this.formatDuration(Math.abs(travel2DiffHours)),
        status: travel2DiffHours > 0.0833 ? 'DELAYED' : (travel2DiffHours < -0.05 ? 'FASTER' : 'ON_TRACK')
      });
    }

    // Lunch Break Row
    if (lunchHours > 0) {
      travelComparisonRows.push({
        legName: 'Daily Meal Allowance',
        from: 'Lunch Break',
        to: 'Standard (35m)',
        type: 'LUNCH',
        distanceKm: '—',
        calculatedHours: lunchHours,
        calculatedFormatted: '35m 0s',
        realHours: lunchHours,
        realFormatted: '35m 0s',
        startPingTime: null,
        arrivalPingTime: null,
        diffHours: 0,
        diffFormatted: 'Included',
        status: 'ON_TRACK'
      });
    }

    const totalTravelDistanceKm = travel1DistanceKm + interSiteTravelDistanceKm + travel2DistanceKm;
    const totalCalculatedTravelHours = travel1Hours + interSiteTravelHours + travel2Hours;
    const totalRealTravelHours = realTravel1Hours + interSiteRealHours + realTravel2Hours;
    const totalTravelDiffHours = totalRealTravelHours - totalCalculatedTravelHours;

    const totalWithLunchCalculatedHours = totalCalculatedTravelHours + lunchHours;
    const totalWithLunchRealHours = totalRealTravelHours + lunchHours;

    // Clean site visits summary (omitting raw Sequelize instances)
    const visitsSummary = siteVisits.map(v => ({
      siteId: v.siteId,
      siteName: v.siteName,
      entryTimestamp: v.entryTimestamp,
      exitTimestamp: v.exitTimestamp,
      entryTimeFormatted: this.formatTimestamp(v.entryTimestamp),
      exitTimeFormatted: this.formatTimestamp(v.exitTimestamp),
      pingsCount: v.pingsCount,
      durationMs: v.durationMs,
      formattedDuration: v.formattedDuration
    }));

    return {
      totalWorkingHours,
      formattedHours: this.formatDuration(totalWorkingHours),
      hhmmss: this.formatHoursToHHMMSS(totalWorkingHours),
      hasSiteOrHomeBreakdown,
      autoClockOutTime,
      hasAutoClockOut: autoClockOutIndex !== -1,
      breakdown: {
        departureTime: departurePing.timestamp ? new Date(Number(departurePing.timestamp)).toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata' }) : null,
        travel1: {
          distanceKm: travel1DistanceKm.toFixed(2),
          hours: travel1Hours,
          formatted: this.formatDuration(travel1Hours),
          firstSite: firstSite ? firstSite.name : null,
          startPingTime: this.formatTimestamp(departurePing.timestamp),
          arrivalPingTime: this.formatTimestamp(firstSiteEntryTs),
          realHours: realTravel1Hours,
          realFormatted: this.formatDuration(realTravel1Hours),
          diffHours: travel1DiffHours,
          diffFormatted: (travel1DiffHours >= 0 ? '+' : '-') + this.formatDuration(Math.abs(travel1DiffHours))
        },
        geofenceWork: {
          totalHours: geofenceHours,
          formatted: this.formatDuration(geofenceHours),
          visitsCount: visitsSummary.length,
          visits: visitsSummary
        },
        interSiteTravel: {
          totalHours: interSiteTravelHours,
          distanceKm: interSiteTravelDistanceKm.toFixed(2),
          formatted: this.formatDuration(interSiteTravelHours),
          transitsCount: interSiteTransits.length,
          transits: interSiteTransits,
          totalRealHours: interSiteRealHours,
          realFormatted: this.formatDuration(interSiteRealHours),
          diffHours: interSiteDiffHours,
          diffFormatted: (interSiteDiffHours >= 0 ? '+' : '-') + this.formatDuration(Math.abs(interSiteDiffHours))
        },
        travel2: {
          distanceKm: travel2DistanceKm.toFixed(2),
          hours: travel2Hours,
          formatted: this.formatDuration(travel2Hours),
          lastSite: lastSite ? lastSite.name : null,
          startPingTime: this.formatTimestamp(lastSiteExitTs),
          arrivalPingTime: this.formatTimestamp(returnHomeArrivalTs),
          realHours: realTravel2Hours,
          realFormatted: this.formatDuration(realTravel2Hours),
          diffHours: travel2DiffHours,
          diffFormatted: (travel2DiffHours >= 0 ? '+' : '-') + this.formatDuration(Math.abs(travel2DiffHours))
        },
        lunch: {
          minutes: lunchHours > 0 ? LUNCH_MINUTES : 0,
          hours: lunchHours,
          formatted: lunchHours > 0 ? '35m 0s' : '0s'
        },
        travelComparison: {
          rows: travelComparisonRows,
          totals: {
            totalDistanceKm: totalTravelDistanceKm.toFixed(2),
            totalCalculatedHours: totalCalculatedTravelHours,
            totalCalculatedFormatted: this.formatDuration(totalCalculatedTravelHours),
            totalRealHours: totalRealTravelHours,
            totalRealFormatted: this.formatDuration(totalRealTravelHours),
            totalDiffHours: totalTravelDiffHours,
            totalDiffFormatted: (totalTravelDiffHours >= 0 ? '+' : '-') + this.formatDuration(Math.abs(totalTravelDiffHours)),
            totalWithLunchCalculatedFormatted: this.formatDuration(totalWithLunchCalculatedHours),
            totalWithLunchRealFormatted: this.formatDuration(totalWithLunchRealHours)
          }
        }
      }
    };
  }

  /**
   * Single source of truth for applying calculated field working hours (Travel + Geofence + Lunch)
   * onto an attendance record when applicable (all FIELD / non-OFFICE field sessions get calculated
   * field hours, or 00:00:00 when 0 site geofences were visited), using ShiftEngine punch duration
   * only for OFFICE staff.
   */
  static applyCalculatedWorkingHours(record, emp, calc) {
    const isFieldApp = ShiftEngine.isFieldCalculationApplicable(record, emp);
    const hasFieldCalc = Boolean(calc && calc.hasSiteOrHomeBreakdown && calc.totalWorkingHours > 0);

    if (isFieldApp && hasFieldCalc) {
      record.firstSiteTravelHours = calc.breakdown?.travel1?.hours || 0;
      record.geofenceWorkHours = calc.breakdown?.geofenceWork?.totalHours || 0;
      record.interSiteTravelHours = calc.breakdown?.interSiteTravel?.totalHours || 0;
      record.lastSiteTravelHours = calc.breakdown?.travel2?.hours || 0;
      record.lunchHours = calc.breakdown?.lunch?.hours || 0;

      const calcSeconds = Math.round(calc.totalWorkingHours * 3600);
      const evalField = ShiftEngine.evaluateDurationSeconds(calcSeconds, record.overtimeStatus);
      record.rawWorkingHours = evalField.rawWorkingHours;
      record.overtimeMinutes = evalField.overtimeMinutes;
      record.overtimeHours = evalField.overtimeHours;
      record.overtimeStatus = evalField.overtimeStatus;
      record.workingHours = evalField.workingHours || '00:00:00';
      record.isOvertimeApproved = evalField.isOvertimeApproved;
      return { ...evalField, usedFieldCalculation: true };
    }

    if (isFieldApp) {
      // Field staff with 0 matched site visits: zero site work, zero travel, zero lunch, zero overtime
      record.firstSiteTravelHours = 0;
      record.geofenceWorkHours = 0;
      record.interSiteTravelHours = 0;
      record.lastSiteTravelHours = 0;
      record.lunchHours = 0;
      const evalZero = ShiftEngine.evaluateDurationSeconds(0, 'NONE', { isZeroDuration: true });
      record.rawWorkingHours = evalZero.rawWorkingHours;
      record.overtimeMinutes = 0;
      record.overtimeHours = null;
      record.overtimeStatus = 'NONE';
      record.workingHours = (record.checkIn && record.checkOut) ? '00:00:00' : null;
      record.isOvertimeApproved = false;
      return { ...evalZero, usedFieldCalculation: true };
    }

    const evalShift = ShiftEngine.evaluateShiftDuration(record.checkIn, record.checkOut, record.overtimeStatus);
    record.rawWorkingHours = evalShift.rawWorkingHours;
    if (record.checkIn && record.checkOut) {
      record.overtimeMinutes = evalShift.overtimeMinutes;
      record.overtimeHours = evalShift.overtimeHours;
      record.overtimeStatus = evalShift.overtimeStatus;
      record.workingHours = evalShift.workingHours || '00:00:00';
      record.isOvertimeApproved = evalShift.isOvertimeApproved;
    }
    return { ...evalShift, usedFieldCalculation: false };
  }

  /**
   * Real-time Footprint Hook: Evaluates Return-Home Auto Clock-Out
   * Checks if an employee who departed home has returned and delivered 5 consecutive home pings after 2 hours
   */
  static async evaluateReturnHomeAutoClockOut(activeAttendance, ping, homeGeofence, io = null) {
    if (!activeAttendance || !activeAttendance.isHomeClockIn || !activeAttendance.hasExitedHome || activeAttendance.checkOut) {
      return null;
    }
    if (!homeGeofence || ping.latitude == null || ping.longitude == null) {
      return null;
    }

    const pingTs = Number(ping.timestamp) || Date.now();
    // Parse checkIn time in IST to evaluate 2 hours threshold cleanly
    const rawInTime = String(activeAttendance.checkIn || activeAttendance.appCheckIn || '09:00:00').replace(/[\u202f\u00a0]/g, ' ').trim();
    const checkInMs = ShiftEngine.parseISTDateTimeMs(activeAttendance.date, rawInTime);
    const elapsedHours = checkInMs != null ? (pingTs - checkInMs) / (3600 * 1000) : NaN;

    if (isNaN(elapsedHours) || elapsedHours < MIN_WORK_HOURS_BEFORE_RETURN) {
      return null; // Less than 2 hours since clock-in
    }

    const homeCheck = this.isPingInsideHome(ping, homeGeofence);
    if (homeCheck.isInside) {
      activeAttendance.consecutiveHomePings = (activeAttendance.consecutiveHomePings || 0) + 1;
      await activeAttendance.save();

      console.log(`[FieldWorkingHoursService] Return home ping #${activeAttendance.consecutiveHomePings} for user ${activeAttendance.userId}`);

      if (activeAttendance.consecutiveHomePings >= CONSECUTIVE_PINGS_FOR_CLOCKOUT) {
        // Trigger Auto Clock-Out!
        const clockOutTime = new Date(pingTs).toLocaleTimeString('en-US', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true
        });

        activeAttendance.checkOut = clockOutTime;
        activeAttendance.clockOutMethod = 'AUTO_HOME_RETURN';

        try {
          const { Employee, Geofence, Footprint } = require('../models');
          const { Op } = require('../../core/database/mongoOperators');
          const emp = await Employee.findOne({
            where: { [Op.or]: [{ empCode: activeAttendance.userId }, { id: activeAttendance.userId }, { name: activeAttendance.userId }] },
            raw: true
          }).catch(() => null);
          const userAliases = Array.from(new Set([activeAttendance.userId, activeAttendance.userName, emp?.id, emp?.empCode, emp?.name].filter(Boolean)));
          const fps = await Footprint.findAll({
            where: { userId: { [Op.in]: userAliases }, date: activeAttendance.date },
            order: [['timestamp', 'ASC']],
            raw: true
          }).catch(() => []);
          const siteGeofences = await Geofence.findAll({ where: { category: 'SITE' }, raw: true }).catch(() => []);
          const calc = this.computeWorkingHours({
            footprints: fps,
            homeGeofence,
            siteGeofences,
            date: activeAttendance.date,
            checkInTime: activeAttendance.checkIn,
            checkOutTime: clockOutTime,
            isHomeClockIn: activeAttendance.isHomeClockIn,
            appCheckInTime: activeAttendance.appCheckIn
          });
          this.applyCalculatedWorkingHours(activeAttendance, emp, calc);
        } catch (calcErr) {
          console.warn('[FieldWorkingHoursService] Auto clock-out workingHours computation warning:', calcErr.message);
        }

        await activeAttendance.save();

        console.log(`[FieldWorkingHoursService] 🏠 AUTO CLOCKED OUT ${activeAttendance.userId} at ${clockOutTime} (5 consecutive pings at home after ${elapsedHours.toFixed(1)}h)`);

        if (io) {
          try {
            io.emit('ATTENDANCE_PUNCH', {
              action: 'AUTO_HOME_RETURN_CLOCKOUT',
              userId: activeAttendance.userId,
              userName: activeAttendance.userName,
              record: activeAttendance,
              checkOut: clockOutTime,
              timestamp: pingTs
            });
            io.emit('ATTENDANCE_UPDATE', { date: activeAttendance.date });
          } catch (sockErr) {
            console.warn('[FieldWorkingHoursService] Socket emit error:', sockErr.message);
          }
        }

        return { status: 'AUTO_CLOCKED_OUT', checkOut: clockOutTime };
      }

      return { status: 'COUNTING_HOME_PINGS', count: activeAttendance.consecutiveHomePings };
    } else {
      // Ping outside home - reset consecutive counter
      if (activeAttendance.consecutiveHomePings > 0) {
        activeAttendance.consecutiveHomePings = 0;
        await activeAttendance.save();
      }
      return null;
    }
  }
}

module.exports = FieldWorkingHoursService;
