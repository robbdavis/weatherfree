// Interactive map: Environment Canada GeoMet WMS layers on a Leaflet basemap.
/* global L */

const GEOMET = 'https://geo.weather.gc.ca/geomet';

const LAYERS = {
  radar: { label: 'Radar (rain)', layer: 'RADAR_1KM_RRAI', animate: true, opacity: 0.8 },
  radarSnow: { label: 'Radar (snow)', layer: 'RADAR_1KM_RSNO', animate: true, opacity: 0.8 },
  satellite: { label: 'Satellite', layer: (lon) => (lon < -100 ? 'GOES-West_1km_DayVis-NightIR' : 'GOES-East_1km_DayVis-NightIR'), animate: true, opacity: 0.85 },
  temp: { label: 'Temperature (HRDPS)', layer: 'HRDPS.CONTINENTAL_TT', opacity: 0.6 },
  precip: { label: 'Precipitation (HRDPS)', layer: 'HRDPS.CONTINENTAL_PR', opacity: 0.7 },
  lightning: { label: 'Lightning', layer: 'Lightning_2.5km_Density', opacity: 0.9 },
};

function parseTimeDim(xml) {
  const m = xml.match(/<Dimension[^>]*name="time"[^>]*>([^<]+)<\/Dimension>/);
  if (!m) return [];
  const val = m[1].trim();
  if (val.includes(',')) return val.split(',');
  const [start, end, step] = val.split('/');
  const sm = (step || '').match(/PT(\d+)M/);
  if (!sm) return [end || start];
  const stepMs = +sm[1] * 60e3;
  const out = [];
  for (let t = Date.parse(start); t <= Date.parse(end); t += stepMs) out.push(new Date(t).toISOString().replace('.000Z', 'Z'));
  return out;
}

async function getTimes(layer) {
  const r = await fetch(`${GEOMET}?service=WMS&version=1.3.0&request=GetCapabilities&layer=${layer}`);
  return parseTimeDim(await r.text());
}

export function createMap(el, ui) {
  const map = L.map(el, { zoomControl: true, attributionControl: true }).setView([56, -96], 4);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18, className: 'basemap',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors | Weather: Environment and Climate Change Canada',
  }).addTo(map);

  const alertsLayer = L.tileLayer.wms(GEOMET, {
    layers: 'Current-Alerts', format: 'image/png', transparent: true, version: '1.3.0', opacity: 0.55, zIndex: 5,
  });
  const marker = L.circleMarker([0, 0], { radius: 7, color: '#fff', weight: 2, fillColor: '#e4572e', fillOpacity: 1 });

  let current = 'radar';
  let frames = [];
  let frameIdx = 0;
  let timer = null;
  let center = { lat: 56, lon: -96 };
  let loadToken = 0;

  function clearFrames() {
    stop();
    frames.forEach((f) => map.removeLayer(f.layer));
    frames = [];
  }

  function showFrame(i) {
    if (!frames.length) return;
    frameIdx = (i + frames.length) % frames.length;
    frames.forEach((f, j) => f.layer.setOpacity(j === frameIdx ? f.opacity : 0));
    const f = frames[frameIdx];
    ui.time.textContent = f.time
      ? new Date(f.time).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
      : 'Latest';
    ui.slider.value = frameIdx;
  }

  function play() {
    if (frames.length < 2) return;
    stop();
    ui.play.textContent = '❚❚';
    ui.play.setAttribute('aria-label', 'Pause animation');
    timer = setInterval(() => showFrame(frameIdx + 1 === frames.length ? 0 : frameIdx + 1), 600);
  }
  function stop() {
    clearInterval(timer);
    timer = null;
    ui.play.textContent = '▶';
    ui.play.setAttribute('aria-label', 'Play animation');
  }

  async function setLayer(key) {
    current = key;
    const cfg = LAYERS[key];
    const token = ++loadToken;
    clearFrames();
    const layerName = typeof cfg.layer === 'function' ? cfg.layer(center.lon) : cfg.layer;
    ui.legend.src = `${GEOMET}?service=WMS&version=1.3.0&request=GetLegendGraphic&sld_version=1.1.0&layer=${layerName}&format=image/png&lang=en`;
    ui.legend.alt = `${cfg.label} legend`;

    let times = [null];
    if (cfg.animate) {
      try {
        const all = await getTimes(layerName);
        times = all.slice(-12);
        if (!times.length) times = [null];
      } catch { times = [null]; }
    }
    if (token !== loadToken) return;

    frames = times.map((time) => {
      const opts = { layers: layerName, format: 'image/png', transparent: true, version: '1.3.0', opacity: 0, zIndex: 3 };
      if (time) opts.time = time;
      const layer = L.tileLayer.wms(GEOMET, opts).addTo(map);
      return { layer, time, opacity: cfg.opacity };
    });
    ui.slider.max = Math.max(0, frames.length - 1);
    ui.controls.hidden = frames.length < 2;
    showFrame(frames.length - 1);
  }

  ui.select.innerHTML = Object.entries(LAYERS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
  ui.select.addEventListener('change', () => setLayer(ui.select.value));
  ui.play.addEventListener('click', () => (timer ? stop() : play()));
  ui.slider.addEventListener('input', () => { stop(); showFrame(+ui.slider.value); });
  ui.alerts.addEventListener('change', () => (ui.alerts.checked ? alertsLayer.addTo(map) : map.removeLayer(alertsLayer)));

  return {
    setLocation(lat, lon) {
      const lonChanged = Math.sign(center.lon + 100) !== Math.sign(lon + 100);
      center = { lat, lon };
      map.setView([lat, lon], 7);
      marker.setLatLng([lat, lon]).addTo(map);
      if (!frames.length || (current === 'satellite' && lonChanged)) setLayer(current);
    },
    invalidate() { map.invalidateSize(); },
  };
}
