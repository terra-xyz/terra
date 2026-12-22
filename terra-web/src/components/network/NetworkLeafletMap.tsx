import { useEffect, useRef } from 'react'
import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { TaskRequirement } from '../../lib/routingSim'
import type { DemoValidator } from '../../lib/validatorDemo'
import {
  ACTIVITY_KINDS,
  activityForValidator,
  featureBounds,
  pointInGeometry,
  type CountriesCollection,
  type CountryFeature,
  type DemoJurisdiction,
  type SubJurisdictionsCollection,
} from '../../lib/networkGeo'

export interface NetworkMapRow {
  v: DemoValidator
  eligible: boolean
  winner: boolean
}

export interface NetworkMapBinding {
  from: string
  to: string
  status: 'ACTIVE'
}

export interface NetworkMapFocus {
  kind: 'world' | 'task' | 'country' | 'sub' | 'city'
  code?: string
  lon?: number
  lat?: number
  zoom?: number
  nonce: number
}

export interface NetworkMapLayers {
  countries: boolean
  limits: boolean
  subdivisions: boolean
  communities: boolean
  validators: boolean
  cities: boolean
  task: boolean
  links: boolean
  activity: boolean
  institutions: boolean
}

interface Props {
  countries: CountriesCollection | null
  countryOutline?: CountryFeature | null
  jurisdictions: DemoJurisdiction[]
  subJurisdictions: SubJurisdictionsCollection | null
  rows: NetworkMapRow[]
  bindings: NetworkMapBinding[]
  task: TaskRequirement | null
  taskJurisdiction?: DemoJurisdiction
  layers: NetworkMapLayers
  focus: NetworkMapFocus
  selectedCountryCode: string | null
  selectedSubCode: string | null
  selectedCityName: string | null
  selectedValidatorId: string | null
  onSelectCountry: (code: string) => void
  onSelectSubJurisdiction: (countryCode: string, code: string) => void
  onSelectValidator: (id: string) => void
  onSelectCity: (countryCode: string, name: string, lon: number, lat: number) => void
}

type LMapInstance = ReturnType<typeof L.map>
type LGeoJsonLayer = ReturnType<typeof L.geoJSON>
type LLayerGroupInstance = ReturnType<typeof L.layerGroup>

interface GeoFeatureLike {
  properties?: {
    code?: string
    name?: string
    countryCode?: string
    level?: string
    type?: string
    illustrative?: boolean
  }
}

interface FeatureLayerLike {
  bindTooltip: (text: string, options?: Record<string, unknown>) => FeatureLayerLike
  on: (event: string, handler: (event?: unknown) => void) => FeatureLayerLike
  bringToFront?: () => void
  feature?: GeoFeatureLike
  remove: () => void
}

function availabilityColor(status: number): string {
  if (status === 0 || status === 1) return '#10b981'
  if (status === 2) return '#f59e0b'
  if (status === 5) return '#ef4444'
  return '#94a3b8'
}

function capitalCoords(jurisdiction: DemoJurisdiction): [number, number] {
  const city =
    jurisdiction.cities.find((item) => item.name === jurisdiction.capital) ?? jurisdiction.cities[0]
  return city ? [city.lat, city.lon] : [(jurisdiction.bounds[1] + jurisdiction.bounds[3]) / 2, (jurisdiction.bounds[0] + jurisdiction.bounds[2]) / 2]
}

interface CountryStyleState {
  jurisdictions: DemoJurisdiction[]
  selectedCountryCode: string | null
  limits: boolean
}

function countryStyle(feature: GeoFeatureLike | undefined, state: CountryStyleState) {
  const code = feature?.properties?.code ?? ''
  const jurisdiction = state.limits
    ? state.jurisdictions.find((item) => item.code === code)
    : undefined
  const selected = code === state.selectedCountryCode
  if (jurisdiction?.status === 'signed') {
    return {
      fillColor: '#10b981',
      fillOpacity: selected ? 0.3 : 0.15,
      color: selected ? '#065f46' : '#10b981',
      weight: selected ? 2.8 : 1,
      opacity: selected ? 1 : 0.75,
    }
  }
  if (jurisdiction) {
    return {
      fillColor: '#f59e0b',
      fillOpacity: selected ? 0.26 : 0.1,
      color: selected ? '#92400e' : '#d97706',
      weight: selected ? 2.6 : 1,
      opacity: selected ? 1 : 0.7,
      dashArray: '4 4',
    }
  }
  return {
    fillColor: '#94a3b8',
    fillOpacity: selected ? 0.2 : state.limits ? 0.06 : 0.03,
    color: selected ? '#0f172a' : '#94a3b8',
    weight: selected ? 2.4 : 0.6,
    opacity: selected ? 0.9 : 0.5,
  }
}

interface SubStyleState {
  selectedSubCode: string | null
}

function subStyle(feature: GeoFeatureLike | undefined, state: SubStyleState) {
  const props = feature?.properties
  const selected = props?.code === state.selectedSubCode
  const community = props?.level === 'community'
  return {
    className: `netx-sub-poly${selected ? ' is-selected' : ''}${community ? ' is-community' : ''}`,
    fillColor: selected ? '#2563eb' : community ? '#8b5cf6' : '#0ea5e9',
    fillOpacity: selected ? 0.2 : community ? 0.06 : 0.035,
    color: selected ? '#1d4ed8' : community ? '#7c3aed' : '#0ea5e9',
    weight: selected ? 2.2 : community ? 1.5 : 0.8,
    opacity: selected ? 1 : 0.6,
    dashArray: community ? '3 3' : undefined,
  }
}

export default function NetworkLeafletMap({
  countries,
  countryOutline,
  jurisdictions,
  subJurisdictions,
  rows,
  bindings,
  task,
  taskJurisdiction,
  layers,
  focus,
  selectedCountryCode,
  selectedSubCode,
  selectedCityName,
  selectedValidatorId,
  onSelectCountry,
  onSelectSubJurisdiction,
  onSelectValidator,
  onSelectCity,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<LMapInstance | null>(null)
  const countriesLayerRef = useRef<LGeoJsonLayer | null>(null)
  const subLayerRef = useRef<LGeoJsonLayer | null>(null)
  const outlineLayerRef = useRef<LGeoJsonLayer | null>(null)
  const overlaysRef = useRef<LLayerGroupInstance | null>(null)
  const handlersRef = useRef({ onSelectCountry, onSelectSubJurisdiction, onSelectValidator, onSelectCity })
  const styleStateRef = useRef<CountryStyleState>({ jurisdictions, selectedCountryCode, limits: layers.limits })
  const subStyleStateRef = useRef<SubStyleState>({ selectedSubCode })

  useEffect(() => {
    handlersRef.current = { onSelectCountry, onSelectSubJurisdiction, onSelectValidator, onSelectCity }
  })

  // 1. Create the map once. Leaflet owns pan/zoom/drag/pinch/inertia.
  useEffect(() => {
    const container = containerRef.current
    if (!container || mapRef.current) return
    const map = L.map(container, {
      center: [20, 8],
      zoom: 2,
      minZoom: 2,
      maxZoom: 19,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 120,
      scrollWheelZoom: true,
      worldCopyJump: false,
      zoomControl: false,
    })
    L.control.zoom({ position: 'bottomright' }).addTo(map)
    L.control.scale({ position: 'bottomleft', imperial: false, maxWidth: 150 }).addTo(map)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      maxNativeZoom: 19,
    }).addTo(map)
    mapRef.current = map
    return () => {
      map.remove()
      mapRef.current = null
      countriesLayerRef.current = null
      subLayerRef.current = null
      outlineLayerRef.current = null
      overlaysRef.current = null
    }
  }, [])

  // 2. Restyle country boundaries in-place when selection / limits change.
  useEffect(() => {
    styleStateRef.current = { jurisdictions, selectedCountryCode, limits: layers.limits }
    const layer = countriesLayerRef.current
    if (!layer) return
    layer.setStyle((feature: GeoFeatureLike | undefined) => countryStyle(feature, styleStateRef.current))
    layer.eachLayer((featureLayer: FeatureLayerLike) => {
      if (featureLayer.feature?.properties?.code === selectedCountryCode) featureLayer.bringToFront?.()
    })
  }, [jurisdictions, selectedCountryCode, layers.limits])

  // 2b. Create real country boundaries once; click any country to inspect it.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (countriesLayerRef.current) {
      countriesLayerRef.current.remove()
      countriesLayerRef.current = null
    }
    if (!countries || !layers.countries) return
    const layer = L.geoJSON(countries as never, {
      style: (feature: GeoFeatureLike | undefined) => countryStyle(feature, styleStateRef.current),
      onEachFeature: (feature: GeoFeatureLike, featureLayer: FeatureLayerLike) => {
        const props = feature.properties
        const code = props?.code ?? ''
        featureLayer.bindTooltip(`${props?.name ?? code} (${code})`, {
          sticky: true,
          direction: 'top',
          className: 'netx-leaflet-tip',
        })
        featureLayer.on('click', () => handlersRef.current.onSelectCountry(code))
      },
    })
    layer.addTo(map)
    countriesLayerRef.current = layer
    return () => {
      layer.remove()
      if (countriesLayerRef.current === layer) countriesLayerRef.current = null
    }
  }, [countries, layers.countries])

  // 2c. Sub-jurisdiction layer for the selected country: admin-1 polygons from
  // Natural Earth plus any nested community-level entries (illustrative demo
  // entries have no polygon and render as point markers).
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (subLayerRef.current) {
      subLayerRef.current.remove()
      subLayerRef.current = null
    }
    if (!subJurisdictions || !selectedCountryCode) return
    if (!layers.subdivisions && !layers.communities) return
    subStyleStateRef.current = { selectedSubCode }
    const features = subJurisdictions.features.filter(
      (feature) => feature.properties.countryCode === selectedCountryCode,
    )
    const polygons = {
      type: 'FeatureCollection',
      features: layers.subdivisions
        ? features.filter((feature) => feature.geometry !== null)
        : [],
    }
    if (polygons.features.length > 0) {
      const layer = L.geoJSON(polygons as never, {
        style: (feature: GeoFeatureLike | undefined) => subStyle(feature, subStyleStateRef.current),
        onEachFeature: (feature: GeoFeatureLike, featureLayer: FeatureLayerLike) => {
          const props = feature.properties
          const code = props?.code ?? ''
          const countryCode = props?.countryCode ?? selectedCountryCode
          featureLayer.bindTooltip(
            `${props?.name ?? code} · ${props?.type ?? 'Sub-jurisdiction'}${props?.illustrative ? ' · illustrative demo' : ''}`,
            { sticky: true, direction: 'top', className: 'netx-leaflet-tip' },
          )
          featureLayer.on('click', (event: unknown) => {
            L.DomEvent.stopPropagation(event as Event)
            handlersRef.current.onSelectSubJurisdiction(countryCode, code)
          })
        },
      })
      layer.addTo(map)
      subLayerRef.current = layer
    }
    const group = L.layerGroup().addTo(map)
    if (layers.communities) {
      for (const feature of features) {
        if (feature.geometry !== null) continue
        const props = feature.properties
        const [lon, lat] = props.centroid
        L.marker([lat, lon], {
          icon: L.divIcon({
            className: `netx-community-marker${props.code === selectedSubCode ? ' is-active' : ''}`,
            html: '<span></span>',
            iconSize: [14, 14],
            iconAnchor: [7, 7],
          }),
        })
          .bindTooltip(
            `${props.name} · ${props.type}${props.illustrative ? ' · illustrative demo' : ''}`,
            { direction: 'top', className: 'netx-leaflet-tip' },
          )
          .on('click', (event: unknown) => {
            L.DomEvent.stopPropagation(event as Event)
            handlersRef.current.onSelectSubJurisdiction(props.countryCode, props.code)
          })
          .addTo(group)
      }
    }
    return () => {
      if (subLayerRef.current) {
        subLayerRef.current.remove()
        subLayerRef.current = null
      }
      group.remove()
    }
  }, [subJurisdictions, selectedCountryCode, selectedSubCode, layers.subdivisions, layers.communities])

  // 2d. High-resolution (1:10m) outline for the selected country when loaded.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (outlineLayerRef.current) {
      outlineLayerRef.current.remove()
      outlineLayerRef.current = null
    }
    if (!countryOutline || !layers.countries) return
    const layer = L.geoJSON(countryOutline as never, {
      style: () => ({
        color: '#065f46',
        weight: 1.6,
        opacity: 0.9,
        fill: false,
        interactive: false,
      }),
    })
    layer.addTo(map)
    outlineLayerRef.current = layer
    return () => {
      layer.remove()
      if (outlineLayerRef.current === layer) outlineLayerRef.current = null
    }
  }, [countryOutline, layers.countries])

  // 3. Validators, institutions, links, activity, cities and task limits.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (overlaysRef.current) {
      overlaysRef.current.remove()
      overlaysRef.current = null
    }
    const group = L.layerGroup().addTo(map)
    const jurisdictionByCode = new Map(jurisdictions.map((j) => [j.code, j]))

    // Validators are drawn at the centroid of the jurisdiction they belong to
    // (never at their exact GPS presence), so the map only reveals which
    // jurisdiction a validator is in. With loaded sub-jurisdiction geometry,
    // membership is matched live by point-in-polygon; otherwise the bundled
    // validator centroid is used. Multiple validators in one jurisdiction are
    // spread on a small ring around its centroid.
    const subCentroidByCode = new Map<string, [number, number]>()
    for (const feature of subJurisdictions?.features ?? []) {
      subCentroidByCode.set(feature.properties.code, feature.properties.centroid)
    }
    const activeStateFeatures =
      selectedCountryCode && subJurisdictions
        ? subJurisdictions.features.filter(
            (feature) =>
              feature.properties.countryCode === selectedCountryCode &&
              feature.properties.level === 'state' &&
              feature.geometry !== null,
          )
        : []
    const subNameByRowId = new Map<string, string>()
    const anchorKeyByRowId = new Map<string, string>()
    for (const row of rows) {
      let code = row.v.subJurisdictionCode
      let name = row.v.subJurisdictionName
      if (row.v.country === selectedCountryCode && row.v.presence) {
        const lon = row.v.presence.lonE7 / 1e7
        const lat = row.v.presence.latE7 / 1e7
        const hit = activeStateFeatures.find((feature) =>
          pointInGeometry(lon, lat, feature.geometry),
        )
        if (hit) {
          code = hit.properties.code
          name = hit.properties.name
        }
      }
      anchorKeyByRowId.set(row.v.id, code ?? row.v.country)
      if (name) subNameByRowId.set(row.v.id, name)
    }
    const anchorGroups = new Map<string, NetworkMapRow[]>()
    for (const row of rows) {
      const key = anchorKeyByRowId.get(row.v.id) ?? row.v.subJurisdictionCode ?? row.v.country
      if (!key) continue
      const existing = anchorGroups.get(key)
      if (existing) existing.push(row)
      else anchorGroups.set(key, [row])
    }
    const anchorByRowId = new Map<string, [number, number]>()
    for (const [key, anchoredRows] of anchorGroups) {
      const centroid = subCentroidByCode.get(key)
      let base: [number, number] | null = null
      if (centroid) {
        base = [centroid[1], centroid[0]]
      } else {
        const staticCentroid = anchoredRows[0].v.subJurisdictionCentroid
        if (staticCentroid) {
          base = [staticCentroid[1], staticCentroid[0]]
        } else {
          const jurisdiction =
            jurisdictionByCode.get(key) ?? jurisdictionByCode.get(anchoredRows[0].v.country)
          if (jurisdiction) base = capitalCoords(jurisdiction)
        }
      }
      if (!base) continue
      anchoredRows.forEach((row, index) => {
        if (anchoredRows.length === 1) {
          anchorByRowId.set(row.v.id, base as [number, number])
          return
        }
        const radius = 0.03 + 0.015 * Math.floor(index / 6)
        const angle = (2 * Math.PI * index) / anchoredRows.length
        anchorByRowId.set(row.v.id, [
          base[0] + radius * Math.sin(angle),
          base[1] + radius * Math.cos(angle),
        ])
      })
    }

    // Task boundary / centre
    const taskOrigin: [number, number] | null =
      layers.task && task
        ? task.radiusM > 0
          ? [task.centerLatE7 / 1e7, task.centerLonE7 / 1e7]
          : taskJurisdiction
            ? capitalCoords(taskJurisdiction)
            : null
        : null
    if (layers.task && task && task.radiusM > 0 && taskOrigin) {
      L.circle(taskOrigin, {
        radius: task.radiusM,
        color: '#0891b2',
        weight: 1.4,
        dashArray: '6 5',
        fillColor: '#0891b2',
        fillOpacity: 0.05,
        interactive: false,
      }).addTo(group)
    }
    if (layers.task && taskOrigin) {
      L.marker(taskOrigin, {
        icon: L.divIcon({ className: 'netx-task-marker', html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
        interactive: false,
      }).addTo(group)
      L.circleMarker(taskOrigin, {
        radius: 2.5,
        color: '#0e7490',
        weight: 1,
        fillColor: '#0891b2',
        fillOpacity: 1,
        interactive: false,
      }).addTo(group)
    }

    // Validator -> institution links
    const capitalByCountry = new Map<string, [number, number]>()
    for (const jurisdiction of jurisdictions) capitalByCountry.set(jurisdiction.code, capitalCoords(jurisdiction))
    if (layers.links) {
      for (const row of rows) {
        const from = anchorByRowId.get(row.v.id)
        const jur = jurisdictionByCode.get(row.v.country)
        if (!from || !jur) continue
        const to = capitalCoords(jur)
        L.polyline([from, to], {
          color: row.eligible ? '#10b981' : '#94a3b8',
          weight: row.winner ? 2.4 : 1,
          opacity: row.eligible ? 0.55 : 0.28,
          dashArray: row.eligible ? undefined : '3 4',
          interactive: false,
        }).addTo(group)
      }
      if (taskOrigin) {
        for (const row of rows) {
          const to = anchorByRowId.get(row.v.id)
          if (!row.eligible || !to) continue
          L.polyline([taskOrigin, to], {
            color: row.winner ? '#059669' : '#0891b2',
            weight: row.winner ? 2.4 : 1.2,
            opacity: 0.8,
            dashArray: row.winner ? undefined : '5 5',
            interactive: false,
          }).addTo(group)
        }
      }
      for (const binding of bindings) {
        const from = capitalByCountry.get(binding.from)
        const to = capitalByCountry.get(binding.to)
        if (!from || !to) continue
        L.polyline([from, to], {
          color: '#db2777',
          weight: 2,
          opacity: 0.85,
          dashArray: '7 5',
          interactive: false,
        })
          .bindTooltip(`${binding.from}→${binding.to} · ${binding.status}`, {
            permanent: true,
            direction: 'center',
            className: 'netx-leaflet-binding',
          })
          .addTo(group)
      }
    }

    // Jurisdiction / authority institutions
    if (layers.institutions) {
      for (const jurisdiction of jurisdictions) {
        const active = jurisdiction.code === selectedCountryCode
        const point = capitalCoords(jurisdiction)
        L.marker(point, {
          icon: L.divIcon({
            className: `netx-inst-icon${jurisdiction.status === 'signed' ? ' is-signed' : ''}${active ? ' is-active' : ''}`,
            html: '<span></span>',
            iconSize: [14, 14],
            iconAnchor: [7, 7],
          }),
        })
          .bindTooltip(`${jurisdiction.authorityOrg} · ${jurisdiction.capital}`, {
            direction: 'top',
            className: 'netx-leaflet-tip',
          })
          .on('click', () => handlersRef.current.onSelectCountry(jurisdiction.code))
          .addTo(group)
      }
    }

    // City points + zoomed city labels for the selected country
    if (layers.cities) {
      for (const jurisdiction of jurisdictions) {
        for (const city of jurisdiction.cities) {
          const selectedCity = selectedCityName === city.name && selectedCountryCode === jurisdiction.code
          const inSelectedCountry = selectedCountryCode === jurisdiction.code
          const marker = L.circleMarker([city.lat, city.lon], {
            radius: selectedCity ? 5.5 : inSelectedCountry ? 4 : 2.8,
            color: selectedCity ? '#1d4ed8' : '#334155',
            weight: selectedCity ? 2 : 1,
            fillColor: selectedCity ? '#3b82f6' : '#ffffff',
            fillOpacity: 1,
          })
          marker.bindTooltip(city.name, {
            permanent: inSelectedCountry,
            direction: 'right',
            offset: [6, 0],
            className: selectedCity ? 'netx-leaflet-city is-selected' : 'netx-leaflet-city',
          })
          marker.on('click', (event: unknown) => {
            L.DomEvent.stopPropagation(event as Event)
            handlersRef.current.onSelectCity(jurisdiction.code, city.name, city.lon, city.lat)
          })
          marker.addTo(group)
        }
      }
    }

    // Activity markers around each validator node
    if (layers.activity) {
      for (const row of rows) {
        const point = anchorByRowId.get(row.v.id)
        if (!point) continue
        const counts = activityForValidator(row.v.tasksCompleted, row.v.accuracyBps)
        const dots = ACTIVITY_KINDS.filter((kind) => counts[kind.id] > 0)
          .map((kind) => `<i style="background:${kind.color}"></i>`)
          .join('')
        const breakdown = ACTIVITY_KINDS.map((kind) => `${kind.label}: ${counts[kind.id]}`).join(' · ')
        L.marker(point, {
          icon: L.divIcon({
            className: 'netx-act-icon',
            html: `<div>${dots}</div>`,
            iconSize: [18, 18],
            iconAnchor: [9, 23],
          }),
        })
          .bindTooltip(`${row.v.name} — ${breakdown}`, {
            direction: 'top',
            className: 'netx-leaflet-tip',
          })
          .on('click', () => handlersRef.current.onSelectValidator(row.v.id))
          .addTo(group)
      }
    }

    // Validator nodes (compact, zoom-stable pixel markers)
    if (layers.validators) {
      for (const row of rows) {
        const point = anchorByRowId.get(row.v.id)
        if (!point) continue
        const selected = row.v.id === selectedValidatorId
        if (selected) {
          L.circleMarker(point, {
            radius: 13,
            color: '#2563eb',
            weight: 1.5,
            fillColor: '#2563eb',
            fillOpacity: 0.12,
            interactive: false,
          }).addTo(group)
        }
        if (row.winner) {
          L.circleMarker(point, {
            radius: 11,
            color: '#059669',
            weight: 2,
            dashArray: '4 3',
            fill: false,
            interactive: false,
          }).addTo(group)
        }
        const sameCountry = row.v.country === selectedCountryCode
        const dimmed = selectedCountryCode !== null && !sameCountry && !selected
        const place =
          subNameByRowId.get(row.v.id) ??
          row.v.subJurisdictionName ??
          jurisdictionByCode.get(row.v.country)?.name ??
          row.v.countryName
        L.circleMarker(point, {
          radius: selected ? 8 : row.winner ? 7 : 5.5,
          color: row.eligible ? '#065f46' : '#475569',
          weight: row.eligible ? 2 : 1.2,
          fillColor: availabilityColor(row.v.availability),
          fillOpacity: dimmed ? 0.4 : 0.95,
          opacity: dimmed ? 0.4 : 1,
        })
          .bindTooltip(
            `${row.v.id} — ${row.v.name} · ${place} · ${row.eligible ? 'eligible' : 'filtered'}${row.winner ? ' · WINNER' : ''}`,
            { direction: 'top', className: 'netx-leaflet-tip' },
          )
          .on('click', (event: unknown) => {
            L.DomEvent.stopPropagation(event as Event)
            handlersRef.current.onSelectValidator(row.v.id)
          })
          .addTo(group)
      }
    }

    overlaysRef.current = group
    return () => {
      group.remove()
      if (overlaysRef.current === group) overlaysRef.current = null
    }
  }, [
    jurisdictions,
    subJurisdictions,
    rows,
    bindings,
    task,
    taskJurisdiction,
    layers,
    selectedCountryCode,
    selectedCityName,
    selectedValidatorId,
  ])

  // 4. Fly to selected country / city / task / world.
  useEffect(() => {
    const map = mapRef.current
    if (!map || focus.nonce === 0) return
    if (focus.kind === 'city' && focus.lat !== undefined && focus.lon !== undefined) {
      map.flyTo([focus.lat, focus.lon], focus.zoom ?? 6.25, { duration: 0.9 })
      return
    }
    if (focus.kind === 'world') {
      map.flyTo([20, 8], 2, { duration: 0.8 })
      return
    }
    if (focus.kind === 'task' && task) {
      if (task.radiusM > 0) {
        const lat = task.centerLatE7 / 1e7
        const lon = task.centerLonE7 / 1e7
        const dLat = (task.radiusM / 111_320) * 1.15
        const dLon = (task.radiusM / (111_320 * Math.max(0.25, Math.cos((lat * Math.PI) / 180)))) * 1.15
        map.flyToBounds(
          L.latLngBounds([
            [lat - dLat, lon - dLon],
            [lat + dLat, lon + dLon],
          ]),
          { padding: [24, 24], duration: 0.9 },
        )
        return
      }
      if (taskJurisdiction) {
        map.flyToBounds(L.latLngBounds([[taskJurisdiction.bounds[1], taskJurisdiction.bounds[0]], [taskJurisdiction.bounds[3], taskJurisdiction.bounds[2]]]), {
          padding: [24, 24],
          duration: 0.9,
          maxZoom: 5.5,
        })
        return
      }
      map.flyTo([20, 8], 2, { duration: 0.8 })
      return
    }
    if (focus.kind === 'country' && focus.code) {
      const feature = countries?.features.find((item) => item.properties.code === focus.code)
      const bounds = featureBounds(feature)
      if (bounds) {
        map.flyToBounds(L.latLngBounds([[bounds[1], bounds[0]], [bounds[3], bounds[2]]]), {
          padding: [26, 26],
          duration: 0.9,
          maxZoom: 6.5,
        })
      }
      return
    }
    if (focus.kind === 'sub' && focus.code) {
      const feature = subJurisdictions?.features.find((item) => item.properties.code === focus.code)
      if (!feature) return
      const bounds = featureBounds(feature)
      const hasArea = bounds !== null && (bounds[2] - bounds[0] > 0.01 || bounds[3] - bounds[1] > 0.01)
      if (bounds && hasArea) {
        map.flyToBounds(L.latLngBounds([[bounds[1], bounds[0]], [bounds[3], bounds[2]]]), {
          padding: [30, 30],
          duration: 0.9,
          maxZoom: 12,
        })
      } else {
        const [lon, lat] = feature.properties.centroid
        map.flyTo([lat, lon], focus.zoom ?? 11, { duration: 0.9 })
      }
    }
  }, [focus, countries, subJurisdictions, task, taskJurisdiction])

  return <div ref={containerRef} className="netx-leaflet" role="application" aria-label="Interactive world map" />
}
