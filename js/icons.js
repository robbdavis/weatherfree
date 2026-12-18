// Original SVG weather icons, built from simple shapes.

const CLOUD = 'M14 46a10 10 0 0 1 2-19.8a14 14 0 0 1 26.5-3.5a11 11 0 0 1 5.5 23.3z';

const sun = (cx, cy, r) => {
  let rays = '';
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const x1 = cx + Math.cos(a) * (r + 3), y1 = cy + Math.sin(a) * (r + 3);
    const x2 = cx + Math.cos(a) * (r + 8), y2 = cy + Math.sin(a) * (r + 8);
    rays += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
  }
  return `<g class="i-sun"><circle cx="${cx}" cy="${cy}" r="${r}"/><g class="i-rays">${rays}</g></g>`;
};

const moon = (cx, cy, r) =>
  `<path class="i-moon" d="M${cx + r * 0.3} ${cy - r}a${r} ${r} 0 1 0 ${r * 0.7} ${r * 1.55}a${r * 0.8} ${r * 0.8} 0 0 1 -${r * 0.7} -${r * 1.55}z"/>`;

const cloud = (dx = 0, dy = 0, s = 1, cls = 'i-cloud') =>
  `<path class="${cls}" transform="translate(${dx} ${dy}) scale(${s})" d="${CLOUD}"/>`;

const drops = (n = 3, cls = 'i-drop') => {
  const xs = n === 2 ? [24, 38] : [20, 31, 42];
  return xs.map((x) => `<path class="${cls}" d="M${x} 50l-3 7a3 3 0 0 0 6 0z"/>`).join('');
};

const flake = (x, y) =>
  `<g class="i-flake" transform="translate(${x} ${y})"><line x1="-4" y1="0" x2="4" y2="0"/><line x1="-2" y1="-3.5" x2="2" y2="3.5"/><line x1="-2" y1="3.5" x2="2" y2="-3.5"/></g>`;

const flakes = (xs = [20, 32, 44]) => xs.map((x, i) => flake(x, 54 + (i % 2) * 4)).join('');
const bolt = `<path class="i-bolt" d="M33 44l-7 11h6l-3 8l10-13h-6l3-6z"/>`;
const fog = `<g class="i-fog"><line x1="12" y1="50" x2="50" y2="50"/><line x1="18" y1="56" x2="54" y2="56"/></g>`;

const celestial = (night, cx, cy, r) => (night ? moon(cx, cy, r) : sun(cx, cy, r));

/** kind: clear | partly | mostlycloudy | cloudy | rain | showers | drizzle | snow | flurries | mix | freezing | thunder | fog */
export function iconSvg(kind, night = false, label = '') {
  let body;
  switch (kind) {
    case 'clear': body = celestial(night, 32, 32, 12); break;
    case 'partly': body = celestial(night, 24, 22, 9) + cloud(6, 6, 0.85); break;
    case 'mostlycloudy': body = celestial(night, 20, 18, 7) + cloud(2, 2, 0.95); break;
    case 'cloudy': body = cloud(-6, -6, 0.7, 'i-cloud2') + cloud(2, 0, 0.95); break;
    case 'rain': body = cloud(0, -6) + drops(3); break;
    case 'drizzle': body = cloud(0, -6) + drops(2); break;
    case 'showers': body = celestial(night, 20, 16, 7) + cloud(2, -6, 0.95) + drops(2); break;
    case 'snow': body = cloud(0, -8) + flakes(); break;
    case 'flurries': body = celestial(night, 20, 16, 7) + cloud(2, -8, 0.95) + flakes([24, 40]); break;
    case 'mix': body = cloud(0, -8) + `<path class="i-drop" d="M22 50l-3 7a3 3 0 0 0 6 0z"/>` + flake(40, 54); break;
    case 'freezing': body = cloud(0, -8) + drops(2, 'i-drop i-ice') + flake(31, 58); break;
    case 'thunder': body = cloud(0, -8) + bolt; break;
    case 'fog': body = cloud(0, -8) + fog; break;
    default: body = cloud(0, 0);
  }
  return `<svg class="wx-icon" viewBox="0 0 64 64" role="img" aria-label="${label || kind}">${body}</svg>`;
}

/** Map Environment Canada condition text to an icon kind. */
export function kindFromText(text = '') {
  const t = text.toLowerCase();
  if (!t) return 'cloudy';
  if (/thunder/.test(t)) return 'thunder';
  if (/freezing|ice pellet/.test(t)) return 'freezing';
  const snow = /snow|flurr|blizzard/.test(t), rain = /rain|shower|drizzle/.test(t);
  if (snow && rain) return 'mix';
  if (snow) return /chance|few|periods of light|flurr/.test(t) && /sun|cloud|chance|few/.test(t) ? 'flurries' : 'snow';
  if (/drizzle/.test(t) && !/rain/.test(t)) return 'drizzle';
  if (rain) return /chance|few|showers/.test(t) ? 'showers' : 'rain';
  if (/fog|mist|haze|smoke/.test(t)) return 'fog';
  if (/mainly cloudy|mostly cloudy|increasing cloud/.test(t)) return 'mostlycloudy';
  if (/partly|mainly sunny|mainly clear|mix of sun|few clouds|clearing/.test(t)) return 'partly';
  if (/cloud|overcast/.test(t)) return 'cloudy';
  if (/sun|clear/.test(t)) return 'clear';
  return 'cloudy';
}

const WMO = {
  0: ['clear', 'Clear'], 1: ['partly', 'Mainly clear'], 2: ['partly', 'Partly cloudy'], 3: ['cloudy', 'Cloudy'],
  45: ['fog', 'Fog'], 48: ['fog', 'Freezing fog'],
  51: ['drizzle', 'Light drizzle'], 53: ['drizzle', 'Drizzle'], 55: ['drizzle', 'Heavy drizzle'],
  56: ['freezing', 'Freezing drizzle'], 57: ['freezing', 'Freezing drizzle'],
  61: ['rain', 'Light rain'], 63: ['rain', 'Rain'], 65: ['rain', 'Heavy rain'],
  66: ['freezing', 'Freezing rain'], 67: ['freezing', 'Freezing rain'],
  71: ['snow', 'Light snow'], 73: ['snow', 'Snow'], 75: ['snow', 'Heavy snow'], 77: ['snow', 'Snow grains'],
  80: ['showers', 'Showers'], 81: ['showers', 'Showers'], 82: ['rain', 'Heavy showers'],
  85: ['flurries', 'Flurries'], 86: ['snow', 'Snow showers'],
  95: ['thunder', 'Thunderstorm'], 96: ['thunder', 'Thunderstorm, hail'], 99: ['thunder', 'Thunderstorm, hail'],
};

export function fromWmo(code) {
  const [kind, text] = WMO[code] || ['cloudy', 'Cloudy'];
  return { kind, text };
}
