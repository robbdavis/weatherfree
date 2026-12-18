import { nearestEcSite, ecCityPage, ecAlerts, ecAqhi, omForecast, omModels, omAir, geocode, MODELS } from './api.js';
import { iconSvg, kindFromText, fromWmo } from './icons.js';
import { createMap } from './map.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const DEFAULT_LOC = { lat: 43.6532, lon: -79.3832, name: 'Toronto', sub: 'Ontario, Canada' };
const EC_MAX_KM = 80; // use Environment Canada data when a forecast site is this close

/* ---------- storage (best effort) ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};

const state = {
  units: store.get('wf.units', 'metric'),
  loc: null,
  data: {},
  tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  offset: null,
  loadId: 0,
};

/* ---------- units & formatting ---------- */
const imp = () => state.units === 'imperial';
const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(+v) ? null : +v);
const T = (c, deg = true) => { c = num(c); if (c === null) return '--'; const v = imp() ? c * 9 / 5 + 32 : c; return Math.round(v) + (deg ? '°' : ''); };
const W = (k) => { if (typeof k === 'string' && Number.isNaN(+k)) return k; k = num(k); if (k === null) return '--'; return imp() ? `${Math.round(k * 0.621371)} mph` : `${Math.round(k)} km/h`; };
const MM = (mm) => { mm = num(mm); if (mm === null) return '--'; return imp() ? `${(mm / 25.4).toFixed(2)} in` : `${mm < 10 ? mm.toFixed(1) : Math.round(mm)} mm`; };
const CM = (cm) => { cm = num(cm); if (cm === null) return '--'; return imp() ? `${(cm / 2.54).toFixed(1)} in` : `${cm.toFixed(1)} cm`; };
const KPA = (kpa) => { kpa = num(kpa); if (kpa === null) return '--'; return imp() ? `${(kpa * 0.2953).toFixed(2)} inHg` : `${kpa.toFixed(1)} kPa`; };
const KM = (km) => { km = num(km); if (km === null) return '--'; return imp() ? `${Math.round(km * 0.621371)} mi` : `${Math.round(km)} km`; };
const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const compass = (deg) => (num(deg) === null ? '' : DIRS[Math.round(deg / 22.5) % 16]);

// Format in the location's local time. Prefer the UTC offset Open-Meteo reports, so dates
// line up with its daily data even if the browser's timezone database is out of date.
const fmt = (ms, opts) => (state.offset !== null
  ? new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', ...opts }).format(new Date(ms + state.offset * 1000))
  : new Intl.DateTimeFormat('en-CA', { timeZone: state.tz, ...opts }).format(new Date(ms)));
const fmtTime = (ms) => fmt(ms, { hour: 'numeric', minute: '2-digit' });
const fmtHour = (ms) => fmt(ms, { hour: 'numeric' }).replace(':00', '').replace(/\s/g, '').replace('a.m.', 'am').replace('p.m.', 'pm');
const fmtDay = (ms) => fmt(ms, { weekday: 'short' });
const fmtDate = (ms) => fmt(ms, { month: 'short', day: 'numeric' });
const dayKey = (ms) => fmt(ms, { year: 'numeric', month: '2-digit', day: '2-digit' });

const en = (o) => (o && typeof o === 'object' && 'en' in o ? o.en : o);
const ecVal = (o) => en(o?.value);

/* ---------- toast ---------- */
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 4500);
}

/* ---------- map ---------- */
const map = createMap($('#map'), {
  select: $('#map-layer'), play: $('#map-play'), slider: $('#map-slider'), time: $('#map-time'),
  legend: $('#map-legend'), alerts: $('#map-alerts'), controls: $('#map-controls'),
});

/* ---------- loading a location ---------- */
async function load(loc) {
  const id = ++state.loadId;
  state.loc = loc;
  state.data = {};
  state.offset = null;
  rememberRecent(loc);
  renderRecents();
  const url = new URL(location.href);
  url.search = new URLSearchParams({ lat: loc.lat.toFixed(4), lon: loc.lon.toFixed(4), name: loc.name, sub: loc.sub || '' }).toString();
  history.replaceState(null, '', url);
  document.title = `${loc.name} weather · WeatherFree`;
  $('#loc-name').textContent = loc.name;
  $('#loc-sub').textContent = loc.sub || '';
  document.body.classList.add('loading');
  map.setLocation(loc.lat, loc.lon);

  const fresh = () => id === state.loadId;
  const site = await nearestEcSite(loc.lat, loc.lon).catch(() => null);
  const useEc = site && site.dist <= EC_MAX_KM;
  state.data.site = useEc ? site : null;

  const p = {
    om: omForecast(loc.lat, loc.lon),
    ec: useEc ? ecCityPage(site.id) : Promise.resolve(null),
    alerts: ecAlerts(loc.lat, loc.lon),
    aqhi: ecAqhi(loc.lat, loc.lon),
    air: omAir(loc.lat, loc.lon),
    models: omModels(loc.lat, loc.lon),
  };
  const settle = (key, after) => p[key].then(
    (v) => { if (fresh()) { state.data[key] = v; after?.(); } },
    (e) => { console.warn(key, e); if (fresh()) { state.data[key] = null; state.data[key + 'Error'] = true; after?.(); } },
  );

  settle('alerts', renderAlerts);
  const core = Promise.allSettled([settle('om'), settle('ec')]).then(() => {
    if (!fresh()) return;
    state.offset = state.data.om ? state.data.om.utc_offset_seconds : null;
    if (state.data.om?.timezone) state.tz = state.data.om.timezone;
    if (!state.data.om && !state.data.ec) toast('Could not load the forecast. Check your connection and try again.');
    renderCore();
    document.body.classList.remove('loading');
  });
  core.then(() => Promise.allSettled([settle('aqhi'), settle('air')])).then(() => fresh() && renderAir());
  core.then(() => settle('models', renderModels));
}

function renderCore() {
  renderHero();
  renderHourly();
  renderDaily();
  renderExtended();
  renderSun();
}

function renderAll() {
  renderAlerts();
  renderCore();
  renderAir();
  renderModels();
}

/* ---------- alerts ---------- */
function renderAlerts() {
  const list = state.data.alerts || [];
  $('#alerts').innerHTML = list.map((a) => {
    const colour = a.risk_colour_en && a.risk_colour_en !== 'None' ? a.risk_colour_en.toLowerCase() : '';
    const until = a.event_end_datetime || a.expiration_datetime;
    return `<details class="alert alert-${esc(a.alert_type)} ${colour ? 'risk-' + esc(colour) : ''}">
      <summary>
        <span class="alert-badge">${esc(a.alert_type)}</span>
        <strong>${esc(a.alert_name_en)}</strong>
        <span class="muted small">${esc(a.feature_name_en || '')}${until ? ' · until ' + esc(fmt(Date.parse(until), { weekday: 'short', hour: 'numeric', minute: '2-digit' })) : ''}</span>
      </summary>
      <div class="alert-text">${esc(a.alert_text_en || '')}</div>
    </details>`;
  }).join('');
}

/* ---------- current conditions ---------- */
function renderHero() {
  const { ec, om, site } = state.data;
  const cc = ec?.currentConditions;
  const omc = om?.current;
  const night = omc ? !omc.is_day : false;
  const ecTemp = num(ecVal(cc?.temperature));

  let temp, condText, kind, feels, feelsLabel = 'Feels like';
  if (ecTemp !== null) {
    temp = ecTemp;
    condText = en(cc.condition) || (omc ? fromWmo(omc.weather_code).text : '');
    kind = en(cc.condition) ? kindFromText(en(cc.condition)) : fromWmo(omc?.weather_code).kind;
    const wc = num(ecVal(cc.windChill)), hx = num(ecVal(cc.humidex));
    // EC sometimes carries a stale wind chill or humidex; only show them where they apply.
    if (wc !== null && temp <= 5 && wc < temp) { feels = wc; feelsLabel = 'Wind chill'; }
    else if (hx !== null && temp >= 20 && hx > temp) { feels = hx; feelsLabel = 'Humidex'; }
    else feels = omc?.apparent_temperature;
    const stn = en(cc.station?.value);
    const ts = en(cc.timestamp);
    $('#observed').textContent = `Observed at ${stn || site?.name || 'nearby station'}${ts ? ' · ' + fmtTime(Date.parse(ts)) : ''} · Environment Canada`;
  } else if (omc) {
    temp = omc.temperature_2m;
    ({ text: condText, kind } = fromWmo(omc.weather_code));
    feels = omc.apparent_temperature;
    $('#observed').textContent = `Model estimate · ${fmtTime(omc.time * 1000)} · Open-Meteo`;
  } else {
    $('#now-temp').textContent = '--';
    return;
  }

  $('#now-icon').innerHTML = iconSvg(kind, night, condText);
  $('#now-temp').textContent = T(temp);
  $('#now-cond').textContent = condText;
  $('#now-feels').textContent = num(feels) !== null ? `${feelsLabel} ${T(feels)}` : '';

  // Details grid: prefer EC observations, fill gaps with Open-Meteo.
  const windSpd = ecVal(cc?.wind?.speed) ?? omc?.wind_speed_10m;
  const windDir = ecVal(cc?.wind?.direction) || compass(omc?.wind_direction_10m);
  const gust = num(ecVal(cc?.wind?.gust)) ?? num(omc?.wind_gusts_10m);
  const hum = ecVal(cc?.relativeHumidity) ?? omc?.relative_humidity_2m;
  const dew = ecVal(cc?.dewpoint) ?? omc?.dew_point_2m;
  const pres = num(ecVal(cc?.pressure)) ?? (omc ? omc.pressure_msl / 10 : null);
  const tend = en(cc?.pressure?.tendency);
  const vis = num(ecVal(cc?.visibility)) ?? (omc ? omc.visibility / 1000 : null);
  const d = om?.daily;
  const rise = en(ec?.riseSet?.sunrise) ? Date.parse(en(ec.riseSet.sunrise)) : d ? d.sunrise[0] * 1000 : null;
  const set = en(ec?.riseSet?.sunset) ? Date.parse(en(ec.riseSet.sunset)) : d ? d.sunset[0] * 1000 : null;

  const items = [
    ['Wind', `${windDir ? windDir + ' ' : ''}${W(windSpd)}`],
    ['Gusts', gust ? W(gust) : '—'],
    ['Humidity', num(hum) !== null ? `${Math.round(hum)}%` : '--'],
    ['Dew point', T(dew)],
    ['Pressure', `${KPA(pres)}${tend ? ' <span class="muted">' + esc(tend) + '</span>' : ''}`],
    ['Visibility', KM(vis)],
    ['Cloud cover', omc ? `${omc.cloud_cover}%` : '--'],
    ['UV index', d ? `${Math.round(d.uv_index_max[0] ?? 0)}` : '--'],
    ['Sunrise', rise ? fmtTime(rise) : '--'],
    ['Sunset', set ? fmtTime(set) : '--'],
  ];
  $('#now-details').innerHTML = items.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');

  // Today / tonight brief
  const periods = ec?.forecastGroup?.forecasts || [];
  let brief = '';
  if (periods.length) {
    brief = periods.slice(0, 2).map((f) => {
      const name = en(f.period?.textForecastName);
      const t = f.temperatures?.temperature?.[0];
      const isNight = /night/i.test(name) || en(t?.class) === 'low';
      const sum = en(f.abbreviatedForecast?.textSummary);
      return `<div class="brief"><div class="brief-name">${esc(name)}</div>${iconSvg(kindFromText(sum), isNight, sum)}
        <div><span class="brief-temp">${en(t?.class) === 'low' ? 'Low' : 'High'} ${T(ecVal(t))}</span><div class="small">${esc(sum)}</div></div></div>`;
    }).join('');
  } else if (d) {
    const w = fromWmo(d.weather_code[0]);
    brief = `<div class="brief"><div class="brief-name">Today</div>${iconSvg(w.kind, false, w.text)}
      <div><span class="brief-temp">${T(d.temperature_2m_max[0])} / ${T(d.temperature_2m_min[0])}</span><div class="small">${w.text}, ${d.precipitation_probability_max[0] ?? 0}% POP</div></div></div>`;
  }
  $('#today-brief').innerHTML = brief;

  if (!state.data.site) {
    $('#loc-sub').textContent = `${state.loc.sub || ''}${state.loc.sub ? ' · ' : ''}No Environment Canada forecast site nearby, so model data only`;
  } else {
    $('#loc-sub').textContent = `${state.loc.sub || ''}${state.loc.sub ? ' · ' : ''}Forecast region: ${en(ec?.region) || site.name}`;
  }
}

/* ---------- hourly ---------- */
function buildHours() {
  const { ec, om } = state.data;
  const hours = [];
  const now = Date.now();
  const isDayAt = new Map();
  if (om) om.hourly.time.forEach((t, i) => isDayAt.set(t * 1000, om.hourly.is_day[i]));

  for (const h of ec?.hourlyForecastGroup?.hourlyForecasts || []) {
    const t = Date.parse(h.timestamp);
    if (t < now - 3600e3) continue;
    const cond = en(h.condition);
    const spd = ecVal(h.wind?.speed);
    hours.push({
      t, temp: num(ecVal(h.temperature)), kind: kindFromText(cond), text: cond,
      night: isDayAt.has(t) ? !isDayAt.get(t) : (h.iconCode?.value >= 30 && h.iconCode?.value < 40),
      pop: num(ecVal(h.lop)) ?? 0, wind: spd, dir: en(h.wind?.direction?.value) === 'VR' ? 'Var' : en(h.wind?.direction?.value), src: 'EC',
    });
  }
  const last = hours.length ? hours[hours.length - 1].t : now - 3600e3;
  if (om) {
    const H = om.hourly;
    for (let i = 0; i < H.time.length && hours.length < 48; i++) {
      const t = H.time[i] * 1000;
      if (t <= last) continue;
      const w = fromWmo(H.weather_code[i]);
      hours.push({
        t, temp: H.temperature_2m[i], kind: w.kind, text: w.text, night: !H.is_day[i],
        pop: H.precipitation_probability[i] ?? 0, wind: H.wind_speed_10m[i], dir: compass(H.wind_direction_10m[i]),
        precip: H.precipitation[i], src: 'OM',
      });
    }
  }
  return hours.slice(0, 48);
}

function renderHourly() {
  const hours = buildHours();
  const el = $('#hourly-list');
  if (!hours.length) { el.innerHTML = '<p class="muted">Hourly forecast unavailable.</p>'; return; }

  const colW = 68, h = 120, n = hours.length, width = n * colW;
  const temps = hours.map((x) => (imp() ? x.temp * 9 / 5 + 32 : x.temp));
  const lo = Math.min(...temps), hi = Math.max(...temps), span = Math.max(hi - lo, 4);
  const y = (v) => 22 + (1 - (v - lo) / span) * 46;
  const x = (i) => i * colW + colW / 2;
  const pts = temps.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const bars = hours.map((hr, i) => {
    const bh = (hr.pop / 100) * 34;
    return bh > 0 ? `<rect class="pop-bar" x="${x(i) - 12}" y="${h - 2 - bh}" width="24" height="${bh}" rx="3"/>` : '';
  }).join('');
  const labels = temps.map((v, i) => `<text x="${x(i)}" y="${y(v) - 8}" text-anchor="middle" class="t-label">${Math.round(v)}°</text>`).join('');
  const dayLines = hours.map((hr, i) => (i > 0 && dayKey(hr.t) !== dayKey(hours[i - 1].t)
    ? `<line class="day-line" x1="${i * colW}" y1="0" x2="${i * colW}" y2="${h}"/><text class="day-label" x="${i * colW + 4}" y="10">${fmtDay(hr.t)}</text>` : '')).join('');

  const svg = `<svg class="hourly-svg" width="${width}" height="${h}" viewBox="0 0 ${width} ${h}" aria-hidden="true">
    ${dayLines}${bars}<polyline class="t-line" points="${pts}"/>${labels}</svg>`;

  const cards = hours.map((hr) => `<div class="hour ${hr.src === 'EC' ? 'src-ec' : ''}" style="width:${colW}px" title="${esc(hr.text)}">
      <div class="hour-time">${fmtHour(hr.t)}</div>
      ${iconSvg(hr.kind, hr.night, hr.text)}
      <div class="hour-pop">${hr.pop ? hr.pop + '%' : '&nbsp;'}</div>
      <div class="hour-wind small">${esc(hr.dir || '')} ${typeof hr.wind === 'string' && Number.isNaN(+hr.wind) ? esc(hr.wind) : W(hr.wind).replace(/ .*/, '')}</div>
    </div>`).join('');

  el.innerHTML = `<div style="width:${width}px">${svg}<div class="hours">${cards}</div></div>`;
}

/* ---------- 7 day (EC official, or model fallback) ---------- */
function renderDaily() {
  const { ec, om } = state.data;
  const periods = ec?.forecastGroup?.forecasts || [];
  const el = $('#daily-list');

  if (periods.length) {
    const days = [];
    for (const f of periods) {
      const name = en(f.period?.textForecastName) || '';
      const value = en(f.period?.value) || name;
      const isNight = /night/i.test(name) || /night/i.test(value);
      const label = value.replace(/ night$/i, '');
      const last = days[days.length - 1];
      if (isNight && last && !last.night && last.label === label) last.night = f;
      else days.push({ label, day: isNight ? null : f, night: isNight ? f : null });
    }
    const pop = (f) => { const m = (en(f?.cloudPrecip) || en(f?.textSummary) || '').match(/(\d+) percent/g); return m ? Math.max(...m.map((s) => parseInt(s, 10))) : 0; };
    const tempOf = (f, cls) => ecVal(f?.temperatures?.temperature?.find((t) => en(t.class) === cls));

    el.innerHTML = days.slice(0, 7).map((d, i) => {
      const main = d.day || d.night;
      const sum = en(main.abbreviatedForecast?.textSummary);
      const hiT = tempOf(d.day, 'high'), loT = tempOf(d.night, 'low');
      const p = Math.max(pop(d.day), pop(d.night));
      const title = i === 0 ? en(main.period.textForecastName) : d.label;
      return `<details class="day">
        <summary>
          <div class="day-name">${esc(title)}</div>
          ${iconSvg(kindFromText(sum), !d.day, sum)}
          <div class="day-temps"><span class="hi">${hiT != null ? T(hiT) : '&nbsp;'}</span><span class="lo">${loT != null ? T(loT) : ''}</span></div>
          <div class="day-sum small">${esc(sum)}</div>
          <div class="day-pop small">${p ? '💧 ' + p + '%' : '&nbsp;'}</div>
        </summary>
        <div class="day-text">
          ${d.day ? `<p><b>${esc(en(d.day.period.textForecastName))}:</b> ${esc(en(d.day.textSummary))}</p>` : ''}
          ${d.night ? `<p><b>${esc(en(d.night.period.textForecastName))}:</b> ${esc(en(d.night.textSummary))}</p>` : ''}
        </div>
      </details>`;
    }).join('');
    const issued = en(ec.forecastGroup.timestamp);
    $('#forecast-issued').textContent = issued ? `Environment Canada · issued ${fmt(Date.parse(issued), { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'Environment Canada';
    const normals = en(ec.forecastGroup.regionalNormals?.textSummary);
    $('#normals').textContent = normals ? `Normals for today: ${normals}` : '';
  } else if (om) {
    const D = om.daily;
    el.innerHTML = D.time.slice(0, 7).map((t, i) => {
      const w = fromWmo(D.weather_code[i]);
      return `<details class="day"><summary>
        <div class="day-name">${i === 0 ? 'Today' : fmtDay(t * 1000)}</div>
        ${iconSvg(w.kind, false, w.text)}
        <div class="day-temps"><span class="hi">${T(D.temperature_2m_max[i])}</span><span class="lo">${T(D.temperature_2m_min[i])}</span></div>
        <div class="day-sum small">${w.text}</div>
        <div class="day-pop small">${D.precipitation_probability_max[i] ? '💧 ' + D.precipitation_probability_max[i] + '%' : '&nbsp;'}</div>
      </summary><div class="day-text"><p>${w.text}. High ${T(D.temperature_2m_max[i])}, low ${T(D.temperature_2m_min[i])}. Wind up to ${W(D.wind_speed_10m_max[i])}, gusts ${W(D.wind_gusts_10m_max[i])}. Precipitation ${MM(D.precipitation_sum[i])}.</p></div></details>`;
    }).join('');
    $('#forecast-issued').textContent = 'Open-Meteo model forecast';
    $('#normals').textContent = '';
  } else {
    el.innerHTML = '<p class="muted">Forecast unavailable.</p>';
  }
}

/* ---------- 14 day trend ---------- */
function renderExtended() {
  const om = state.data.om;
  const el = $('#extended-list');
  if (!om) { el.innerHTML = '<p class="muted">Extended forecast unavailable.</p>'; return; }
  const D = om.daily;
  const n = Math.min(14, D.time.length);
  const lo = Math.min(...D.temperature_2m_min.slice(0, n)), hi = Math.max(...D.temperature_2m_max.slice(0, n));
  const span = Math.max(hi - lo, 1);
  el.innerHTML = D.time.slice(0, n).map((t, i) => {
    const w = fromWmo(D.weather_code[i]);
    const left = ((D.temperature_2m_min[i] - lo) / span) * 100;
    const right = ((D.temperature_2m_max[i] - lo) / span) * 100;
    const snow = D.snowfall_sum[i] > 0.05, rain = D.rain_sum[i] > 0.05;
    const amt = snow && !rain ? CM(D.snowfall_sum[i]) : D.precipitation_sum[i] > 0.05 ? MM(D.precipitation_sum[i]) : '';
    return `<div class="trend-row">
      <div class="trend-day"><b>${i === 0 ? 'Today' : fmtDay(t * 1000)}</b><span class="muted small">${fmtDate(t * 1000)}</span></div>
      ${iconSvg(w.kind, false, w.text)}
      <div class="trend-pop small">${D.precipitation_probability_max[i] ? D.precipitation_probability_max[i] + '%' : ''}<span class="muted">${amt}</span></div>
      <div class="trend-lo">${T(D.temperature_2m_min[i])}</div>
      <div class="trend-bar"><span style="left:${left}%;right:${100 - right}%"></span></div>
      <div class="trend-hi">${T(D.temperature_2m_max[i])}</div>
    </div>`;
  }).join('');
}

/* ---------- air quality ---------- */
const AQHI_CAT = (v) => (v <= 3 ? ['Low risk', 'aq-low'] : v <= 6 ? ['Moderate risk', 'aq-mod'] : v <= 10 ? ['High risk', 'aq-high'] : ['Very high risk', 'aq-vhigh']);
const USAQI_CAT = (v) => (v <= 50 ? 'Good' : v <= 100 ? 'Moderate' : v <= 150 ? 'Unhealthy for sensitive groups' : v <= 200 ? 'Unhealthy' : v <= 300 ? 'Very unhealthy' : 'Hazardous');

function renderAir() {
  const { aqhi, air } = state.data;
  if (aqhi) {
    const v = Math.max(1, Math.round(aqhi.obs.aqhi));
    const [cat, cls] = AQHI_CAT(v);
    const peak = aqhi.forecast.filter((f) => Date.parse(f.forecast_datetime) < Date.now() + 24 * 3600e3);
    const peakV = peak.length ? Math.max(...peak.map((f) => f.aqhi)) : null;
    const scale = Array.from({ length: 11 }, (_, i) => `<span class="${AQHI_CAT(i + 1)[1]} ${i + 1 === Math.min(v, 11) ? 'on' : ''}">${i === 10 ? '10+' : i + 1}</span>`).join('');
    $('#aqhi').innerHTML = `<div class="aqhi">
        <div class="aqhi-num ${cls}">${v > 10 ? '10+' : v}</div>
        <div><div class="aqhi-cat">${cat}</div>
        <div class="small muted">AQHI at ${esc(aqhi.obs.location_name_en)} (${Math.round(aqhi.obs.dist)} km away) · ${esc(fmtTime(Date.parse(aqhi.obs.observation_datetime)))}</div>
        ${peakV ? `<div class="small">Forecast peak in the next 24 h: <b>${peakV}</b> (${AQHI_CAT(peakV)[0].toLowerCase()})</div>` : ''}</div>
      </div><div class="aqhi-scale" aria-hidden="true">${scale}</div>`;
  } else {
    $('#aqhi').innerHTML = `<p class="muted small">${state.data.aqhiError ? 'Could not reach the AQHI service.' : 'No Environment Canada AQHI station nearby.'}</p>`;
  }

  if (air?.current) {
    const c = air.current;
    const rows = [
      ['US AQI', `${Math.round(c.us_aqi)} <span class="muted small">${USAQI_CAT(c.us_aqi)}</span>`],
      ['PM2.5', `${c.pm2_5?.toFixed(1)} µg/m³`],
      ['PM10', `${c.pm10?.toFixed(1)} µg/m³`],
      ['Ozone', `${Math.round(c.ozone)} µg/m³`],
      ['NO₂', `${Math.round(c.nitrogen_dioxide)} µg/m³`],
      ['SO₂', `${Math.round(c.sulphur_dioxide)} µg/m³`],
    ];
    $('#aq-details').innerHTML = `<dl class="details compact">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
      <p class="source">AQHI: Environment Canada. Pollutants: Open-Meteo (CAMS model).</p>`;
  } else {
    $('#aq-details').innerHTML = '';
  }
}

/* ---------- sun & moon ---------- */
function moonPhase(date = new Date()) {
  const synodic = 29.530588853;
  const ref = Date.UTC(2000, 0, 6, 18, 14);
  const age = ((((date - ref) / 86400000) % synodic) + synodic) % synodic;
  const frac = age / synodic;
  const illum = (1 - Math.cos(2 * Math.PI * frac)) / 2;
  const near = (x) => Math.abs(frac - x) < 0.034; // about one day either side
  const name = near(0) || near(1) ? 'New moon' : near(0.25) ? 'First quarter' : near(0.5) ? 'Full moon' : near(0.75) ? 'Last quarter'
    : frac < 0.25 ? 'Waxing crescent' : frac < 0.5 ? 'Waxing gibbous' : frac < 0.75 ? 'Waning gibbous' : 'Waning crescent';
  return { frac, illum, age, name };
}

function moonSvg(frac) {
  // Lit portion drawn as two arcs: outer limb plus terminator ellipse.
  const r = 26, c = 32;
  const waxing = frac < 0.5;
  const k = Math.cos(2 * Math.PI * frac); // 1 new → -1 full
  const rx = Math.abs(k) * r;
  const sweepOuter = waxing ? 1 : 0;
  const sweepTerm = (k > 0) === waxing ? 0 : 1;
  const d = `M${c} ${c - r} A${r} ${r} 0 0 ${sweepOuter} ${c} ${c + r} A${rx} ${r} 0 0 ${sweepTerm} ${c} ${c - r}z`;
  return `<svg class="moon-svg" viewBox="0 0 64 64" aria-hidden="true"><circle cx="${c}" cy="${c}" r="${r}" class="moon-dark"/><path d="${d}" class="moon-lit"/></svg>`;
}

function renderSun() {
  const om = state.data.om;
  if (!om) { $('#sunmoon').innerHTML = ''; return; }
  const D = om.daily;
  const rise = D.sunrise[0] * 1000, set = D.sunset[0] * 1000, now = Date.now();
  const len = D.daylight_duration[0], diff = (D.daylight_duration[1] - len) / 60;
  const pct = Math.min(1, Math.max(0, (now - rise) / (set - rise)));
  const ang = Math.PI * (1 - pct);
  const sx = 100 + Math.cos(ang) * 80, sy = 90 - Math.sin(ang) * 70;
  const up = now > rise && now < set;
  const m = moonPhase();
  $('#sunmoon').innerHTML = `
    <svg class="sun-arc" viewBox="0 0 200 105" aria-hidden="true">
      <path d="M20 90 A80 70 0 0 1 180 90" class="arc"/>
      <line x1="10" y1="90" x2="190" y2="90" class="horizon"/>
      ${up ? `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="7" class="sun-dot"/>` : ''}
    </svg>
    <div class="sun-times"><div><span class="muted small">Sunrise</span><b>${fmtTime(rise)}</b></div>
      <div><span class="muted small">Daylight</span><b>${Math.floor(len / 3600)}h ${Math.round((len % 3600) / 60)}m</b><span class="small muted">${diff >= 0 ? '+' : '−'}${Math.abs(diff).toFixed(1)} min tomorrow</span></div>
      <div><span class="muted small">Sunset</span><b>${fmtTime(set)}</b></div></div>
    <div class="moon">${moonSvg(m.frac)}<div><b>${m.name}</b><div class="small muted">${Math.round(m.illum * 100)}% illuminated · day ${Math.floor(m.age)} of 29.5</div></div></div>`;
}

/* ---------- model comparison ---------- */
const MODEL_COLORS = ['#e4572e', '#2e86de', '#8e44ad', '#17a589', '#d4a017'];

function renderModels() {
  const md = state.data.models;
  const el = $('#models-chart');
  if (!md?.daily) { el.innerHTML = `<p class="muted small">${state.data.modelsError ? 'Model comparison unavailable.' : ''}</p>`; $('#models-legend').innerHTML = ''; return; }
  const D = md.daily, n = D.time.length;
  const conv = (v) => (v == null ? null : imp() ? v * 9 / 5 + 32 : v);
  const series = MODELS.map((m, i) => ({ ...m, color: MODEL_COLORS[i], vals: (D[`temperature_2m_max_${m.id}`] || []).map(conv) }))
    .filter((s) => s.vals.some((v) => v != null));
  const all = series.flatMap((s) => s.vals).filter((v) => v != null);
  if (!all.length) { el.innerHTML = ''; return; }
  const lo = Math.floor(Math.min(...all)) - 1, hi = Math.ceil(Math.max(...all)) + 1;
  const W_ = 720, H_ = 240, pl = 36, pr = 12, pt = 12, pb = 28;
  const x = (i) => pl + (i / (n - 1)) * (W_ - pl - pr);
  const y = (v) => pt + (1 - (v - lo) / (hi - lo)) * (H_ - pt - pb);
  const step = Math.max(1, Math.ceil((hi - lo) / 5));
  let grid = '';
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    grid += `<line class="grid" x1="${pl}" x2="${W_ - pr}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${v}°</text>`;
  }
  const xl = D.time.map((t, i) => `<text class="axis" x="${x(i)}" y="${H_ - 8}" text-anchor="middle">${i === 0 ? 'Today' : fmtDay(t * 1000)}</text>`).join('');
  const lines = series.map((s) => {
    let d = '', pen = false;
    s.vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; });
    const dots = s.vals.map((v, i) => (v == null ? '' : `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3" fill="${s.color}"><title>${esc(s.name)}: ${Math.round(v)}°</title></circle>`)).join('');
    return `<path d="${d}" stroke="${s.color}" class="mline"/>${dots}`;
  }).join('');
  el.innerHTML = `<svg viewBox="0 0 ${W_} ${H_}" class="models-svg" role="img" aria-label="Daily high temperature by model">${grid}${xl}${lines}</svg>`;
  $('#models-legend').innerHTML = series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('');
}

/* ---------- recents ---------- */
function rememberRecent(loc) {
  const list = store.get('wf.recents', []).filter((r) => !(Math.abs(r.lat - loc.lat) < 0.01 && Math.abs(r.lon - loc.lon) < 0.01));
  list.unshift({ lat: loc.lat, lon: loc.lon, name: loc.name, sub: loc.sub || '' });
  store.set('wf.recents', list.slice(0, 6));
}

function renderRecents() {
  const list = store.get('wf.recents', []);
  $('#recents').innerHTML = list.map((r, i) => `<span class="chip ${i === 0 ? 'active' : ''}">
    <button data-i="${i}" class="chip-go">${esc(r.name)}</button>${i ? `<button data-x="${i}" class="chip-x" aria-label="Remove ${esc(r.name)}">×</button>` : ''}</span>`).join('');
}

$('#recents').addEventListener('click', (e) => {
  const list = store.get('wf.recents', []);
  const go = e.target.closest('[data-i]'), x = e.target.closest('[data-x]');
  if (go) load(list[+go.dataset.i]);
  if (x) { list.splice(+x.dataset.x, 1); store.set('wf.recents', list); renderRecents(); }
});

/* ---------- search ---------- */
const input = $('#search'), results = $('#search-results');
let searchTimer, searchItems = [], activeIdx = -1;

function closeResults() { results.hidden = true; input.setAttribute('aria-expanded', 'false'); activeIdx = -1; }

input.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = input.value.trim();
  if (q.length < 2) { closeResults(); return; }
  searchTimer = setTimeout(async () => {
    try {
      searchItems = await geocode(q);
      if (input.value.trim() !== q) return;
      results.innerHTML = searchItems.length
        ? searchItems.map((r, i) => `<li role="option" data-i="${i}"><b>${esc(r.name)}</b> <span class="muted">${esc([r.admin1, r.country].filter(Boolean).join(', '))}</span></li>`).join('')
        : '<li class="muted">No matches</li>';
      results.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      activeIdx = -1;
    } catch { toast('Search is unavailable right now.'); }
  }, 250);
});

function pick(i) {
  const r = searchItems[i];
  if (!r) return;
  input.value = '';
  closeResults();
  load({ lat: r.latitude, lon: r.longitude, name: r.name, sub: [r.admin1, r.country].filter(Boolean).join(', ') });
}

results.addEventListener('mousedown', (e) => { const li = e.target.closest('[data-i]'); if (li) { e.preventDefault(); pick(+li.dataset.i); } });
input.addEventListener('keydown', (e) => {
  const lis = [...results.querySelectorAll('[data-i]')];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!lis.length) return;
    e.preventDefault();
    activeIdx = (activeIdx + (e.key === 'ArrowDown' ? 1 : -1) + lis.length) % lis.length;
    lis.forEach((li, i) => li.classList.toggle('active', i === activeIdx));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    pick(activeIdx >= 0 ? activeIdx : 0);
  } else if (e.key === 'Escape') closeResults();
});
input.addEventListener('blur', () => setTimeout(closeResults, 150));

/* ---------- geolocation ---------- */
$('#locate').addEventListener('click', () => {
  if (!navigator.geolocation) { toast('Location is not available in this browser.'); return; }
  navigator.geolocation.getCurrentPosition(async (pos) => {
    const { latitude: lat, longitude: lon } = pos.coords;
    const site = await nearestEcSite(lat, lon).catch(() => null);
    const name = site && site.dist < 25 ? site.name : 'My location';
    load({ lat, lon, name, sub: `${lat.toFixed(2)}, ${lon.toFixed(2)}` });
  }, () => toast('Could not get your location.'), { timeout: 10000, maximumAge: 600000 });
});

/* ---------- units ---------- */
function syncUnitButtons() {
  document.querySelectorAll('[data-unit]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.unit === state.units)));
}
document.querySelectorAll('[data-unit]').forEach((b) => b.addEventListener('click', () => {
  state.units = b.dataset.unit;
  store.set('wf.units', state.units);
  syncUnitButtons();
  renderAll();
}));

/* ---------- boot ---------- */
syncUnitButtons();
const params = new URLSearchParams(location.search);
const pLat = num(params.get('lat')), pLon = num(params.get('lon'));
const initial = pLat !== null && pLon !== null
  ? { lat: pLat, lon: pLon, name: params.get('name') || 'Selected location', sub: params.get('sub') || '' }
  : store.get('wf.recents', [])[0] || DEFAULT_LOC;
load(initial);
