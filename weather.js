// Weather for your city from Open-Meteo (free, no key). Only the city's name and coordinates leave your computer.
import { read, write } from './store.js';
import { readLife } from './life.js';

const CODES = [[0, 'Clear'], [1, 'Mostly clear'], [2, 'Partly cloudy'], [3, 'Cloudy'], [45, 'Fog'], [51, 'Drizzle'], [61, 'Rain'], [63, 'Rain'], [65, 'Heavy rain'],
  [71, 'Snow'], [80, 'Showers'], [82, 'Heavy showers'], [85, 'Snow showers'], [95, 'Thunderstorm'], [96, 'Thunderstorm']];
const label = c => [...CODES].reverse().find(([k]) => c >= k)?.[1] ?? 'Weather';

// Turns "Lisbon" or "Austin, Texas" into coordinates once, then remembers them.
async function locate(city) {
  const saved = read('place.json', null);
  if (saved?.query === city) return saved;
  const [name, ...rest] = city.split(',').map(x => x.trim());
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name, count: '10', language: 'en', format: 'json' })}`);
  const { results = [] } = await r.json();
  const hint = rest.join(' ').toLowerCase();
  const hit = results.find(x => hint && `${x.admin1 ?? ''} ${x.country ?? ''} ${x.country_code ?? ''}`.toLowerCase().includes(hint)) ?? results[0];
  if (!hit) throw new Error(`No place called “${city}”. Try the nearest big city.`);
  const place = { query: city, name: hit.name, lat: hit.latitude, lon: hit.longitude };
  write('place.json', place);
  return place;
}

export async function syncWeather() {
  const city = readLife().person.city?.trim();
  if (!city) return;
  const place = await locate(city);
  const q = new URLSearchParams({ latitude: place.lat, longitude: place.lon, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'auto', forecast_days: '2',
    current: 'temperature_2m,apparent_temperature,weather_code,precipitation,relative_humidity_2m', hourly: 'precipitation_probability,uv_index',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset' });
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
  if (!r.ok) throw new Error(`Weather ${r.status}`);
  const j = await r.json(), d = j.daily, c = j.current;
  // Hours later today with a real chance of rain, for "take an umbrella" and the evening walk.
  const now = new Date().getHours();
  const rainHours = j.hourly.time.map((t, k) => [t, j.hourly.precipitation_probability[k]]).filter(([t, p]) => t.startsWith(d.time[0]) && +t.slice(11, 13) >= now && p >= 50).map(([t]) => t.slice(11, 16));
  write('weather.json', {
    at: new Date().toISOString(), place: place.name,
    now: { temp: c.temperature_2m, feels: c.apparent_temperature, humidity: c.relative_humidity_2m, text: label(c.weather_code), code: c.weather_code },
    today: { hi: d.temperature_2m_max[0], lo: d.temperature_2m_min[0], rain: d.precipitation_probability_max[0], uv: d.uv_index_max[0], sunrise: d.sunrise[0].slice(11), sunset: d.sunset[0].slice(11), rainHours },
    tomorrow: { hi: d.temperature_2m_max[1], lo: d.temperature_2m_min[1], rain: d.precipitation_probability_max[1] },
  });
}
export const readWeather = () => read('weather.json', null);
export function weatherLine(w = readWeather()) {
  if (!w) return readLife().person.city ? 'I don’t have the weather yet.' : 'Add your city in Settings and I’ll check the weather.';
  const t = w.today;
  return `${w.place}: ${Math.round(w.now.temp)}°, ${w.now.text.toLowerCase()}. Today ${Math.round(t.lo)}–${Math.round(t.hi)}°, ${t.rain}% chance of rain${t.rainHours.length ? ` (most likely from ${t.rainHours[0]})` : ''}. Tomorrow ${Math.round(w.tomorrow.lo)}–${Math.round(w.tomorrow.hi)}°, ${w.tomorrow.rain}% rain.`;
}
