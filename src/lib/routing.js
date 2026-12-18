// walking directions for the temporary "plan a route" feature on the map page.
// paths come from the free OpenStreetMap foot-routing server (pedestrian paths and crossings, no key, CORS-enabled).
// the TIME is worked out here from the distance at a normal walking pace (~4.8 km/h), which lines up with what
// Google Maps shows (about 13 minutes for roughly a kilometre) — the public routing servers' own durations
// are not walking times. nothing is stored: the result lives only in the page's state and is gone on refresh.
//
//   2 stops   -> shortest walking route from the first to the second
//   3+ stops  -> optional "fastest order": the first and last stay as start and end, the stops in between are
//                re-ordered to make the whole walk as short as possible (OSRM trip service)
//
// stops: [{ id, lat, lng }] in the order they were picked. resolves to
//   { coords: [[lng, lat], ...], distance (m), duration (s), order: [id, ...], approx }  or throws.
// approx is true only if the foot server was unreachable and a road (car) route was used for the line instead.

const FOOT = 'https://routing.openstreetmap.de/routed-foot';
const CAR = 'https://router.project-osrm.org';
const WALK_SPEED = 4.8 / 3.6; // metres per second (4.8 km/h)
export const walkSeconds = (metres) => metres / WALK_SPEED;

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

async function routeVia(base, stops, optimise) {
  const pts = stops.map((s) => `${Number(s.lng).toFixed(6)},${Number(s.lat).toFixed(6)}`).join(';');
  if (optimise && stops.length > 2) {
    try {
      const j = await getJson(`${base}/trip/v1/driving/${pts}?source=first&destination=last&roundtrip=false&overview=full&geometries=geojson`);
      if (j.code === 'Ok' && j.trips && j.trips[0] && j.waypoints) {
        const order = stops
          .map((s, i) => ({ id: s.id, at: j.waypoints[i].waypoint_index }))
          .sort((a, b) => a.at - b.at)
          .map((x) => x.id);
        const t = j.trips[0];
        return { coords: t.geometry.coordinates, distance: t.distance, order };
      }
    } catch { /* fall through to a plain route in the picked order */ }
  }
  const j = await getJson(`${base}/route/v1/driving/${pts}?overview=full&geometries=geojson`);
  if (j.code !== 'Ok' || !j.routes || !j.routes[0]) throw new Error('no route found');
  const r = j.routes[0];
  return { coords: r.geometry.coordinates, distance: r.distance, order: stops.map((s) => s.id) };
}

export async function fetchRoute(stops, { optimise = false } = {}) {
  if (!stops || stops.length < 2) throw new Error('need at least two stops');
  let r;
  let approx = false;
  try {
    r = await routeVia(FOOT, stops, optimise);
  } catch {
    r = await routeVia(CAR, stops, optimise); // throws if this fails too -> the page shows straight lines
    approx = true;
  }
  return { coords: r.coords, distance: r.distance, duration: walkSeconds(r.distance), order: r.order, approx };
}

export const formatDistance = (m) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`);
export const formatDuration = (s) => {
  const mins = Math.max(1, Math.round(s / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
};
