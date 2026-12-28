import type { OfficialBranchCatalog } from './catalog'

export type GeoPoint = {
  latitude: number
  longitude: number
}

export type GeocodedClientLocation = GeoPoint & {
  label: string
  /** true cuando se dedujo por partes (ej. "Cuxibamba y Ancon") en lugar de una coincidencia exacta. */
  approximate: boolean
}

export type BranchDistanceResult = {
  branchId: string
  branchName: string
  branchCode: string
  address: string | null
  distanceKm: number
  durationMin: number | null
  approximate: boolean
  isNearest: boolean
}

export type DistanceCalculation =
  | {
      ok: true
      client: GeocodedClientLocation
      branches: BranchDistanceResult[]
      /** true si las distancias son en linea recta porque OSRM no respondio. */
      routingApproximate: boolean
    }
  | {
      ok: false
      reason: 'no_branch_locations' | 'geocoding_failed'
    }

export type DistanceOptions = {
  fetchImpl?: typeof fetch
  env?: Record<string, string | undefined>
  sleep?: (ms: number) => Promise<void>
}

const DEFAULT_NOMINATIM_URL = 'https://nominatim.openstreetmap.org'
const DEFAULT_OSRM_URL = 'https://router.project-osrm.org'
const DEFAULT_USER_AGENT = 'TitanusChatbot/1.0 (https://titanusfitness.com)'
/**
 * Caja de búsqueda de Loja ciudad (izquierda, arriba, derecha, abajo) para evitar que
 * referencias cortas como "mercadillo" se resuelvan en otro cantón de la provincia.
 */
const DEFAULT_NOMINATIM_VIEWBOX = '-79.35,-3.88,-79.10,-4.12'
const GEO_TIMEOUT_MS = 9000

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function envValue(env: Record<string, string | undefined>, key: string, fallback: string): string {
  const value = (env[key] || '').trim()
  return (value || fallback).replace(/\/$/, '')
}

function isValidPoint(point: GeoPoint): boolean {
  return (
    Number.isFinite(point.latitude) &&
    Number.isFinite(point.longitude) &&
    Math.abs(point.latitude) <= 90 &&
    Math.abs(point.longitude) <= 180
  )
}

export function branchPoint(branch: OfficialBranchCatalog): GeoPoint | null {
  if (typeof branch.latitude !== 'number' || typeof branch.longitude !== 'number') return null
  const point = { latitude: branch.latitude, longitude: branch.longitude }
  return isValidPoint(point) ? point : null
}

/** Distancia en linea recta (Haversine) en kilometros. */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (value: number) => (value * Math.PI) / 180
  const earthRadiusKm = 6371
  const dLat = toRad(b.latitude - a.latitude)
  const dLon = toRad(b.longitude - a.longitude)
  const lat1 = toRad(a.latitude)
  const lat2 = toRad(b.latitude)
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(h)))
}

function normalizeAddress(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.;]+|[\s,.;]+$/g, '')
    .slice(0, 200)
}

function withLocality(address: string): string {
  if (/\becuador\b/i.test(address)) return address
  if (/\bloja\b/i.test(address)) return `${address}, Ecuador`
  return `${address}, Loja, Ecuador`
}

function addressParts(address: string): string[] {
  return address
    .split(/\s+(?:y|e|entre)\s+|,|;|\//i)
    .map((part) => part.trim())
    .filter((part) => part.length >= 3 && !/^(loja|ecuador)$/i.test(part))
    .slice(0, 2)
}

function simplifiedAddress(address: string): string | null {
  const simplified = address
    .replace(
      /^(?:campus|sector|barrio|urbanizaci[oó]n|ciudadela|conjunto|frente\s+a(?:l)?|cerca\s+a(?:l)?|cerca\s+de|junto\s+a(?:l)?|al\s+lado\s+de|detr[aá]s\s+de)\s+/i,
      ''
    )
    .replace(/^(?:la|el|los|las)\s+/i, '')
    .trim()
  return simplified && simplified.toLowerCase() !== address.toLowerCase() ? simplified : null
}

async function geocodeQuery(
  query: string,
  fetchImpl: typeof fetch,
  env: Record<string, string | undefined>
): Promise<(GeoPoint & { label: string }) | null> {
  const base = envValue(env, 'NOMINATIM_BASE_URL', DEFAULT_NOMINATIM_URL)
  const userAgent = envValue(env, 'CHATBOT_GEO_USER_AGENT', DEFAULT_USER_AGENT)
  const viewbox = envValue(env, 'NOMINATIM_VIEWBOX', DEFAULT_NOMINATIM_VIEWBOX)
  const boundedParam = viewbox ? `&viewbox=${encodeURIComponent(viewbox)}&bounded=1` : ''
  const url = `${base}/search?format=jsonv2&limit=1&countrycodes=ec&accept-language=es${boundedParam}&q=${encodeURIComponent(query)}`
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(GEO_TIMEOUT_MS),
      headers: { 'User-Agent': userAgent, Accept: 'application/json' },
    })
    if (!response.ok) return null
    const data = (await response.json().catch(() => null)) as Array<{
      lat?: unknown
      lon?: unknown
      display_name?: unknown
    }> | null
    const first = Array.isArray(data) ? data[0] : null
    if (!first) return null
    const point = { latitude: Number(first.lat), longitude: Number(first.lon) }
    if (!isValidPoint(point)) return null
    return {
      ...point,
      label: typeof first.display_name === 'string' && first.display_name.trim() ? first.display_name.trim() : query,
    }
  } catch {
    return null
  }
}

function findGoogleMapsUrl(text: string): string | null {
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const candidate = match[0].replace(/[.,;]+$/, '')
    try {
      const url = new URL(candidate)
      const host = url.hostname.toLowerCase()
      if (host === 'maps.app.goo.gl') return candidate
      if (host === 'goo.gl' && url.pathname.startsWith('/maps')) return candidate
      if (/(^|\.)google\.[a-z.]+$/.test(host) && url.pathname.startsWith('/maps')) return candidate
    } catch {
      // No es una URL válida; seguir con el texto.
    }
  }
  return null
}

function parseMapsCoordinates(text: string): GeoPoint | null {
  let decoded = text
  try {
    decoded = decodeURIComponent(text)
  } catch {
    // Mantener el texto original si tiene porcentajes inválidos.
  }
  const patterns = [
    /@(-?\d{1,2}\.\d+),(-?\d{1,2}\.\d+)/,
    /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,2}\.\d+)/,
    /[?&](?:q|ll|sll|query|center|destination)=(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,2}\.\d+)/i,
  ]
  for (const pattern of patterns) {
    const match = decoded.match(pattern)
    if (!match) continue
    const point = { latitude: Number(match[1]), longitude: Number(match[2]) }
    if (isValidPoint(point)) return point
  }
  return null
}

function mapsPlaceQuery(urlString: string): string | null {
  try {
    const url = new URL(urlString)
    const placeMatch = url.pathname.match(/\/maps\/place\/([^/@]+)/i)
    if (placeMatch) {
      const place = decodeURIComponent(placeMatch[1].replace(/\+/g, ' ')).trim()
      if (place) return place
    }
    const query = url.searchParams.get('q') || url.searchParams.get('query')
    if (query && !/^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(query.trim())) {
      return query.replace(/\+/g, ' ').trim() || null
    }
  } catch {
    // URL inválida.
  }
  return null
}

async function geocodeGoogleMapsLink(
  rawAddress: string,
  fetchImpl: typeof fetch,
  env: Record<string, string | undefined>
): Promise<GeocodedClientLocation | null> {
  const mapsUrl = findGoogleMapsUrl(rawAddress)
  if (!mapsUrl) return null
  const directPoint = parseMapsCoordinates(mapsUrl)
  if (directPoint) {
    return { ...directPoint, label: 'Ubicación compartida por Google Maps', approximate: false }
  }

  let finalUrl = mapsUrl
  let bodyText = ''
  try {
    const response = await fetchImpl(mapsUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(GEO_TIMEOUT_MS),
      headers: {
        'User-Agent': envValue(env, 'CHATBOT_GEO_USER_AGENT', DEFAULT_USER_AGENT),
        Accept: 'text/html,application/xhtml+xml',
      },
    })
    if (response.url) finalUrl = response.url
    bodyText = await response.text().catch(() => '')
  } catch {
    // Si no se puede expandir el enlace, se intenta con la URL original.
  }

  const expandedPoint = parseMapsCoordinates(finalUrl) ?? parseMapsCoordinates(bodyText.slice(0, 250000))
  if (expandedPoint) {
    return { ...expandedPoint, label: 'Ubicación compartida por Google Maps', approximate: false }
  }

  const placeQuery = mapsPlaceQuery(finalUrl) ?? mapsPlaceQuery(mapsUrl)
  if (placeQuery) {
    const point = await geocodeQuery(withLocality(placeQuery), fetchImpl, env)
    if (point) return { ...point, approximate: false }
  }
  return null
}

export async function geocodeClientAddress(
  rawAddress: string,
  options: DistanceOptions = {}
): Promise<GeocodedClientLocation | null> {
  const address = normalizeAddress(rawAddress)
  if (!address) return null
  const fetchImpl = options.fetchImpl ?? fetch
  const env = options.env ?? process.env
  const sleep = options.sleep ?? defaultSleep

  const mapsLocation = await geocodeGoogleMapsLink(address, fetchImpl, env)
  if (mapsLocation) return mapsLocation

  const exact = await geocodeQuery(withLocality(address), fetchImpl, env)
  if (exact) return { ...exact, approximate: false }

  // Quitar palabras genericas ("Campus UTPL" -> "UTPL", "cerca de la UTPL" -> "la UTPL").
  const simplified = simplifiedAddress(address)
  if (simplified) {
    await sleep(1050)
    const point = await geocodeQuery(withLocality(simplified), fetchImpl, env)
    if (point) return { ...point, label: `${address} (ubicación aproximada)`, approximate: true }
  }

  // Referencias compuestas ("Cuxibamba y Ancon", "entre Av. X y Av. Y"): intentar por partes.
  const parts = addressParts(address)
  if (parts.length === 0) return null
  const found: Array<GeoPoint & { label: string }> = []
  for (const part of parts) {
    await sleep(1050)
    const point = await geocodeQuery(withLocality(part), fetchImpl, env)
    if (point) found.push(point)
  }
  if (found.length === 0) return null
  if (found.length === 1) {
    return {
      latitude: found[0].latitude,
      longitude: found[0].longitude,
      label: `${address} (ubicación aproximada)`,
      approximate: true,
    }
  }
  const latitude = found.reduce((sum, item) => sum + item.latitude, 0) / found.length
  const longitude = found.reduce((sum, item) => sum + item.longitude, 0) / found.length
  return {
    latitude,
    longitude,
    label: `${address} (zona aproximada)`,
    approximate: true,
  }
}

type OsrmTableResult = {
  distances?: number[][]
  durations?: number[][]
  code?: string
}

async function fetchOsrmTable(
  origin: GeoPoint,
  destinations: GeoPoint[],
  fetchImpl: typeof fetch,
  env: Record<string, string | undefined>
): Promise<Array<{ distanceKm: number; durationMin: number }> | null> {
  const base = envValue(env, 'OSRM_BASE_URL', DEFAULT_OSRM_URL)
  const points = [origin, ...destinations]
    .map((point) => `${point.longitude.toFixed(6)},${point.latitude.toFixed(6)}`)
    .join(';')
  const destinationIndexes = destinations.map((_, index) => index + 1).join(';')
  const url = `${base}/table/v1/driving/${points}?sources=0&destinations=${destinationIndexes}&annotations=distance,duration`
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(GEO_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return null
    const data = (await response.json().catch(() => null)) as OsrmTableResult | null
    if (!data || data.code !== 'Ok' || !Array.isArray(data.distances) || !Array.isArray(data.durations)) {
      return null
    }
    const distances = data.distances[0]
    const durations = data.durations[0]
    if (!Array.isArray(distances) || !Array.isArray(durations)) return null
    const rows: Array<{ distanceKm: number; durationMin: number }> = []
    for (let index = 0; index < destinations.length; index += 1) {
      const meters = Number(distances[index])
      const seconds = Number(durations[index])
      if (!Number.isFinite(meters) || !Number.isFinite(seconds)) return null
      rows.push({
        distanceKm: Math.max(0.1, Math.round((meters / 1000) * 10) / 10),
        durationMin: Math.max(1, Math.round(seconds / 60)),
      })
    }
    return rows
  } catch {
    return null
  }
}

export async function calculateDistancesToBranches(
  input: { address: string; branches: OfficialBranchCatalog[] },
  options: DistanceOptions = {}
): Promise<DistanceCalculation> {
  const locatedBranches = input.branches
    .map((branch) => ({ branch, point: branchPoint(branch) }))
    .filter((item): item is { branch: OfficialBranchCatalog; point: GeoPoint } => item.point !== null)
  if (locatedBranches.length === 0) return { ok: false, reason: 'no_branch_locations' }

  const client = await geocodeClientAddress(input.address, options)
  if (!client) return { ok: false, reason: 'geocoding_failed' }

  const fetchImpl = options.fetchImpl ?? fetch
  const env = options.env ?? process.env
  const routed = await fetchOsrmTable(
    client,
    locatedBranches.map((item) => item.point),
    fetchImpl,
    env
  )

  const distances: BranchDistanceResult[] = locatedBranches.map((item, index) => {
    if (routed) {
      const route = routed[index]
      return {
        branchId: item.branch.id,
        branchName: item.branch.name,
        branchCode: item.branch.code,
        address: item.branch.address,
        distanceKm: route.distanceKm,
        durationMin: route.durationMin,
        approximate: client.approximate,
        isNearest: false,
      }
    }
    const straightKm = haversineKm(client, item.point)
    return {
      branchId: item.branch.id,
      branchName: item.branch.name,
      branchCode: item.branch.code,
      address: item.branch.address,
      distanceKm: Math.max(0.1, Math.round(straightKm * 10) / 10),
      durationMin: null,
      approximate: true,
      isNearest: false,
    }
  })
  distances.sort((a, b) => a.distanceKm - b.distanceKm || a.branchName.localeCompare(b.branchName))
  if (distances.length > 0) distances[0].isNearest = true

  return {
    ok: true,
    client,
    branches: distances,
    routingApproximate: !routed,
  }
}
