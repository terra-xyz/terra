// Pure Cesium/globe helper functions extracted from TerraGlobe.
//
// Keeping camera/ground/entity helpers here keeps the globe component focused
// on lifecycle and effects without changing behaviour.
import {
  Cartesian2,
  Cartesian3,
  Cartographic,
  CesiumWidget,
  Matrix4,
  Transforms,
  UrlTemplateImageryProvider,
} from 'cesium'
import { clampZoomHeight } from '../../lib/lod'
import { headingPitchBasis, type Vec3 } from '../../lib/navigation'

export function basemapProvider(
  style: 'imagery' | 'terrain' | 'osm',
  maxLevel: number,
): UrlTemplateImageryProvider {
  if (style === 'osm') {
    return new UrlTemplateImageryProvider({
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      maximumLevel: Math.min(19, maxLevel),
      credit: '© OpenStreetMap contributors',
    })
  }
  if (style === 'terrain') {
    return new UrlTemplateImageryProvider({
      url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
      maximumLevel: Math.min(19, maxLevel),
      credit: '© OpenTopoMap contributors, SRTM · map data © OpenStreetMap contributors',
    })
  }
  return new UrlTemplateImageryProvider({
    // Keyless Esri World Imagery — free satellite tiles, no API key needed.
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maximumLevel: Math.min(19, maxLevel),
    credit: 'Esri, Maxar, Earthstar Geographics, and the GIS User Community',
  })
}

export function removeEntitiesByIdPrefix(viewer: CesiumWidget, prefixes: string[]): void {
  const doomed = viewer.entities.values.filter((entity) =>
    prefixes.some((prefix) => String(entity.id).startsWith(prefix)),
  )
  for (const entity of doomed) viewer.entities.remove(entity)
}

/** Resolve the entity/primitive id from a Cesium scene.pick result. Entity
 *  picks expose the Entity object as `picked.id`; primitive picks expose their
 *  string id directly. */
export function pickedIdOf(picked: unknown): string {
  if (!picked || typeof picked !== 'object') return ''
  const id = (picked as { id?: unknown }).id
  if (id == null) return ''
  if (typeof id === 'object' && typeof (id as { id?: unknown }).id === 'string') {
    return (id as { id: string }).id
  }
  if (typeof id === 'string') return id
  return ''
}

export function groundTargetFallback(viewer: CesiumWidget): Cartesian3 {
  const carto = viewer.camera.positionCartographic
  return Cartesian3.fromRadians(carto.longitude, carto.latitude, 0)
}

/**
 * Pick a ground point, preferring the actual terrain mesh when relief is
 * active so orbit/zoom targets stay on the visible surface.
 */
export function pickGroundTarget(viewer: CesiumWidget, pixel: Cartesian2): Cartesian3 | null {
  if (viewer.scene.globe.depthTestAgainstTerrain) {
    const ray = viewer.camera.getPickRay(pixel)
    const hit = ray ? viewer.scene.globe.pick(ray, viewer.scene) : undefined
    if (hit) return hit
  }
  return viewer.camera.pickEllipsoid(pixel, viewer.scene.globe.ellipsoid) ?? null
}

export function viewCenterTarget(viewer: CesiumWidget): Cartesian3 {
  const center = new Cartesian2(
    viewer.canvas.clientWidth / 2,
    viewer.canvas.clientHeight / 2,
  )
  return pickGroundTarget(viewer, center) ?? groundTargetFallback(viewer)
}

export function screenGroundTarget(
  viewer: CesiumWidget,
  clientX: number,
  clientY: number,
): Cartesian3 | null {
  const canvas = viewer.canvas
  const rect = canvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  const pixel = new Cartesian2(
    ((clientX - rect.left) / rect.width) * canvas.clientWidth,
    ((clientY - rect.top) / rect.height) * canvas.clientHeight,
  )
  return pickGroundTarget(viewer, pixel)
}

/**
 * Move the camera along the ray from a ground target toward the current camera
 * while keeping the same view orientation, so the ground point stays under the
 * same cursor pixel. The final ellipsoid height is snapped exactly (to 1 cm at
 * maximum zoom) so repeated wheel/pinch/button attempts always converge to the
 * same readout.
 */
export function setCameraHeight(
  viewer: CesiumWidget,
  desiredHeight: number,
  target?: Cartesian3 | null,
): boolean {
  const camera = viewer.camera
  const ellipsoid = viewer.scene.globe.ellipsoid
  const currentCarto = ellipsoid.cartesianToCartographic(camera.positionWC)
  if (!currentCarto) return false
  const currentHeight = currentCarto.height
  const groundTarget = target ?? viewCenterTarget(viewer)
  let desired = clampZoomHeight(desiredHeight)
  if (viewer.scene.globe.depthTestAgainstTerrain) {
    const targetCarto = ellipsoid.cartesianToCartographic(groundTarget)
    const pickedHeight =
      targetCarto && Number.isFinite(targetCarto.height) ? targetCarto.height : 0
    const sampledHeight = targetCarto
      ? viewer.scene.globe.getHeight(targetCarto)
      : undefined
    const surface = Math.max(
      0,
      pickedHeight,
      sampledHeight !== undefined && Number.isFinite(sampledHeight) ? sampledHeight : 0,
    )
    // Never let wheel/pinch/LOD jumps push the camera into terrain.
    desired = Math.max(desired, surface + 0.01)
  }
  if (Object.is(currentHeight, desired)) return false

  const direction = Cartesian3.clone(camera.directionWC, new Cartesian3())
  const up = Cartesian3.clone(camera.upWC, new Cartesian3())
  const offset = Cartesian3.subtract(camera.positionWC, groundTarget, new Cartesian3())
  const distance = Cartesian3.magnitude(offset)
  if (!Number.isFinite(distance) || distance < 1e-6) {
    const destination = ellipsoid.cartographicToCartesian(
      new Cartographic(currentCarto.longitude, currentCarto.latitude, desired),
    )
    camera.setView({ destination, orientation: { direction, up } })
    viewer.scene.requestRender()
    return true
  }

  const offsetDir = Cartesian3.divideByScalar(offset, distance, new Cartesian3())
  let range = Math.max(1e-5, distance * (desired / Math.max(Math.abs(currentHeight), 1e-6)))
  for (let i = 0; i < 8; i += 1) {
    const candidate = Cartesian3.add(
      groundTarget,
      Cartesian3.multiplyByScalar(offsetDir, range, new Cartesian3()),
      new Cartesian3(),
    )
    const carto = ellipsoid.cartesianToCartographic(candidate)
    if (!carto || !Number.isFinite(carto.height)) break
    const diff = carto.height - desired
    if (Math.abs(diff) < 1e-7) break
    const normal = ellipsoid.geodeticSurfaceNormal(candidate, new Cartesian3())
    const slope = Math.max(0.05, Cartesian3.dot(offsetDir, normal))
    range = Math.max(1e-5, range - diff / slope)
  }
  const candidate = Cartesian3.add(
    groundTarget,
    Cartesian3.multiplyByScalar(offsetDir, range, new Cartesian3()),
    new Cartesian3(),
  )
  const candidateCarto = ellipsoid.cartesianToCartographic(candidate)
  if (!candidateCarto) return false
  // Snap the geodetic height exactly, preserving longitude/latitude.
  const destination = ellipsoid.cartographicToCartesian(
    new Cartographic(candidateCarto.longitude, candidateCarto.latitude, desired),
  )
  camera.setView({ destination, orientation: { direction, up } })
  viewer.scene.requestRender()
  return true
}

export function enuBasisAt(target: Cartesian3): {
  east: Cartesian3
  north: Cartesian3
  up: Cartesian3
} {
  const transform = Transforms.eastNorthUpToFixedFrame(target)
  return {
    east: Matrix4.multiplyByPointAsVector(transform, Cartesian3.UNIT_X, new Cartesian3()),
    north: Matrix4.multiplyByPointAsVector(transform, Cartesian3.UNIT_Y, new Cartesian3()),
    up: Matrix4.multiplyByPointAsVector(transform, Cartesian3.UNIT_Z, new Cartesian3()),
  }
}

export function cameraSpaceAxes(
  viewer: CesiumWidget,
  frame: 'ENU' | 'ECEF',
): [Vec3, Vec3, Vec3] {
  const camera = viewer.camera
  const right = camera.rightWC
  const up = camera.upWC
  const forward = camera.directionWC
  let worldAxes: [Cartesian3, Cartesian3, Cartesian3]
  if (frame === 'ENU') {
    const basis = enuBasisAt(groundTargetFallback(viewer))
    worldAxes = [basis.east, basis.north, basis.up]
  } else {
    worldAxes = [Cartesian3.UNIT_X, Cartesian3.UNIT_Y, Cartesian3.UNIT_Z]
  }
  const viewVec = (axis: Cartesian3): Vec3 => ({
    x: Cartesian3.dot(axis, right),
    y: Cartesian3.dot(axis, up),
    z: Cartesian3.dot(axis, forward),
  })
  return [viewVec(worldAxes[0]), viewVec(worldAxes[1]), viewVec(worldAxes[2])]
}

export function localPose(
  target: Cartesian3,
  headingDeg: number,
  pitchDeg: number,
  range: number,
): { destination: Cartesian3; direction: Cartesian3; up: Cartesian3 } {
  const basis = headingPitchBasis(headingDeg, pitchDeg, 0)
  const transform = Transforms.eastNorthUpToFixedFrame(target)
  const direction = Matrix4.multiplyByPointAsVector(
    transform,
    new Cartesian3(basis.direction.x, basis.direction.y, basis.direction.z),
    new Cartesian3(),
  )
  const up = Matrix4.multiplyByPointAsVector(
    transform,
    new Cartesian3(basis.up.x, basis.up.y, basis.up.z),
    new Cartesian3(),
  )
  Cartesian3.normalize(direction, direction)
  Cartesian3.normalize(up, up)
  const offset = Cartesian3.multiplyByScalar(direction, range, new Cartesian3())
  const destination = Cartesian3.subtract(target, offset, new Cartesian3())
  return { destination, direction, up }
}

export function viewFromWorldAxis(
  target: Cartesian3,
  axisWorld: Cartesian3,
  sign: 1 | -1,
  range: number,
): { destination: Cartesian3; direction: Cartesian3; up: Cartesian3 } {
  const destination = Cartesian3.add(
    target,
    Cartesian3.multiplyByScalar(axisWorld, sign * range, new Cartesian3()),
    new Cartesian3(),
  )
  const direction = Cartesian3.normalize(
    Cartesian3.subtract(target, destination, new Cartesian3()),
    new Cartesian3(),
  )
  const basis = enuBasisAt(target)
  let upHint = basis.up
  if (Math.abs(Cartesian3.dot(upHint, direction)) > 0.97) {
    upHint = basis.north
  }
  let up = Cartesian3.subtract(
    upHint,
    Cartesian3.multiplyByScalar(
      direction,
      Cartesian3.dot(upHint, direction),
      new Cartesian3(),
    ),
    new Cartesian3(),
  )
  if (Cartesian3.magnitude(up) < 1e-6) {
    up = Cartesian3.clone(basis.east)
  }
  Cartesian3.normalize(up, up)
  return { destination, direction, up }
}
