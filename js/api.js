// Data layer: Environment Canada (MSC GeoMet OGC API) + Open-Meteo.
// All endpoints are free, keyless, and CORS-enabled.

const EC_API = 'https://api.weather.gc.ca/collections';
const OM_FORECAST = 'https://api.open-meteo.com/v1/forecast';
const OM_AIR = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const OM_GEO = 'https://geocoding-api.open-meteo.com/v1/search';

async function getJSON(url, { timeout = 15000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

const qs = (o) => new URLSearchParams(o).toString();

export function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371, toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/* ---------- Environment Canada ---------- */

let sitesPromise;
/** Nearest Environment Canada city-page forecast site (from a bundled index of ~840 sites). */
export async function nearestEcSite(lat, lon) {
  sitesPromise ??= getJSON('data/ec-sites.json');
  const sites = await sitesPromise;
  let best = null;
  for (const [id, name, slat, slon] of sites) {
    const d = distanceKm(lat, lon, slat, slon);
    if (!best || d < best.dist) best = { id, name, lat: slat, lon: slon, dist: d };
  }
  return best;
}

/** Full city page: current conditions, 7-day text forecast, 24h hourly, warnings, sunrise/sunset. */
export async function ecCityPage(id) {
  const d = await getJSON(`${EC_API}/citypageweather-realtime/items/${encodeURIComponent(id)}?f=json`);
  return d.properties;
}

/** Active weather alerts whose polygon covers the point. */
export async function ecAlerts(lat, lon) {
  const e = 0.01;
  const d = await getJSON(`${EC_API}/weather-alerts/items?` + qs({
    f: 'json', limit: 100, bbox: [lon - e, lat - e, lon + e, lat + e].join(','),
  }));
  const now = Date.now();
  const seen = new Map();
  for (const f of d.features || []) {
    const p = f.properties;
    if (p.status_en === 'ended') continue;
    if (p.expiration_datetime && Date.parse(p.expiration_datetime) < now) continue;
    const key = p.alert_code + '|' + p.alert_name_en + '|' + (p.alert_text_en || '').slice(0, 200);
    if (!seen.has(key)) seen.set(key, p);
  }
  const rank = { warning: 0, watch: 1, advisory: 2, statement: 3 };
  return [...seen.values()].sort((a, b) => (rank[a.alert_type] ?? 9) - (rank[b.alert_type] ?? 9));
}

/** Nearest AQHI station: latest observation plus its current forecast. */
export async function ecAqhi(lat, lon) {
  const e = 1.5;
  const obs = await getJSON(`${EC_API}/aqhi-observations-realtime/items?` + qs({
    f: 'json', latest: 'true', limit: 200, bbox: [lon - e, lat - e, lon + e, lat + e].join(','),
  }));
  let best = null;
  for (const f of obs.features || []) {
    const [slon, slat] = f.geometry.coordinates;
    const dist = distanceKm(lat, lon, slat, slon);
    if (!best || dist < best.dist) best = { ...f.properties, dist };
  }
  if (!best || best.dist > 120) return null;

  let forecast = [];
  try {
    const fc = await getJSON(`${EC_API}/aqhi-forecasts-realtime/items?` + qs({
      f: 'json', location_id: best.location_id, limit: 500,
    }));
    const feats = (fc.features || []).map((f) => f.properties);
    const latestPub = feats.reduce((m, p) => (p.publication_datetime > m ? p.publication_datetime : m), '');
    const now = Date.now() - 3600e3;
    forecast = feats
      .filter((p) => p.publication_datetime === latestPub && Date.parse(p.forecast_datetime) >= now)
      .sort((a, b) => a.forecast_datetime.localeCompare(b.forecast_datetime));
  } catch { /* forecast is optional */ }
  return { obs: best, forecast };
}

/* ---------- Open-Meteo ---------- */

export function omForecast(lat, lon) {
  return getJSON(`${OM_FORECAST}?` + qs({
    latitude: lat, longitude: lon, timezone: 'auto', timeformat: 'unixtime', forecast_days: 16,
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,weather_code,is_day,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,cloud_cover,visibility,precipitation',
    hourly: 'temperature_2m,apparent_temperature,precipitation_probability,precipitation,rain,snowfall,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,relative_humidity_2m,is_day,uv_index',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,rain_sum,snowfall_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,sunrise,sunset,uv_index_max,daylight_duration',
  }));
}

export const MODELS = [
  { id: 'gem_seamless', name: 'GEM (Environment Canada)' },
  { id: 'ecmwf_ifs025', name: 'ECMWF IFS (Europe)' },
  { id: 'ecmwf_aifs025_single', name: 'ECMWF AIFS (AI model)' },
  { id: 'gfs_seamless', name: 'GFS (NOAA, USA)' },
  { id: 'icon_seamless', name: 'ICON (DWD, Germany)' },
];

export function omModels(lat, lon) {
  return getJSON(`${OM_FORECAST}?` + qs({
    latitude: lat, longitude: lon, timezone: 'auto', timeformat: 'unixtime', forecast_days: 10,
    models: MODELS.map((m) => m.id).join(','),
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum',
  }));
}

export function omAir(lat, lon) {
  return getJSON(`${OM_AIR}?` + qs({
    latitude: lat, longitude: lon, timezone: 'auto', timeformat: 'unixtime', forecast_days: 2,
    current: 'us_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,sulphur_dioxide,carbon_monoxide,uv_index',
    hourly: 'us_aqi,pm2_5',
  }));
}

export async function geocode(name) {
  const d = await getJSON(`${OM_GEO}?` + qs({ name, count: 10, language: 'en', format: 'json' }));
  const res = d.results || [];
  // Canada first, otherwise keep relevance order.
  return res.sort((a, b) => (b.country_code === 'CA') - (a.country_code === 'CA'));
}
