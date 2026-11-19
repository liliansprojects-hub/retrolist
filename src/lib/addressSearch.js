// Address / postcode / place search for the place editor. Results come back already split into
// the fields of the country they belong to, in the short form the app shows (first line, town,
// county, postcode, country — no suburbs or "city centre" extras).
//
// Sources, all queried together and merged (duplicates dropped):
//   - Google Places  — ONLY if VITE_GOOGLE_PLACES_KEY is set (best match for what Google Maps shows:
//                      businesses, cafes, restaurants). Without a key this source is skipped.
//   - Photon         — OpenStreetMap search that is good with business / place NAMES ("chahalo bristol")
//   - Nominatim      — OpenStreetMap search, best with street addresses and postcodes
//   - postcodes.io   — exact UK postcode lookup
// Everything except Google is OpenStreetMap data, so a business nobody has added to OSM can only be
// found through Google Places.
//
// A typed search is also tried in simpler forms ("orchard heights accommodation bristol" → "orchard heights
// bristol" → "orchard heights"), because the name of a building or company is what the map data holds, not the
// kind of place it is. All the answers are then ranked by how many of the typed words they match.

import { COUNTRIES, codeForCc, emptyFields } from '@/lib/addressFormats';
import { getUserBias } from '@/lib/userBias';

const UK_POSTCODE = /^[A-Za-z]{1,2}\d[A-Za-z\d]?\s*\d[A-Za-z]{2}$/;
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const GOOGLE_KEY = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_GOOGLE_PLACES_KEY) || '';

// keeps results short: no repeated town, a county only when it adds something
function tidy(country, fields) {
  const f = { ...emptyFields(), ...fields };
  f.postcode = String(f.postcode || '').trim().toUpperCase();
  if (f.county && f.county.toLowerCase() === f.city.toLowerCase()) f.county = '';
  if (f.line2 && (f.line2.toLowerCase() === f.city.toLowerCase())) f.line2 = '';
  return f;
}

function build(id, country, fields, lat, lng, poiName) {
  const f = tidy(country, fields);
  // the first line is always filled: a result with no street gets the place's own name instead
  if (!f.line1 && poiName) f.line1 = poiName;
  // search results stay SHORT (first line, town, postcode); picking one fills the boxes with the fuller version
  const sub = [f.line1, f.city, f.postcode].filter(Boolean).join(', ');
  const title = poiName && !sub.toLowerCase().startsWith(poiName.toLowerCase()) ? poiName : '';
  return { id, title, sub, label: [title, sub].filter(Boolean).join(', '), lat, lng, country, fields: f, poiName: title };
}

// countries whose layout has a free second line that suits a suburb / district (the US and Canada use
// it for apartment / unit numbers, Australia keeps the suburb in the city box)
const lineTwoOk = (country) => !['US', 'CA', 'AU'].includes(country);

const NOT_A_PLACE_NAME = new Set(['place', 'highway', 'boundary', 'postcode']);

function fromNominatim(item) {
  const a = item.address || {};
  const country = codeForCc(String(a.country_code || '').toLowerCase());
  const street = a.road || a.pedestrian || a.footway || a.path || '';
  const house = a.house_number || '';
  let line1 = (country === 'DE' ? `${street} ${house}` : `${house} ${street}`).trim();
  if (a.house_name && !line1.toLowerCase().includes(String(a.house_name).toLowerCase())) line1 = [a.house_name, line1].filter(Boolean).join(', ');
  const ukLike = country === 'GB' || country === 'IE';
  const city = a.city || a.town || a.village || a.municipality || a.hamlet || '';
  const fields = {
    line1,
    line2: lineTwoOk(country) ? (a.suburb || a.neighbourhood || a.city_district || a.quarter || '') : '',
    city,
    // UK/Ireland: only a real county ("state_district" there is a region such as "south west england")
    county: a.county || (ukLike ? '' : a.state_district) || '',
    region: ukLike ? '' : (a.state || a.region || ''),
    postcode: a.postcode || '',
    countryName: country === 'OTHER' ? (a.country || '') : '',
  };
  const poi = item.name && !NOT_A_PLACE_NAME.has(item.category) && item.name !== street && item.name !== fields.city ? item.name : '';
  return build(`n${item.place_id}`, country, fields, num(item.lat), num(item.lon), poi);
}

function fromPhoton(ft) {
  const p = ft.properties || {};
  const [lng, lat] = (ft.geometry && ft.geometry.coordinates) || [];
  const country = codeForCc(String(p.countrycode || '').toLowerCase());
  const ukLike = country === 'GB' || country === 'IE';
  let street = p.street || '';
  if (!street && p.osm_key === 'highway') street = p.name || '';
  const line1 = (country === 'DE' ? `${street} ${p.housenumber || ''}` : `${p.housenumber || ''} ${street}`).trim();
  const city = p.city || (p.osm_key === 'place' ? p.name : '') || p.locality || p.district || '';
  const fields = {
    line1, city,
    line2: lineTwoOk(country) && p.city ? (p.district || p.locality || '') : '',
    county: p.county || '',
    region: ukLike ? '' : (p.state || ''),
    postcode: p.postcode || '',
    countryName: country === 'OTHER' ? (p.country || '') : '',
  };
  const poi = p.name && !NOT_A_PLACE_NAME.has(p.osm_key) && p.name !== street && p.name !== city ? p.name : '';
  return build(`p${p.osm_type || ''}${p.osm_id || `${lat},${lng}`}`, country, fields, num(lat), num(lng), poi);
}

function fromGoogle(pl) {
  const comp = (type) => (pl.addressComponents || []).find((c) => (c.types || []).includes(type));
  const long = (type) => (comp(type) ? comp(type).longText : '');
  const cc = comp('country') ? String(comp('country').shortText || '').toLowerCase() : '';
  const country = codeForCc(cc);
  const street = long('route');
  const house = long('street_number');
  const line1 = (country === 'DE' ? `${street} ${house}` : `${house} ${street}`).trim();
  const ukLike = country === 'GB' || country === 'IE';
  const fields = {
    line1,
    city: long('postal_town') || long('locality') || long('sublocality') || '',
    line2: lineTwoOk(country) ? (long('sublocality') || long('neighborhood') || '') : '',
    county: long('administrative_area_level_2') || '',
    region: ukLike ? '' : long('administrative_area_level_1'),
    postcode: long('postal_code'),
    countryName: country === 'OTHER' ? long('country') : '',
  };
  const isAddress = (pl.types || []).some((t) => ['street_address', 'route', 'premise', 'subpremise', 'postal_code', 'locality', 'political'].includes(t));
  const r = build(`g${pl.id}`, country, fields, num(pl.location && pl.location.latitude), num(pl.location && pl.location.longitude), isAddress ? '' : (pl.displayName && pl.displayName.text) || '');
  r.cc = cc;
  return r;
}

async function viaPostcodesIo(q, signal) {
  if (!UK_POSTCODE.test(q)) return [];
  try {
    const res = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(q.replace(/\s+/g, ''))}`, { signal });
    if (!res.ok) return [];
    const r = (await res.json()).result;
    if (!r || num(r.latitude) == null) return [];
    return [build(`pc-${r.postcode}`, 'GB', { city: r.admin_district || '', county: r.admin_county || '', postcode: r.postcode }, num(r.latitude), num(r.longitude), '')];
  } catch { return []; }
}

async function viaGoogle(q, cc, signal) {
  if (!GOOGLE_KEY) return [];
  try {
    const bias = getUserBias();
    const body = { textQuery: q, languageCode: 'en', maxResultCount: 6 };
    if (cc) body.regionCode = cc.toUpperCase();
    if (bias) body.locationBias = { circle: { center: { latitude: bias.lat, longitude: bias.lng }, radius: 50000 } };
    const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': GOOGLE_KEY,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.location,places.addressComponents,places.types',
      },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return (data.places || []).map(fromGoogle).filter((r) => r.lat != null);
  } catch { return []; }
}

async function viaPhoton(q, cc, signal) {
  try {
    const bias = getUserBias();
    const loc = bias ? `&lat=${bias.lat}&lon=${bias.lng}&location_bias_scale=0.4` : '';
    const res = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=10&lang=en${loc}`, { signal });
    const data = await res.json();
    return (data.features || []).map(fromPhoton).filter((r) => r.lat != null && (!cc || COUNTRIES[r.country]?.cc === cc));
  } catch { return []; }
}

async function viaNominatim(q, cc, signal) {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=8&accept-language=en&q=${encodeURIComponent(q)}${cc ? `&countrycodes=${cc}` : ''}`;
    const res = await fetch(url, { signal });
    const data = await res.json();
    return Array.isArray(data) ? data.map(fromNominatim).filter((r) => r.lat != null) : [];
  } catch { return []; }
}

// words that describe the KIND of place rather than its name — dropped to make extra, simpler searches
const GENERIC = new Set([
  'accommodation', 'accomodation', 'accommodations', 'apartment', 'apartments', 'flat', 'flats', 'halls', 'hall', 'student',
  'residence', 'residences', 'building', 'hotel', 'hostel', 'restaurant', 'cafe', 'café', 'shop', 'store', 'company', 'office',
  'near', 'in', 'at', 'the', 'uk', 'england', 'address', 'location', 'around', 'of', 'and',
]);
const words = (str) => String(str || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);

// the typed search first, then simpler versions of it (never more than three)
export function searchVariants(q) {
  const tokens = words(q);
  const core = tokens.filter((t) => !GENERIC.has(t));
  const out = [q];
  if (core.length && core.length < tokens.length) out.push(core.join(' '));
  if (core.length >= 3) out.push(core.slice(0, -1).join(' ')); // the name without the town on the end
  return [...new Set(out.map((v) => v.trim()).filter((v) => v.length >= 3))].slice(0, 3);
}

const kmBetween = (a, b) => {
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

// higher = a better match for what was typed: share of the typed words found in the result (the name counts
// double), a little extra for being near the person
export function relevance(r, q, bias) {
  const typed = words(q).filter((t) => !GENERIC.has(t));
  if (!typed.length) return 0;
  const name = words(r.poiName || r.title || r.fields.line1).join(' ');
  const rest = words(`${r.sub} ${r.fields.city} ${r.fields.county} ${r.fields.postcode}`).join(' ');
  let score = 0;
  typed.forEach((t) => { if (name.includes(t)) score += 2; else if (rest.includes(t)) score += 1; });
  score /= typed.length * 2;
  if (name && name.includes(typed.join(' '))) score += 0.5; // the whole name, in order
  if (bias && r.lat != null) score += 0.25 * Math.max(0, 1 - kmBetween(bias, r) / 60);
  return score;
}

export async function searchAddresses(query, countryCode, { signal } = {}) {
  const q = String(query || '').trim();
  if (q.length < 3) return [];
  const cc = countryCode && COUNTRIES[countryCode] ? COUNTRIES[countryCode].cc : '';
  const variants = searchVariants(q);
  const lists = await Promise.all([
    countryCode === 'GB' ? viaPostcodesIo(q, signal) : [],
    viaGoogle(q, cc, signal),
    ...variants.map((v) => viaPhoton(v, cc, signal)),
    ...variants.slice(0, 2).map((v) => viaNominatim(v, cc, signal)),
  ]);
  const seen = new Set();
  const out = [];
  lists.flat().forEach((r) => {
    if (cc && r.cc && r.cc !== cc) return;
    const key = `${r.title}|${r.sub}`.toLowerCase();
    const near = `${r.lat.toFixed(3)},${r.lng.toFixed(3)}|${r.title.toLowerCase()}`;
    if (seen.has(key) || seen.has(near)) return;
    seen.add(key); seen.add(near);
    out.push(r);
  });
  const bias = getUserBias();
  // an exact postcode answer stays on top; everything else is ordered by relevance (ties keep source order)
  const ranked = out.map((r, i) => ({ r, i, s: String(r.id).startsWith('pc-') ? 99 : relevance(r, q, bias) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.r);
  return ranked.slice(0, 10);
}
