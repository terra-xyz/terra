// Professional 3D viewport navigation math and state helpers.
// Pure functions only — no Cesium/DOM imports so they can be unit tested in
// Node and reused by the Cesium world, the Three.js fallback, and the HUD.

import type { TranslationKey } from './locale'

export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface ViewBasis {
  /** Camera right vector in the chosen local/world frame. */
  right: Vec3
  /** Camera up vector. */
  up: Vec3
  /** Camera forward/direction vector (from camera toward the target). */
  direction: Vec3
}

export type NavigationMode = 'orbit' | 'free' | 'ground' | 'object'
export type NavigationFrame = 'ENU' | 'ECEF'
export type OrbitDirection = 'left' | 'right' | 'up' | 'down'
export type PanDirection =
  | 'east'
  | 'west'
  | 'north'
  | 'south'
  | 'up'
  | 'down'
  | 'forward'
  | 'back'
  | 'left'
  | 'right'

export type ViewPreset =
  | 'top'
  | 'bottom'
  | 'front'
  | 'back'
  | 'left'
  | 'right'
  | 'north'
  | 'south'
  | 'home'

export interface CameraSnapshot {
  longitude: number
  latitude: number
  height: number
  heading: number
  pitch: number
  roll: number
  mode: NavigationMode
  frame: NavigationFrame
  speed: number
  /** Three axis vectors already transformed into camera view coordinates:
   *  x = screen-right, y = screen-up, z = into-screen (camera forward). */
  gizmoAxes: [Vec3, Vec3, Vec3]
  /** Current geographic orbit/inspection target (if defined). */
  target: { longitude: number; latitude: number } | null
}

export interface NavigationModeSpec {
  id: NavigationMode
  labelKey: TranslationKey
  frame: NavigationFrame
}

export const NAVIGATION_MODES: NavigationModeSpec[] = [
  { id: 'orbit', labelKey: 'navOrbitMode', frame: 'ECEF' },
  { id: 'free', labelKey: 'navFreeMode', frame: 'ECEF' },
  { id: 'ground', labelKey: 'navGroundMode', frame: 'ENU' },
  { id: 'object', labelKey: 'navObjectMode', frame: 'ENU' },
]

export interface ViewPresetSpec {
  id: ViewPreset
  labelKey: TranslationKey
}

export const VIEW_PRESETS: ViewPresetSpec[] = [
  { id: 'top', labelKey: 'navPresetTop' },
  { id: 'front', labelKey: 'navPresetFront' },
  { id: 'right', labelKey: 'navPresetRight' },
  { id: 'bottom', labelKey: 'navPresetBottom' },
  { id: 'back', labelKey: 'navPresetBack' },
  { id: 'left', labelKey: 'navPresetLeft' },
  { id: 'north', labelKey: 'navPresetNorth' },
  { id: 'south', labelKey: 'navPresetSouth' },
  { id: 'home', labelKey: 'navPresetHome' },
]

export const AXIS_IDS = ['X', 'Y', 'Z'] as const
export type AxisId = (typeof AXIS_IDS)[number]

export const AXIS_COLORS: Record<AxisId, string> = {
  X: '#ef4444',
  Y: '#22c55e',
  Z: '#3b82f6',
}

export const SPEED_MIN = 0.25
export const SPEED_MAX = 8
export const SPEED_STEP = 0.25
export const ORBIT_SENSITIVITY = 0.35 // degrees per pointer pixel at 1× speed
export const PAN_SENSITIVITY = 0.3 // degrees per pointer pixel at 1× speed (touch/mouse look)
export const GIZMO_RADIUS = 30

const DEG2RAD = Math.PI / 180

export function vec3(x: number, y: number, z: number): Vec3 {
  return { x, y, z }
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return vec3(a.x + b.x, a.y + b.y, a.z + b.z)
}

export function subtract(a: Vec3, b: Vec3): Vec3 {
  return vec3(a.x - b.x, a.y - b.y, a.z - b.z)
}

export function scale(v: Vec3, s: number): Vec3 {
  return vec3(v.x * s, v.y * s, v.z * s)
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return vec3(
    a.y * b.z - a.z * b.y,
    a.z * b.x - a.x * b.z,
    a.x * b.y - a.y * b.x,
  )
}

export function length(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z)
}

export function normalize(v: Vec3): Vec3 {
  const len = length(v)
  if (len < 1e-12) return vec3(0, 0, 0)
  return vec3(v.x / len, v.y / len, v.z / len)
}

/** Normalize an angle in degrees to (-180, 180]. */
export function normalizeDegrees(angle: number): number {
  let value = angle % 360
  if (value <= -180) value += 360
  if (value > 180) value -= 360
  return value
}

/** Normalize an angle in degrees to [0, 360). */
export function normalizeDegrees360(angle: number): number {
  const value = angle % 360
  return value < 0 ? value + 360 : value
}

/** Shortest signed delta from `from` to `to` in degrees. */
export function shortestAngleDelta(from: number, to: number): number {
  return normalizeDegrees(to - from)
}

export function clampPitch(pitchDeg: number): number {
  return Math.max(-89.9, Math.min(89.9, pitchDeg))
}

export function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1
  const snapped = Math.round(speed / SPEED_STEP) * SPEED_STEP
  return Math.max(SPEED_MIN, Math.min(SPEED_MAX, snapped))
}

export function frameForMode(mode: NavigationMode): NavigationFrame {
  return mode === 'ground' || mode === 'object' ? 'ENU' : 'ECEF'
}

export function nextSpeed(speed: number, direction: 1 | -1): number {
  return clampSpeed(speed + direction * SPEED_STEP)
}

/**
 * Convert Cesium-style heading/pitch/roll (degrees) into the local ENU view
 * basis. heading 0 looks north, positive heading rotates toward east; pitch
 * -90 looks straight down. The returned vectors are in local ENU coordinates
 * (X = east, Y = north, Z = up).
 */
export function headingPitchBasis(
  headingDeg: number,
  pitchDeg: number,
  rollDeg = 0,
): ViewBasis {
  const h = headingDeg * DEG2RAD
  const p = pitchDeg * DEG2RAD
  const r = rollDeg * DEG2RAD
  const cp = Math.cos(p)
  const direction = vec3(Math.sin(h) * cp, Math.cos(h) * cp, Math.sin(p))
  let right = normalize(vec3(Math.cos(h), -Math.sin(h), 0))
  let up = normalize(cross(right, direction))
  if (Math.abs(rollDeg) > 1e-12) {
    const cr = Math.cos(r)
    const sr = Math.sin(r)
    const rolledRight = add(scale(right, cr), scale(up, sr))
    const rolledUp = add(scale(right, -sr), scale(up, cr))
    right = rolledRight
    up = rolledUp
  }
  return { right, up, direction }
}

/** Camera offset from an orbit target in the target's local ENU frame. */
export function orbitLocalOffset(
  headingDeg: number,
  pitchDeg: number,
  range: number,
): Vec3 {
  const basis = headingPitchBasis(headingDeg, pitchDeg)
  return scale(basis.direction, -range)
}

export interface PresetPose {
  heading: number
  pitch: number
}

/** Resolve a named view preset to heading/pitch around the current target. */
export function presetHeadingPitch(
  preset: Exclude<ViewPreset, 'home'>,
  currentHeading: number,
  currentPitch: number,
): PresetPose {
  switch (preset) {
    case 'top':
      return { heading: 0, pitch: -89.9 }
    case 'bottom':
      return { heading: 0, pitch: 89.9 }
    case 'front':
      return { heading: 0, pitch: -30 }
    case 'back':
      return { heading: 180, pitch: -30 }
    case 'left':
      // Viewing from the west toward the east (camera looks east).
      return { heading: 90, pitch: -30 }
    case 'right':
      // Viewing from the east toward the west (camera looks west).
      return { heading: -90, pitch: -30 }
    case 'north':
      return {
        heading: 0,
        pitch: currentPitch <= -5 ? clampPitch(currentPitch) : -30,
      }
    case 'south':
      return {
        heading: 180,
        pitch: currentPitch <= -5 ? clampPitch(currentPitch) : -30,
      }
  }
  return { heading: normalizeDegrees(currentHeading), pitch: clampPitch(currentPitch) }
}

export interface OrbitDelta {
  headingDelta: number
  pitchDelta: number
}

/** Translate pointer drag pixels into orbit heading/pitch deltas. */
export function orbitDeltaFromDrag(
  dx: number,
  dy: number,
  speed = 1,
): OrbitDelta {
  return {
    headingDelta: -dx * ORBIT_SENSITIVITY * speed,
    pitchDelta: dy * ORBIT_SENSITIVITY * speed,
  }
}

/** Translate one-finger pan pixels into world pan metres at a given height. */
export function panMetersFromDrag(
  dx: number,
  dy: number,
  heightM: number,
  viewportHeightPx: number,
): { east: number; north: number } {
  const h = Math.max(0.01, heightM)
  const vh = Math.max(1, viewportHeightPx)
  // Approximate metres per pixel for a 60° vertical field of view.
  const metresPerPixel = (2 * h * Math.tan(30 * DEG2RAD)) / vh
  return { east: -dx * metresPerPixel, north: dy * metresPerPixel }
}

/** Movement step in metres per animation frame (normalized to 60 fps). */
export function movementStepMeters(
  altitudeM: number,
  speedMultiplier: number,
  mode: NavigationMode,
  deltaMs = 16.667,
): number {
  const altitude = Math.max(0.01, Number.isFinite(altitudeM) ? altitudeM : 1)
  const base = Math.max(0.001, altitude * (mode === 'ground' ? 0.0008 : 0.0015))
  const modeScale = mode === 'ground' ? 0.65 : mode === 'object' ? 0.85 : 1
  return base * modeScale * clampSpeed(speedMultiplier) * (deltaMs / 16.667)
}

export interface GizmoEndpoint {
  id: string
  axis: AxisId
  sign: 1 | -1
  label: string
  x: number
  y: number
  /** Label position; separated for overlapping +/− endpoints. */
  labelX: number
  labelY: number
  scale: number
  depth: number
}

export interface GizmoProjectionOptions {
  centerX?: number
  centerY?: number
  radius?: number
  perspectiveDistance?: number
  /** Canvas size used to keep labels inside the widget bounds. */
  size?: number
}

/**
 * Project axis vectors into 2D gizmo endpoints. Inputs are in camera view
 * coordinates: +x right, +y up, +z into the screen. Positive and negative
 * directions are both returned; a perspective scale gives depth feedback.
 */
export function projectGizmoAxes(
  viewAxes: readonly [Vec3, Vec3, Vec3],
  options: GizmoProjectionOptions = {},
): GizmoEndpoint[] {
  const centerX = options.centerX ?? 0
  const centerY = options.centerY ?? 0
  const radius = options.radius ?? GIZMO_RADIUS
  const distance = options.perspectiveDistance ?? 3.5
  const size = options.size ?? 104
  const clampCoord = (value: number) => Math.max(10, Math.min(size - 10, value))
  const endpoints: GizmoEndpoint[] = []
  viewAxes.forEach((axis, index) => {
    const axisId = AXIS_IDS[index]
    if (!axisId) return
    for (const sign of [1, -1] as const) {
      const v = scale(axis, sign)
      const scaleFactor = distance / Math.max(0.4, distance + v.z)
      const x = centerX + v.x * radius * scaleFactor
      const y = centerY - v.y * radius * scaleFactor
      const dx = x - centerX
      const dy = y - centerY
      const projectedLength = Math.hypot(dx, dy)
      const markerRadius = Math.max(4, 5.5 * scaleFactor)
      let labelX: number
      let labelY: number
      if (projectedLength < 6) {
        // Axis pointing toward/away from the camera: separate the labels so
        // both +axis and −axis remain readable and clickable.
        labelX = x + (sign > 0 ? 12 : -12)
        labelY = y + (sign > 0 ? -12 : 12)
      } else {
        labelX = x + (dx / projectedLength) * (markerRadius + 6)
        labelY = y + (dy / projectedLength) * (markerRadius + 6)
      }
      endpoints.push({
        id: `${axisId}${sign > 0 ? '+' : '-'}`,
        axis: axisId,
        sign,
        label: `${sign > 0 ? '+' : '−'}${axisId}`,
        x,
        y,
        labelX: clampCoord(labelX),
        labelY: clampCoord(labelY),
        scale: scaleFactor,
        depth: v.z,
      })
    }
  })
  return endpoints
}

/** Hit-test a pointer position against gizmo endpoints; nearest centre wins. */
export function hitTestGizmo(
  endpoints: readonly GizmoEndpoint[],
  px: number,
  py: number,
  baseHitRadius = 10,
): GizmoEndpoint | null {
  let best: GizmoEndpoint | null = null
  let bestScore = Infinity
  for (const endpoint of endpoints) {
    const radius = Math.max(8, baseHitRadius * endpoint.scale)
    const dist = Math.hypot(px - endpoint.x, py - endpoint.y)
    const labelDist = Math.hypot(px - endpoint.labelX, py - endpoint.labelY)
    const hit = Math.min(dist / radius, labelDist / (baseHitRadius * 0.95))
    if (hit > 1) continue
    const score = hit + endpoint.depth * 0.02
    if (score < bestScore) {
      bestScore = score
      best = endpoint
    }
  }
  return best
}

/** Camera-space axes for the orientation gizmo from a world->view basis. */
export function projectWorldAxesToView(
  worldAxes: readonly [Vec3, Vec3, Vec3],
  basis: ViewBasis,
): [Vec3, Vec3, Vec3] {
  const convert = (axis: Vec3): Vec3 =>
    vec3(dot(axis, basis.right), dot(axis, basis.up), dot(axis, basis.direction))
  return [convert(worldAxes[0]), convert(worldAxes[1]), convert(worldAxes[2])]
}

/** Identity local ENU axes used for the frame selector. */
export const ENU_AXES: readonly [Vec3, Vec3, Vec3] = [
  vec3(1, 0, 0),
  vec3(0, 1, 0),
  vec3(0, 0, 1),
]

export const ECEF_AXES: readonly [Vec3, Vec3, Vec3] = ENU_AXES

export function formatNavigationSpeed(speed: number): string {
  return `${clampSpeed(speed).toFixed(2).replace(/\.00$/, '')}×`
}

export function formatHeadingDegrees(heading: number): string {
  return `${Math.round(normalizeDegrees360(heading))}°`
}

export function formatAngleDegrees(angle: number, digits = 1): string {
  const threshold = 0.5 * 10 ** -digits
  const clean = Math.abs(angle) < threshold ? 0 : angle
  return `${clean.toFixed(digits)}°`
}
