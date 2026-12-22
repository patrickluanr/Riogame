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

// Low-precision lunar ecliptic elements, converted to the same UTM frame
// as rioSun. Good for sky placement and phase, not eclipse prediction.
export function rioMoon(hour: number, date = '2024-08-05') {
  const noon = Date.parse(date + 'T12:00:00Z')
  const epoch = Date.UTC(2000, 0, 1, 12)
  const d =
    ((Number.isFinite(noon) ? noon : Date.UTC(2024, 7, 5, 12)) - epoch) / 86400000 + (hour + 3 - 12) / 24
  const rad = Math.PI / 180
  const anomaly = rad * (134.963 + 13.064993 * d)
  const latitude = 5.128 * rad * Math.sin(rad * (93.272 + 13.22935 * d))
  const longitude = rad * (218.316 + 13.176396 * d + 6.289 * Math.sin(anomaly))
  const tilt = 23.439 * rad
  const x = Math.cos(latitude) * Math.cos(longitude)
  const y = Math.cos(latitude) * Math.sin(longitude)
  const z = Math.sin(latitude)
  const dec = Math.asin(y * Math.sin(tilt) + z * Math.cos(tilt))
  const ra = Math.atan2(y * Math.cos(tilt) - z * Math.sin(tilt), x)
  const lat = -22.9068 * rad,
    lon = -43.1729
  const h = (280.460618 + 360.98564737 * d + lon) * rad - ra
  const east = -Math.cos(dec) * Math.sin(h)
  const up = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h)
  const north = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(h)
  const a = (lon + 45) * rad * Math.sin(lat)
  return [east * Math.cos(a) - north * Math.sin(a), up, -north * Math.cos(a) - east * Math.sin(a)] as const
}

// Shared display-referred irradiance. Recompute only when clock or weather changes.
export function daylight(day: number, warmth: number, cloud: number, elevation: number, moonlight: number) {
  const t = Math.min(1, Math.max(0, elevation / 0.083))
  const beam = day * t * t * (3 - 2 * t) * (1 - cloud) * (1 - 0.18 * cloud)
  const amber = warmth * day * (1 - cloud)
  const diffuse = day * cloud
  const night = moonlight * (1 - day) * (1 - cloud)
  return {
    direct: [
      beam * (0.858 + 0.248 * warmth),
      beam * (0.76 - 0.196 * warmth),
      beam * (0.618 - 0.338 * warmth),
    ],
    sky: [
      0.115 + 0.414 * day + 0.11 * diffuse + 0.062 * amber + 0.05 * night,
      0.163 + 0.474 * day + 0.102 * diffuse - 0.023 * amber + 0.066 * night,
      0.261 + 0.515 * day + 0.051 * diffuse - 0.084 * amber + 0.088 * night,
    ],
    bounce: [
      0.103 + 0.309 * day + 0.129 * diffuse + 0.053 * amber + 0.024 * night,
      0.097 + 0.269 * day + 0.141 * diffuse + 0.011 * amber + 0.03 * night,
      0.133 + 0.159 * day + 0.185 * diffuse + 0.031 * night,
    ],
  }
}
