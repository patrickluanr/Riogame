// Fractional-year approximation to solar declination and equation of time.
// Rio uses BRT (UTC-3). The default day matches the Sentinel colour survey.
export function rioSun(hour: number, date = '2024-08-05') {
  const timestamp = Date.parse(date + 'T12:00:00Z')
  const dt = new Date(Number.isFinite(timestamp) ? timestamp : Date.UTC(2024, 7, 5, 12))
  const year = dt.getUTCFullYear(),
    start = Date.UTC(year, 0, 1)
  const n = Math.floor((dt.getTime() - start) / 86400000)
  const length = (Date.UTC(year + 1, 0, 1) - start) / 86400000
  const phase = (2 * Math.PI * (n + (hour - 12) / 24)) / length
  const c = Math.cos(phase),
    s = Math.sin(phase)
  const dec =
    0.006918 -
    0.399912 * c +
    0.070257 * s -
    0.006758 * Math.cos(2 * phase) +
    0.000907 * Math.sin(2 * phase) -
    0.002697 * Math.cos(3 * phase) +
    0.00148 * Math.sin(3 * phase)
  const minutes =
    229.18 *
    (0.000075 + 0.001868 * c - 0.032077 * s - 0.014615 * Math.cos(2 * phase) - 0.040849 * Math.sin(2 * phase))
  const rad = Math.PI / 180,
    lat = -22.9068 * rad,
    lon = -43.1729
  const h = ((hour - 12) * 15 + lon + 45 + minutes * 0.25) * rad
  const east = -Math.cos(dec) * Math.sin(h)
  const up = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h)
  const north = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(h)
  // Clockwise true north relative to the local UTM grid.
  const convergence = (lon + 45) * rad * Math.sin(lat)
  return [
    east * Math.cos(convergence) - north * Math.sin(convergence),
    up,
    -north * Math.cos(convergence) - east * Math.sin(convergence),
  ] as const
}
