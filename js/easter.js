const EASTER_ISLAND = { lat: -27.1044228, lng: -109.2489683 };
const EASTER_ROUTE_URLS = ['../easter-route.json', 'easter-route.json'];
const EASTER_PHOTOS_URLS = ['../easter-photos.json', 'easter-photos.json'];

let easterPhotosCache = null;
let easterRouteCache = null;

function easterPad(n) {
    return n < 10 ? '0' + n : String(n);
}

function easterFormatDuration(ms) {
    if (!ms || ms < 0) ms = 0;
    const d = Math.floor(ms / 86400000);
    const h = Math.floor((ms % 86400000) / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    if (d > 0) return `${d}d ${easterPad(h)}:${easterPad(m)}:${easterPad(s)}`;
    if (h > 0) return `${easterPad(h)}:${easterPad(m)}:${easterPad(s)}`;
    return `${easterPad(m)}:${easterPad(s)}`;
}

function easterFormatNumber(n) {
    return Math.max(0, Math.floor(n)).toLocaleString('en-US');
}

function easterHaversineKm(a, b) {
    if (!a || !b || a.lat == null || b.lat == null) return 0;
    const R = 6371;
    const toRad = (deg) => deg * Math.PI / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Anonymous Gregorian algorithm — Easter Sunday 00:00 UTC. */
function computeEasterSundayUTC(year) {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return Date.UTC(year, month - 1, day, 0, 0, 0);
}

/** Saturday 09:00 UTC before Easter Sunday (same as Easter Tracker). */
function easterLaunchMs(year) {
    return computeEasterSundayUTC(year) - 15 * 3600 * 1000;
}

function easterActiveLaunchMs(durationSec, now = getNow()) {
    const year = new Date(now).getUTCFullYear();
    for (let y = year; y <= year + 2; y++) {
        const launch = easterLaunchMs(y);
        if (now <= launch + durationSec * 1000) return launch;
    }
    return easterLaunchMs(year + 1);
}

function easterFriendlyName(cityRaw) {
    if (!cityRaw) return 'Easter Workshop';
    const base = cityRaw.includes(' - ') ? cityRaw.split(' - ')[0].trim() : cityRaw.trim();
    const low = base.toLowerCase();
    if (low === "easter bunny's workshop" || low === "easter bunny's house") return 'Easter Workshop';
    if (low === "easter bunny's kitchen") return 'Easter Kitchen';
    if (low === "easter bunny's village") return 'Easter Village';
    if (low === 'easter bunny safety center') return 'Control Center';
    if (low === 'easter bunny tracking station') return 'Tracking Station';
    if (low === 'basket wrapping center') return 'Basket Workshop';
    if (low === 'basket loading dock') return 'Loading Dock';
    if (low === 'basket weighing dock') return 'Launch Pad';
    if (low === 'countdown') return 'Easter Workshop';
    return base;
}

function easterStopId(stop) {
    const city = easterFriendlyName(stop.city).toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const region = String(stop.region || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return `${city}-${region}-${Math.round(stop.lat * 100)}-${Math.round(stop.lng * 100)}`;
}

function easterLocName(stop) {
    if (!stop) return '';
    const city = easterFriendlyName(stop.city);
    return stop.region && !String(stop.region).startsWith('pt-') ? `${city}, ${stop.region}` : city;
}

function easterClipFact(text, max = 220) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return 'The Easter Bunny is hopping around the world with baskets of eggs.';
    if (clean.length <= max) return clean;
    const slice = clean.slice(0, max);
    const end = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
    return (end > 80 ? slice.slice(0, end + 1) : slice.trim()) + (end > 80 ? '' : '…');
}

function easterNormalizeWeather(weather) {
    const raw = weather || {};
    let tempC = Number.isFinite(Number(raw.tempC)) ? Number(raw.tempC) : 20;
    let tempF = Number.isFinite(Number(raw.tempF)) ? Number(raw.tempF) : Math.round((tempC * 9) / 5 + 32);
    if (tempC > 48 && tempF < tempC) {
        const tmp = tempC;
        tempC = tempF;
        tempF = tmp;
    }
    return { ...raw, tempC: Math.round(tempC), tempF: Math.round(tempF) };
}

function easterIsPrelaunch(stop) {
    return String(stop.region || '').startsWith('pt-');
}

function easterPrelaunchDescr(stop) {
    if (!stop) return 'Final preparations on Easter Island.';
    if (stop.city && stop.city.includes(' - ')) return stop.city.split(' - ').slice(1).join(' - ');
    return stop.descr || 'Final preparations on Easter Island.';
}

async function fetchFirstOk(urls) {
    let lastErr = null;
    for (const url of urls) {
        try {
            const res = await fetch(url);
            if (res.ok) return res.json();
            lastErr = new Error(`${url} ${res.status}`);
        } catch (err) {
            lastErr = err;
        }
    }
    throw lastErr || new Error('Could not load Easter data');
}

async function loadEasterPhotos() {
    if (easterPhotosCache) return easterPhotosCache;
    try {
        const data = await fetchFirstOk(EASTER_PHOTOS_URLS);
        easterPhotosCache = Array.isArray(data) ? data : [];
    } catch {
        easterPhotosCache = [];
    }
    return easterPhotosCache;
}

function easterNearestPhoto(lat, lng, photos) {
    if (!photos || !photos.length || lat == null || lng == null) return '';
    let best = photos[0];
    let bestKm = Infinity;
    for (let i = 0; i < photos.length; i++) {
        const km = easterHaversineKm({ lat, lng }, photos[i]);
        if (km < bestKm) {
            bestKm = km;
            best = photos[i];
        }
    }
    return best?.url || '';
}

function easterMapStops(raw, photos, now = getNow()) {
    const list = Array.isArray(raw?.destinations) ? raw.destinations : (Array.isArray(raw) ? raw : []);
    const routeRaw = list.filter((d) => !easterIsPrelaunch(d));
    const origLaunchUnix = routeRaw[0]?.unixarrival ?? 1775293200;
    const origEndUnix = routeRaw[routeRaw.length - 1]?.unixdeparture ?? 1775383800;
    const durationSec = Math.max(3600, origEndUnix - origLaunchUnix);
    const targetLaunchMs = easterActiveLaunchMs(durationSec, now);
    const shiftSec = Math.floor(targetLaunchMs / 1000) - origLaunchUnix;

    const mapped = list.map((d, idx) => {
        const isPlaceholder = d.city === 'Countdown';
        const delta = isPlaceholder ? 0 : shiftSec;
        const unixarrival = (d.unixarrival || 0) + delta;
        const unixdeparture = (d.unixdeparture || d.unixarrival || 0) + delta;
        const stop = {
            ...d,
            unixarrival,
            unixdeparture,
            arrival: unixarrival * 1000,
            departure: unixdeparture * 1000,
            weather: easterNormalizeWeather(d.weather),
            index: idx,
            id: '',
            photo_url: easterNearestPhoto(d.lat, d.lng, photos)
        };
        stop.id = easterStopId(stop);
        return stop;
    });

    const prelaunch = mapped.filter((d) => easterIsPrelaunch(d) && d.city !== 'Countdown');
    const route = mapped.filter((d) => !easterIsPrelaunch(d)).map((stop, idx) => ({ ...stop, index: idx }));
    return { route, prelaunch, takeoff: targetLaunchMs, landing: route[route.length - 1]?.departure || (targetLaunchMs + durationSec * 1000) };
}

async function loadEasterRoute(now = getNow()) {
    if (easterRouteCache) return easterRouteCache;
    const [raw, photos] = await Promise.all([fetchFirstOk(EASTER_ROUTE_URLS), loadEasterPhotos()]);
    easterRouteCache = easterMapStops(raw, photos, now);
    return easterRouteCache;
}

function easterFindStop(route, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return null;
    const list = Array.isArray(route) ? route : (route.route || []);
    return list.find((stop) => stop.id === q)
        || list.find((stop) => easterFriendlyName(stop.city).toLowerCase() === q)
        || list.find((stop) => stop.city.toLowerCase() === q)
        || list.find((stop) => easterFriendlyName(stop.city).toLowerCase().startsWith(q))
        || list.find((stop) => easterLocName(stop).toLowerCase().includes(q))
        || list.find((stop) => (stop.region || '').toLowerCase().includes(q));
}

function easterBinaryDepartureIndex(list, unixSec) {
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid].unixdeparture < unixSec) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

function easterBinaryArrivalIndex(list, unixSec) {
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (list[mid].unixarrival <= unixSec) lo = mid;
        else hi = mid - 1;
    }
    return lo;
}

function easterOffSeasonProgress(takeoff, landing, now = getNow()) {
    const journeyMs = Math.max(1, landing - takeoff);
    const takeoffYear = new Date(takeoff).getUTCFullYear();
    const lastLanding = easterLaunchMs(takeoffYear - 1) + journeyMs;
    const span = Math.max(1, takeoff - lastLanding);
    const progress = Math.min(1, Math.max(0, (now - lastLanding) / span));
    return { lastLanding, span, progress };
}

function easterState(data, now = getNow()) {
    const route = data.route || data;
    const prelaunch = data.prelaunch || [];
    const takeoff = data.takeoff || route[0].arrival;
    const landing = data.landing || route[route.length - 1].departure;
    const nowUnix = now / 1000;
    const preStart = prelaunch[0]?.unixarrival ?? route[0].unixarrival;
    const last = route[route.length - 1];
    const eggsTotal = last?.eggsdelivered || 0;
    const carrotsTotal = last?.carrotseaten || 0;
    const kmTotal = last?.['distance-km'] || 0;
    const offSeason = easterOffSeasonProgress(takeoff, landing, now);

    const workshop = {
        ...route[0],
        city: "Easter Bunny's Workshop",
        region: 'Easter Island, Chile',
        lat: EASTER_ISLAND.lat,
        lng: EASTER_ISLAND.lng,
        eggsdelivered: 0,
        carrotseaten: 0,
        'distance-km': 0,
        descr: 'The Easter Bunny is getting ready on Easter Island.',
        photo_url: route[0].photo_url
    };

    const pack = (phase, extras) => {
        const currentIndex = extras.currentIndex;
        const current = extras.current;
        const next = extras.next;
        const visited = currentIndex < 0 ? 0 : currentIndex + 1;
        const upcomingStart = currentIndex === -1 ? 0 : currentIndex + 1;
        const packing = phase === 'waiting' || phase === 'prelaunch';
        const eggsDelivered = extras.eggs || 0;
        const eggsPrepared = packing ? eggsTotal * offSeason.progress : eggsTotal;
        const eggsRemaining = packing
            ? Math.max(0, eggsTotal - eggsPrepared)
            : Math.max(0, eggsTotal - eggsDelivered);
        return {
            phase,
            currentIndex,
            current,
            next,
            upcoming: route.slice(Math.max(0, upcomingStart)),
            progress: extras.progress || 0,
            prepProgress: packing ? offSeason.progress : 1,
            eggs: eggsDelivered,
            eggsPrepared,
            eggsRemaining,
            eggsTotal,
            carrots: extras.carrots || 0,
            carrotsTotal,
            takeoff,
            landing,
            total: route.length,
            visited,
            remaining: Math.max(0, route.length - visited),
            kmFlown: extras.kmFlown || 0,
            kmTotal,
            isFlying: !!extras.isFlying,
            departingInSec: extras.departingInSec || 0,
            prelaunchNote: extras.prelaunchNote || ''
        };
    };

    if (nowUnix < preStart) {
        return pack('waiting', {
            currentIndex: -1,
            current: workshop,
            next: route[0],
            departingInSec: Math.max(0, takeoff / 1000 - nowUnix)
        });
    }

    if (nowUnix < route[0].unixarrival) {
        const pIdx = easterBinaryArrivalIndex(prelaunch, nowUnix);
        const currentPre = prelaunch[pIdx] || workshop;
        return pack('prelaunch', {
            currentIndex: -1,
            current: {
                ...currentPre,
                lat: EASTER_ISLAND.lat,
                lng: EASTER_ISLAND.lng,
                eggsdelivered: 0,
                photo_url: workshop.photo_url
            },
            next: route[1] || route[0],
            departingInSec: Math.max(0, route[0].unixarrival - nowUnix),
            prelaunchNote: easterPrelaunchDescr(currentPre)
        });
    }

    if (nowUnix > last.unixdeparture) {
        return pack('done', {
            currentIndex: route.length - 1,
            current: last,
            next: null,
            progress: 1,
            eggs: eggsTotal,
            carrots: carrotsTotal,
            kmFlown: kmTotal
        });
    }

    const PRESENTS_TRANSIT = 0.3;
    const PRESENTS_IN_CITY = 0.7;
    let targetIdx = easterBinaryDepartureIndex(route, nowUnix);
    if (targetIdx === 0 && nowUnix >= route[0].unixdeparture) {
        targetIdx = Math.min(1, route.length - 1);
    }

    const curr = route[targetIdx];
    const prev = route[Math.max(0, targetIdx - 1)];
    const journeyMs = Math.max(1, landing - takeoff);
    const progress = Math.min(1, Math.max(0, (now - takeoff) / journeyMs));

    if (nowUnix >= curr.unixarrival) {
        const stayDur = Math.max(1, curr.unixdeparture - curr.unixarrival);
        const cityFrac = Math.max(0, Math.min(1, (nowUnix - curr.unixarrival) / stayDur));
        const eggRatio = targetIdx === 0 ? 0 : PRESENTS_TRANSIT + cityFrac * PRESENTS_IN_CITY;
        const prevEggs = targetIdx === 0 ? 0 : prev.eggsdelivered || 0;
        const currEggs = targetIdx === 0 ? 0 : curr.eggsdelivered || prevEggs;
        const prevCarrots = targetIdx === 0 ? 0 : prev.carrotseaten || 0;
        const currCarrots = targetIdx === 0 ? 0 : curr.carrotseaten || prevCarrots;
        return pack('flying', {
            currentIndex: targetIdx,
            current: curr,
            next: targetIdx < route.length - 1 ? route[targetIdx + 1] : null,
            progress,
            eggs: Math.round(prevEggs + (currEggs - prevEggs) * eggRatio),
            carrots: Math.round(prevCarrots + (currCarrots - prevCarrots) * eggRatio),
            kmFlown: curr['distance-km'] || 0,
            isFlying: false,
            departingInSec: Math.max(0, curr.unixdeparture - nowUnix)
        });
    }

    const legDur = Math.max(1, curr.unixarrival - prev.unixdeparture);
    const flightRatio = Math.max(0, Math.min(1, (nowUnix - prev.unixdeparture) / legDur));
    const prevEggs = targetIdx - 1 <= 0 ? 0 : prev.eggsdelivered || 0;
    const currEggs = curr.eggsdelivered || prevEggs;
    const prevCarrots = targetIdx - 1 <= 0 ? 0 : prev.carrotseaten || 0;
    const currCarrots = curr.carrotseaten || prevCarrots;
    const prevDist = targetIdx - 1 <= 0 ? 0 : prev['distance-km'] || 0;
    const currDist = curr['distance-km'] || prevDist;

    return pack('flying', {
        currentIndex: targetIdx - 1,
        current: prev,
        next: curr,
        progress,
        eggs: Math.round(prevEggs + (currEggs - prevEggs) * (flightRatio * PRESENTS_TRANSIT)),
        carrots: Math.round(prevCarrots + (currCarrots - prevCarrots) * (flightRatio * PRESENTS_TRANSIT)),
        kmFlown: prevDist + (currDist - prevDist) * flightRatio,
        isFlying: true,
        departingInSec: Math.max(0, curr.unixarrival - nowUnix)
    });
}
