// road directions for the temporary "plan a route" feature on the map page.
// uses the public OSRM demo server (free, no key, CORS-enabled, car profile). nothing is stored: the result
// lives only in the page's state and is gone on refresh.
//
//   2 stops   -> fastest road route from the first to the second
//   3+ stops  -> optional "fastest order": the first and last stay as start and end, the stops in between are
//                re-ordered to make the whole trip as quick as possible (OSRM trip service)
//
// stops: [{ id, lat, lng }] in the order they were picked. resolves to
//   { coords: [[lng, lat], ...], distance (m), duration (s), order: [id, ...] }  or throws.

const OSRM = 'https://router.project-osrm.org';

async function getJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error('routing service error ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchRoute(stops, { optimise = false } = {}) {
  if (!stops || stops.length < 2) throw new Error('need at least two stops');
  const pts = stops.map((s) => `${Number(s.lng).toFixed(6)},${Number(s.lat).toFixed(6)}`).join(';');

  if (optimise && stops.length > 2) {
    try {
      const j = await getJson(`${OSRM}/trip/v1/driving/${pts}?source=first&destination=last&roundtrip=false&overview=full&geometries=geojson`);
      if (j.code === 'Ok' && j.trips && j.trips[0] && j.waypoints) {
        const order = stops
          .map((s, i) => ({ id: s.id, at: j.waypoints[i].waypoint_index }))
          .sort((a, b) => a.at - b.at)
          .map((x) => x.id);
        const t = j.trips[0];
        return { coords: t.geometry.coordinates, distance: t.distance, duration: t.duration, order };
      }
    } catch { /* fall through to a plain route in the picked order */ }
  }

  const j = await getJson(`${OSRM}/route/v1/driving/${pts}?overview=full&geometries=geojson`);
  if (j.code !== 'Ok' || !j.routes || !j.routes[0]) throw new Error('no route found');
  const r = j.routes[0];
  return { coords: r.geometry.coordinates, distance: r.distance, duration: r.duration, order: stops.map((s) => s.id) };
}

export const formatDistance = (m) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`);
export const formatDuration = (s) => {
  const mins = Math.max(1, Math.round(s / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
};
