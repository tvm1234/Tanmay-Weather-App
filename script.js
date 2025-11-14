// script.js — autocomplete + weather, with 24-hour sliding window hourly view
// When a search is performed, hourly list shows 24 hours starting from the current
// local hour at the searched city's timezone (e.g. search at 18:30 -> starts at 18:00).

// --- DOM ---
const searchInput = document.getElementById('search-input');
const suggestionsEl = document.getElementById('suggestions');
const searchBtn = document.getElementById('search-btn');

const locationEl = document.getElementById('location');
const dateEl = document.getElementById('date');
const tempEl = document.getElementById('temp');
const iconEl = document.getElementById('icon');
const feelsEl = document.getElementById('feels');
const humidityEl = document.getElementById('humidity');
const windEl = document.getElementById('wind');
const precipEl = document.getElementById('precip');

const dailyEl = document.getElementById('daily');
const hourlyEl = document.getElementById('hourly');
const daySelect = document.getElementById('day-select');

const unitsBtn = document.getElementById('units-btn');
const unitsPanel = document.getElementById('units-panel');
const unitsClose = document.getElementById('units-close');

// Unit selectors
const tempRadios = () => document.querySelector('input[name="temp-unit"]:checked')?.value || 'C';
const windRadios = () => document.querySelector('input[name="wind-unit"]:checked')?.value || 'kmh';
const precRadios = () => document.querySelector('input[name="prec-unit"]:checked')?.value || 'mm';

let lastFetch = { hourly: null, daily: null };
let lastTimezone = 'UTC';
let initialHourlyStartIndex = null; // index in hourly.times for initial 24-hr window

// store last clicked/selected suggestion
let selectedSuggestion = null;

// --- small helpers & conversions ---
function kmhToMph(kmh){ return kmh * 0.621371; }
function mmToIn(mm){ return mm / 25.4; }
function convertTemp(c) { return tempRadios() === 'C' ? c : (c * 9/5) + 32; }
function convertWind(k) { return windRadios() === 'kmh' ? `${Math.round(k)} km/h` : `${Math.round(kmhToMph(k))} mph`; }
function convertPrecip(mm) { return precRadios() === 'mm' ? `${mm.toFixed(1)} mm` : `${mmToIn(mm).toFixed(2)} in`; }

function weatherCodeToEmoji(code){
  if (code === 0) return '☀️';
  if (code === 1) return '🌤️';
  if (code === 2) return '⛅';
  if (code === 3) return '☁️';
  if (code === 45 || code === 48) return '🌫️';
  if (code >= 51 && code <= 55) return '🌦️';
  if (code >= 61 && code <= 65) return '🌧️';
  if (code >= 66 && code <= 67) return '🌨️';
  if (code >= 71 && code <= 75) return '❄️';
  if (code >= 80 && code <= 82) return '🌦️';
  if (code >= 95 && code <= 99) return '⛈️';
  return '🌈';
}

// --- units panel interactions ---
unitsBtn.addEventListener('click', () => unitsPanel.classList.toggle('hidden'));
unitsClose.addEventListener('click', () => unitsPanel.classList.add('hidden'));
document.addEventListener('click', (e) => {
  if (!unitsPanel.contains(e.target) && e.target !== unitsBtn) unitsPanel.classList.add('hidden');
});
document.querySelectorAll('input[name="temp-unit"], input[name="wind-unit"], input[name="prec-unit"]').forEach(el=>{
  el.addEventListener('change', () => renderAllFromCache());
});

// --- autocomplete implementation ---
let suggestToken = 0;   // cancelation token for race conditions
let activeIndex = -1;   // keyboard highlighted index
let currentSuggestions = []; // array of suggestions

function debounce(fn, wait){
  let t;
  return function(...args){ clearTimeout(t); t = setTimeout(()=>fn.apply(this,args), wait); };
}

async function fetchSuggestions(q, token){
  if (!q) return [];
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`;
  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = await res.json();
    if (token !== suggestToken) return []; // outdated
    if (!data?.results) return [];
    return data.results.map(r => ({
      id: `${r.latitude},${r.longitude}`,
      name: r.name,
      admin1: r.admin1 || r.admin2 || '',
      country: r.country || '',
      latitude: r.latitude,
      longitude: r.longitude,
      timezone: r.timezone || 'UTC'
    }));
  } catch (e) {
    console.warn('suggest error', e);
    return [];
  }
}

const debouncedSuggest = debounce(async function(){
  const q = searchInput.value.trim();
  // typing clears selectedSuggestion because the user is editing
  selectedSuggestion = null;
  if (!q) { hideSuggestions(); return; }
  suggestToken++; // bump token to invalidate previous requests
  const token = suggestToken;
  const list = await fetchSuggestions(q, token);
  if (token !== suggestToken) return; // stale
  currentSuggestions = list;
  activeIndex = -1;
  renderSuggestions(list);
}, 300);

function renderSuggestions(list){
  if (!list.length) { hideSuggestions(); return; }
  suggestionsEl.innerHTML = '';
  list.forEach((s, i) => {
    const li = document.createElement('li');
    li.setAttribute('role','option');
    li.id = 'sugg-' + i;
    li.dataset.index = i;
    li.innerHTML = `<div><strong>${escapeHtml(s.name)}</strong> <span class="sub">${escapeHtml(s.admin1 || s.country || '')}</span></div><div class="sub">${escapeHtml(s.country||'')}</div>`;
    li.addEventListener('click', () => selectSuggestion(i));
    li.addEventListener('mousemove', () => {
      setActiveIndex(i);
    });
    suggestionsEl.appendChild(li);
  });
  suggestionsEl.classList.remove('hidden');
}

// utility to escape HTML (prevent XSS if API contains odd text)
function escapeHtml(str){ return String(str||'').replace(/[&<>"']/g, (m)=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m])); }

function hideSuggestions(){ suggestionsEl.classList.add('hidden'); suggestionsEl.innerHTML=''; currentSuggestions=[]; activeIndex=-1; }

function setActiveIndex(idx){
  const items = suggestionsEl.querySelectorAll('li');
  items.forEach(it => it.setAttribute('aria-selected','false'));
  if (idx < 0 || idx >= items.length) { activeIndex = -1; return; }
  items[idx].setAttribute('aria-selected','true');
  items[idx].scrollIntoView({ block:'nearest' });
  activeIndex = idx;
}

function selectSuggestion(i){
  if (!currentSuggestions[i]) return;
  const s = currentSuggestions[i];
  // set the input to a friendly display string
  const display = s.name + (s.admin1 ? ', ' + s.admin1 : '') + (s.country ? ', ' + s.country : '');
  searchInput.value = display;
  // store the selected suggestion so hitting Search uses it
  selectedSuggestion = s;
  hideSuggestions();
  // run search using the chosen coordinates and timezone directly (faster & accurate)
  performSearchWithCoords(s.latitude, s.longitude, s.timezone, s.name, s.country, {open24hrWindow:true});
}

// keyboard behavior: ArrowUp/Down to move, Enter to select, Escape to close
searchInput.addEventListener('keydown', (e) => {
  const items = suggestionsEl.querySelectorAll('li');

  if (e.key === 'ArrowDown') {
    if (items.length === 0) return;
    e.preventDefault();
    setActiveIndex((activeIndex + 1) % items.length);
  } else if (e.key === 'ArrowUp') {
    if (items.length === 0) return;
    e.preventDefault();
    setActiveIndex((activeIndex - 1 + items.length) % items.length);
  } else if (e.key === 'Enter') {
    // If suggestion list is visible...
    if (!suggestionsEl.classList.contains('hidden') && currentSuggestions.length > 0) {
      e.preventDefault();
      // If an item is highlighted, choose it. Otherwise choose the first suggestion.
      const indexToSelect = (activeIndex >= 0) ? activeIndex : 0;
      selectSuggestion(indexToSelect);
      return;
    }
    // no suggestions showing — just run search
    e.preventDefault();
    onSearch({open24hrWindow:true});
  } else if (e.key === 'Escape') {
    hideSuggestions();
  }
});

// show suggestions on input (debounced)
searchInput.addEventListener('input', () => {
  debouncedSuggest();
});

// click outside to hide suggestions
document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-wrap')) hideSuggestions();
});

// clicking search button runs normal search (geocoding+weather)
// also hide suggestions and prefer selectedSuggestion or top suggestion
searchBtn.addEventListener('click', () => {
  // If suggestions visible but user didn't click, try to use first suggestion
  if (!suggestionsEl.classList.contains('hidden') && currentSuggestions.length > 0 && !selectedSuggestion) {
    // mark and use the first suggestion
    selectedSuggestion = currentSuggestions[0];
  }
  hideSuggestions();
  onSearch({open24hrWindow:true});
});

// --- main search & weather logic (with selectedSuggestion check) ---
async function onSearch(options = {open24hrWindow:false}){
  const q = searchInput.value.trim();
  if (!q) { alert('Please enter a city or place name'); return; }

  // If user previously clicked a suggestion and the input matches that suggestion display, use it
  if (selectedSuggestion) {
    // build display string same as selectSuggestion() did
    const display = selectedSuggestion.name + (selectedSuggestion.admin1 ? ', ' + selectedSuggestion.admin1 : '') + (selectedSuggestion.country ? ', ' + selectedSuggestion.country : '');
    if (display.toLowerCase() === q.toLowerCase() || q.toLowerCase().startsWith(selectedSuggestion.name.toLowerCase())) {
      // use stored coords/timezone and avoid geocoding
      performSearchWithCoords(selectedSuggestion.latitude, selectedSuggestion.longitude, selectedSuggestion.timezone, selectedSuggestion.name, selectedSuggestion.country, options);
      return;
    } else {
      // user edited the input after selection — drop the saved suggestion
      selectedSuggestion = null;
    }
  }

  // If there is an exact match in currentSuggestions, prefer that
  const chosen = currentSuggestions.find(s => {
    const display = s.name + (s.admin1 ? ', ' + s.admin1 : '') + (s.country ? ', ' + s.country : '');
    return display.toLowerCase() === q.toLowerCase();
  });
  if (chosen) {
    performSearchWithCoords(chosen.latitude, chosen.longitude, chosen.timezone, chosen.name, chosen.country, options);
    return;
  }

  // fallback: geocode the typed query
  try {
    const geo = await geocode(q);
    if (!geo) { alert('Location not found'); return; }
    const tz = geo.timezone || 'UTC';
    performSearchWithCoords(geo.latitude, geo.longitude, tz, geo.name, geo.country, options);
  } catch (err) {
    console.error(err);
    alert('Error during search');
  }
}

/**
 * performSearchWithCoords(lat, lon, timezone, placeName, country, options)
 * options.open24hrWindow (boolean) -> if true, after fetching weather the UI will show a 24-hour sliding window
 *    starting from the current local hour at the city's timezone. When false, default daily/hourly behavior.
 */
async function performSearchWithCoords(lat, lon, timezone, placeName, country, options = {open24hrWindow:false}){
  lastTimezone = timezone || 'UTC';
  locationEl.textContent = `${placeName}${country ? ', ' + country : ''}`;

  // format current date in that timezone robustly
  try {
    const now = new Date();
    const fmt = new Intl.DateTimeFormat(undefined, { timeZone: lastTimezone, weekday: 'long', month: 'short', day: 'numeric' });
    dateEl.textContent = fmt.format(now);
  } catch (e) {
    dateEl.textContent = new Date().toLocaleDateString(undefined, { weekday:'long', month:'short', day:'numeric' });
  }

  try {
    const weather = await fetchWeather(lat, lon, lastTimezone);
    lastFetch = weather;

    if (options.open24hrWindow) {
      // compute the appropriate start index (nearest past hour in city's timezone)
      initialHourlyStartIndex = computeStartIndexForNowInTimezone(lastFetch.hourly.times, lastTimezone);
      // render day select & daily pills as usual, but render hourly 24-hour window
      renderDaySelectAndDaily();
      renderHourly24FromIndex(initialHourlyStartIndex);
    } else {
      // default behavior
      renderAllFromCache();
    }
  } catch (e) {
    console.error(e);
    alert('Could not fetch weather for selected location');
  }
}

// --- helpers to compute timezone-local "now" hour and find matching index ---
// returns index in hourly.times for the hour to start (floor to current hour in timezone)
function computeStartIndexForNowInTimezone(hourlyTimesArray, tz) {
  // Build a localized ISO-like string for now in that timezone reliably
  // Use formatToParts to get numeric components
  const now = new Date();
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false
    }).formatToParts(now);

    // collect parts
    const map = {};
    parts.forEach(p => { if (p.type !== 'literal') map[p.type] = p.value; });
    const y = map.year, m = map.month, d = map.day, h = map.hour;
    // Create the target string yyyy-mm-ddThh:00:00 (hours already 2-digit)
    const targetPrefix = `${y}-${m}-${d}T${h.padStart(2,'0')}:00`;
    // find exact match first
    for (let i = 0; i < hourlyTimesArray.length; i++) {
      if (hourlyTimesArray[i].startsWith(targetPrefix)) return i;
    }
    // if exact hour not found, fallback: find first hourly index >= now (approx)
    const nowUtc = new Date().toISOString();
    for (let i = 0; i < hourlyTimesArray.length; i++) {
      if (hourlyTimesArray[i] >= nowUtc) return i;
    }
    // final fallback to 0
    return 0;
  } catch (e) {
    // On error, fallback to matching current local ISO hour
    const nowLocal = new Date();
    const prefix = nowLocal.toISOString().slice(0,13) + ':00';
    for (let i = 0; i < hourlyTimesArray.length; i++) {
      if (hourlyTimesArray[i].startsWith(prefix)) return i;
    }
    return 0;
  }
}

// Render daySelect & daily pills (used both by renderAllFromCache and performSearchWithCoords)
function renderDaySelectAndDaily(){
  if (!lastFetch || !lastFetch.hourly) return;
  const hourly = lastFetch.hourly;
  const times = hourly.times.map(t => new Date(t));

  // group indices by yyyy-mm-dd
  const dayMap = {};
  for (let i = 0; i < times.length; i++){
    const key = times[i].toISOString().slice(0,10);
    if (!dayMap[key]) dayMap[key] = [];
    dayMap[key].push(i);
  }
  const keys = Object.keys(dayMap).sort();

  // populate day-select
  daySelect.innerHTML = '';
  keys.forEach(k => {
    const opt = document.createElement('option');
    let label;
    try {
      const d = new Date(k + 'T00:00:00');
      label = d.toLocaleDateString(undefined, { timeZone: lastTimezone, weekday: 'long', month: 'short', day: 'numeric' });
    } catch(e) {
      label = new Date(k + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
    }
    opt.value = k;
    opt.textContent = label;
    daySelect.appendChild(opt);
  });

  // choose today's date in that timezone if available
  let todayYMD;
  try {
    todayYMD = new Date().toLocaleDateString('en-CA', { timeZone: lastTimezone });
  } catch (e) {
    todayYMD = new Date().toISOString().slice(0,10);
  }
  if (keys.includes(todayYMD)) daySelect.value = todayYMD;
  else if (keys.length) daySelect.value = keys[0];

  if (!daySelect._handlerAdded) {
    daySelect.addEventListener('change', () => {
      // when user selects a day manually, show the day's default hourly subset (00..12)
      renderHourlyForDay(daySelect.value);
    });
    daySelect._handlerAdded = true;
  }

  // render daily cards
  renderDaily(lastFetch.daily);
}

// Render a 24-hour window starting from given index (index refers to lastFetch.hourly.times)
function renderHourly24FromIndex(startIndex) {
  hourlyEl.innerHTML = '';
  if (!lastFetch || !lastFetch.hourly) return;
  const h = lastFetch.hourly;
  const total = h.times.length;
  if (startIndex === null || startIndex < 0) startIndex = 0;

  // loop startIndex .. startIndex+23
  for (let offset = 0; offset < 24; offset++) {
    const i = startIndex + offset;
    if (i >= total) break; // don't overflow; if data spans less than 24 hours, show what we have
    const dt = new Date(h.times[i]);
    const timeLabel = dt.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const icon = (h.weathercode && h.weathercode[i] !== undefined) ? weatherCodeToEmoji(h.weathercode[i]) : '';
    const row = document.createElement('div');
    row.className = 'hour';
    row.innerHTML = `
      <div class="left">
        <div class="time">${timeLabel}</div>
        <div class="temp">${icon} ${Math.round(convertTemp(h.temperature[i]))}°</div>
      </div>
      <div class="right" style="text-align:right; font-size:13px">
        <div>Feels ${Math.round(convertTemp(h.apparent[i]))}°</div>
        <div>${convertWind(h.wind[i])}</div>
        <div>${convertPrecip(h.precip[i])}</div>
      </div>`;
    hourlyEl.appendChild(row);
  }

  // update main left summary with the startIndex hour
  if (startIndex < total) {
    tempEl.textContent = `${Math.round(convertTemp(h.temperature[startIndex]))}°`;
    feelsEl.textContent = `${Math.round(convertTemp(h.apparent[startIndex]))}°`;
    humidityEl.textContent = `${Math.round(h.humidity[startIndex])}%`;
    windEl.textContent = convertWind(h.wind[startIndex]);
    precipEl.textContent = convertPrecip(h.precip[startIndex]);
    const code = h.weathercode?.[startIndex];
    iconEl.textContent = code !== undefined ? weatherCodeToEmoji(code) : '☀️';
  }
}

// --- previous "per-day" behavior retained for manual day selection ---
// Render everything (day select, daily pills, hourly for selected day)
function renderAllFromCache(){
  if (!lastFetch || !lastFetch.hourly) return;
  // reuse renderDaySelectAndDaily
  renderDaySelectAndDaily();

  // default: show hourly for selected day (00..12)
  renderHourlyForDay(daySelect.value);
}

// daily pills with icon + max/min
function renderDaily(daily){
  dailyEl.innerHTML = '';
  if (!daily || !daily.time) {
    // fallback: build short pills from hourly
    const times = lastFetch.hourly.times.map(t => new Date(t));
    const seen = {};
    for (let i=0;i<times.length;i++){
      const key = times[i].toISOString().slice(0,10);
      if (seen[key]) continue;
      seen[key] = true;
      const label = times[i].toLocaleDateString(undefined, { weekday: 'short' });
      const temp = Math.round(convertTemp(lastFetch.hourly.temperature[i]));
      const pill = document.createElement('div');
      pill.className = 'daily-pill';
      pill.innerHTML = `<div class="day">${label}</div><div style="font-size:20px;margin:8px 0">☀️</div><div class="temps">${temp}°</div>`;
      dailyEl.appendChild(pill);
    }
    return;
  }

  for (let i = 0; i < daily.time.length; i++){
    const d = new Date(daily.time[i]);
    const label = d.toLocaleDateString(undefined, { weekday: 'short' });
    const max = Math.round(convertTemp(daily.temp_max[i]));
    const min = Math.round(convertTemp(daily.temp_min[i]));
    const code = daily.weathercode?.[i];
    const icon = code !== undefined ? weatherCodeToEmoji(code) : '';
    const pill = document.createElement('div');
    pill.className = 'daily-pill';
    pill.innerHTML = `<div class="day">${label}</div><div style="font-size:20px;margin:8px 0">${icon}</div><div class="temps">${max}° / ${min}°</div>`;
    dailyEl.appendChild(pill);
  }
}

// Render hourly entries for a chosen yyyy-mm-dd string (keeps 00..12 behaviour for manual selection)
function renderHourlyForDay(ymd){
  hourlyEl.innerHTML = '';
  if (!lastFetch || !lastFetch.hourly) return;
  const h = lastFetch.hourly;
  const times = h.times.map(t => new Date(t));

  for (let i=0;i<times.length;i++){
    const key = times[i].toISOString().slice(0,10);
    if (key !== ymd) continue;
    const hour = times[i].getHours();
    if (hour < 0 || hour > 12) continue;
    const timeLabel = times[i].toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const icon = h.weathercode && h.weathercode[i] !== undefined ? weatherCodeToEmoji(h.weathercode[i]) : '';
    const row = document.createElement('div');
    row.className = 'hour';
    row.innerHTML = `<div class="left"><div class="time">${timeLabel}</div><div class="temp">${icon} ${Math.round(convertTemp(h.temperature[i]))}°</div></div><div class="right" style="text-align:right;font-size:13px"><div>Feels ${Math.round(convertTemp(h.apparent[i]))}°</div><div>${convertWind(h.wind[i])}</div><div>${convertPrecip(h.precip[i])}</div></div>`;
    hourlyEl.appendChild(row);
  }

  // update left summary for day (first hour)
  const firstIndex = lastFetch.hourly.times.findIndex(t => t.startsWith(ymd));
  if (firstIndex !== -1) {
    tempEl.textContent = `${Math.round(convertTemp(lastFetch.hourly.temperature[firstIndex]))}°`;
    feelsEl.textContent = `${Math.round(convertTemp(lastFetch.hourly.apparent[firstIndex]))}°`;
    humidityEl.textContent = `${Math.round(lastFetch.hourly.humidity[firstIndex])}%`;
    windEl.textContent = convertWind(lastFetch.hourly.wind[firstIndex]);
    precipEl.textContent = convertPrecip(lastFetch.hourly.precip[firstIndex]);
    const code = lastFetch.hourly.weathercode?.[firstIndex];
    iconEl.textContent = code !== undefined ? weatherCodeToEmoji(code) : '☀️';
  }
}

// --- API helpers ---
async function geocode(name){
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=en&format=json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('geocode failed');
  const data = await res.json();
  if (!data?.results?.length) return null;
  return data.results[0];
}

async function fetchWeather(lat, lon, timezone='UTC'){
  const hourlyParams = ['temperature_2m','apparent_temperature','relativehumidity_2m','precipitation','wind_speed_10m','weathercode'].join(',');
  const dailyParams = ['temperature_2m_max','temperature_2m_min','weathercode'].join(',');
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
              `&hourly=${hourlyParams}&daily=${dailyParams}&timezone=${encodeURIComponent(timezone)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('weather fetch failed');
  const json = await res.json();
  return {
    hourly: {
      times: json.hourly.time,
      temperature: json.hourly.temperature_2m,
      apparent: json.hourly.apparent_temperature,
      humidity: json.hourly.relativehumidity_2m,
      precip: json.hourly.precipitation,
      wind: json.hourly.wind_speed_10m,
      weathercode: json.hourly.weathercode
    },
    daily: json.daily ? {
      time: json.daily.time,
      temp_max: json.daily.temperature_2m_max,
      temp_min: json.daily.temperature_2m_min,
      weathercode: json.daily.weathercode
    } : null
  };
}

// --- initial demo load (optional) ---
(async function initial(){
  searchInput.value = 'Mumbai';
  try { await onSearch({open24hrWindow:true}); } catch(e){ /* ignore */ }
})();
