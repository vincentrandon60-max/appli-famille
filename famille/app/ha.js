'use strict';
// Accès à Home Assistant (API Core via le Supervisor) + dates locales.

const TOKEN = process.env.SUPERVISOR_TOKEN || '';
const BASE = 'http://supervisor/core/api';

async function haFetch(path, opts = {}) {
  if (!TOKEN) throw new Error('pas de jeton Home Assistant');
  const r = await fetch(BASE + path, {
    ...opts,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`HA ${r.status}`);
  return r.json().catch(() => ({}));
}

// ---------- Fuseau horaire et dates « AAAA-MM-JJ » ----------
let TZ = process.env.TZ || 'Europe/Paris';
haFetch('/config').then((c) => { if (c.time_zone) TZ = c.time_zone; }).catch(() => {});

function today() { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date()); }
function nowHM() {
  return new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
}
function localDate(sqlUtc) { // « 2026-12-16 18:30:00 » (UTC) → date locale
  if (!sqlUtc) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(sqlUtc.replace(' ', 'T') + 'Z'));
}
function addDays(d, n) {
  const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10);
}
function diffDays(a, b) { // a - b en jours
  return Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 864e5);
}
function weekday(d) { return (new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7; } // 0 = lundi
function month(d) { return Number(d.slice(5, 7)); }

// ---------- Météo : pluie prévue aujourd'hui ? ----------
const RAINY = new Set(['rainy', 'pouring', 'lightning-rainy', 'snowy', 'snowy-rainy', 'hail']);
let rainCache = { day: null, at: 0, value: false, entity: null };
async function rainToday() {
  const d = today();
  if (rainCache.day === d && Date.now() - rainCache.at < 30 * 60 * 1000) return rainCache.value;
  let value = false;
  try {
    const states = await haFetch('/states');
    const w = states.find((s) => s.entity_id.startsWith('weather.'));
    if (w) {
      value = RAINY.has(w.state);
      try { // prévision du jour si disponible
        const r = await haFetch('/services/weather/get_forecasts?return_response', {
          method: 'POST', body: JSON.stringify({ entity_id: w.entity_id, type: 'daily' }),
        });
        const fc = r?.service_response?.[w.entity_id]?.forecast?.[0];
        if (fc) value = RAINY.has(fc.condition) || (fc.precipitation_probability ?? 0) >= 60;
      } catch { /* garde l'état actuel */ }
    }
  } catch { /* hors HA : pas de pluie connue */ }
  rainCache = { day: d, at: Date.now(), value };
  return value;
}

module.exports = { haFetch, hasHA: () => !!TOKEN, today, nowHM, localDate, addDays, diffDays, weekday, month, rainToday };
