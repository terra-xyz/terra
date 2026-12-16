import { describe, expect, it } from 'vitest'
import {
  AXIS_IDS,
  clampPitch,
  clampSpeed,
  formatAngleDegrees,
  frameForMode,
  headingPitchBasis,
  hitTestGizmo,
  movementStepMeters,
  nextSpeed,
  normalizeDegrees,
  orbitDeltaFromDrag,
  orbitLocalOffset,
  panMetersFromDrag,
  presetHeadingPitch,
  projectGizmoAxes,
  projectWorldAxesToView,
  shortestAngleDelta,
  vec3,
  type ViewBasis,
} from './navigation'

describe('navigation coordinate transformations', () => {
  it('maps heading/pitch to ENU camera basis vectors', () => {
    const north = headingPitchBasis(0, 0)
    expect(north.direction.x).toBeCloseTo(0, 9)
    expect(north.direction.y).toBeCloseTo(1, 9)
    expect(north.direction.z).toBeCloseTo(0, 9)
    expect(north.right.x).toBeCloseTo(1, 9)
    expect(north.up.z).toBeCloseTo(1, 9)

    const east = headingPitchBasis(90, 0)
    expect(east.direction.x).toBeCloseTo(1, 9)
    expect(east.direction.y).toBeCloseTo(0, 9)
    expect(east.right.y).toBeCloseTo(-1, 9)

    const top = headingPitchBasis(0, -90)
    expect(top.direction.z).toBeCloseTo(-1, 9)
    expect(top.up.y).toBeCloseTo(1, 9)
  })

  it('applies roll around the view direction', () => {
    const rolled = headingPitchBasis(0, 0, 90)
    expect(rolled.direction.y).toBeCloseTo(1, 9)
    expect(rolled.right.z).toBeCloseTo(1, 9)
  })

  it('places the camera opposite the view direction around an orbit target', () => {
    const offset = orbitLocalOffset(0, -30, 100)
    expect(offset.x).toBeCloseTo(0, 8)
    expect(offset.y).toBeCloseTo(-86.6025, 3)
    expect(offset.z).toBeCloseTo(50, 3)
  })

  it('projects world axes into camera space', () => {
    const basis: ViewBasis = {
      right: vec3(1, 0, 0),
      up: vec3(0, 0, 1),
      direction: vec3(0, 1, 0),
    }
    const projected = projectWorldAxesToView(
      [vec3(1, 0, 0), vec3(0, 1, 0), vec3(0, 0, 1)],
      basis,
    )
    expect(projected[0]).toEqual(vec3(1, 0, 0))
    expect(projected[1]).toEqual(vec3(0, 0, 1))
    expect(projected[2]).toEqual(vec3(0, 1, 0))
  })
})

describe('orientation gizmo projection and hit testing', () => {
  const axes: [ReturnType<typeof vec3>, ReturnType<typeof vec3>, ReturnType<typeof vec3>] = [
    vec3(1, 0, 0),
    vec3(0, 1, 0),
    vec3(0, 0, 1),
  ]

  it('returns both positive and negative endpoints for every axis', () => {
    const endpoints = projectGizmoAxes(axes, { centerX: 50, centerY: 50, radius: 30 })
    expect(endpoints).toHaveLength(AXIS_IDS.length * 2)
    expect(endpoints.map((e) => e.id).sort()).toEqual(['X+', 'X-', 'Y+', 'Y-', 'Z+', 'Z-'])
    const xPlus = endpoints.find((e) => e.id === 'X+')!
    expect(xPlus.x).toBeGreaterThan(50)
    expect(xPlus.y).toBeCloseTo(50, 8)
    const yPlus = endpoints.find((e) => e.id === 'Y+')!
    expect(yPlus.x).toBeCloseTo(50, 8)
    expect(yPlus.y).toBeLessThan(50)
  })

  it('prefers closer perspective-scaled endpoint in hit testing', () => {
    const endpoints = projectGizmoAxes(axes, { centerX: 50, centerY: 50, radius: 30 })
    const xPlus = endpoints.find((e) => e.id === 'X+')!
    const hit = hitTestGizmo(endpoints, xPlus.x + 1, xPlus.y - 1)
    expect(hit?.id).toBe('X+')
    expect(hitTestGizmo(endpoints, 0, 0)).toBeNull()
  })

  it('separates opposite endpoints that project onto the same point', () => {
    const endpoints = projectGizmoAxes(axes, {
      centerX: 52,
      centerY: 52,
      radius: 30,
      size: 104,
    })
    const zPlus = endpoints.find((e) => e.id === 'Z+')!
    const zMinus = endpoints.find((e) => e.id === 'Z-')!
    expect(Math.hypot(zPlus.x - zMinus.x, zPlus.y - zMinus.y)).toBeLessThan(1)
    expect(Math.hypot(zPlus.labelX - zMinus.labelX, zPlus.labelY - zMinus.labelY)).toBeGreaterThan(10)
    expect(hitTestGizmo(endpoints, zPlus.labelX, zPlus.labelY)?.id).toBe('Z+')
    expect(hitTestGizmo(endpoints, zMinus.labelX, zMinus.labelY)?.id).toBe('Z-')
  })
})

describe('presets, orbit and movement state', () => {
  it('maps every preset to a well-defined heading/pitch', () => {
    expect(presetHeadingPitch('top', 25, -20)).toEqual({ heading: 0, pitch: -89.9 })
    expect(presetHeadingPitch('bottom', 25, -20)).toEqual({ heading: 0, pitch: 89.9 })
    expect(presetHeadingPitch('front', 25, -20)).toEqual({ heading: 0, pitch: -30 })
    expect(presetHeadingPitch('back', 25, -20)).toEqual({ heading: 180, pitch: -30 })
    expect(presetHeadingPitch('left', 25, -20)).toEqual({ heading: 90, pitch: -30 })
    expect(presetHeadingPitch('right', 25, -20)).toEqual({ heading: -90, pitch: -30 })
    expect(presetHeadingPitch('north', 25, -45)).toEqual({ heading: 0, pitch: -45 })
    expect(presetHeadingPitch('south', 25, -45)).toEqual({ heading: 180, pitch: -45 })
    expect(presetHeadingPitch('north', 25, 30)).toEqual({ heading: 0, pitch: -30 })
  })

  it('converts drag px to orbit deltas and clamps pitch', () => {
    const delta = orbitDeltaFromDrag(10, 5, 2)
    expect(delta.headingDelta).toBeCloseTo(-7, 6)
    expect(delta.pitchDelta).toBeCloseTo(3.5, 6)
    expect(clampPitch(-120)).toBe(-89.9)
    expect(clampPitch(120)).toBe(89.9)
    expect(normalizeDegrees(540)).toBe(180)
    expect(normalizeDegrees(-540)).toBe(180)
    expect(shortestAngleDelta(170, -170)).toBe(20)
  })

  it('scales movement by camera altitude, mode and speed', () => {
    const base = movementStepMeters(100, 1, 'free')
    expect(base).toBeGreaterThan(0)
    expect(movementStepMeters(100, 2, 'free')).toBeCloseTo(base * 2, 9)
    expect(movementStepMeters(100, 1, 'ground')).toBeLessThan(base)
    expect(movementStepMeters(100, 1, 'free', 33.334)).toBeCloseTo(base * 2, 6)
    expect(movementStepMeters(0.01, 1, 'free')).toBeGreaterThan(0)
    expect(clampSpeed(0.01)).toBe(0.25)
    expect(clampSpeed(99)).toBe(8)
    expect(nextSpeed(1, 1)).toBe(1.25)
    expect(nextSpeed(0.25, -1)).toBe(0.25)
  })

  it('formats angles without negative zero', () => {
    expect(formatAngleDegrees(-0, 0)).toBe('0°')
    expect(formatAngleDegrees(-30.2, 0)).toBe('-30°')
  })

  it('defines frames per navigation mode and pan signs', () => {
    expect(frameForMode('orbit')).toBe('ECEF')
    expect(frameForMode('free')).toBe('ECEF')
    expect(frameForMode('ground')).toBe('ENU')
    expect(frameForMode('object')).toBe('ENU')
    const pan = panMetersFromDrag(10, 10, 1000, 900)
    expect(pan.east).toBeLessThan(0)
    expect(pan.north).toBeGreaterThan(0)
  })
})
