import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AXIS_COLORS,
  GIZMO_RADIUS,
  hitTestGizmo,
  projectGizmoAxes,
  type AxisId,
  type GizmoEndpoint,
  type NavigationFrame,
  type Vec3,
} from '../../lib/navigation'

interface NavigationGizmoProps {
  axes: [Vec3, Vec3, Vec3]
  frame: NavigationFrame
  size?: number
  onDragStart: () => void
  onDrag: (dx: number, dy: number) => void
  onDragEnd: () => void
  onAxisClick: (axis: AxisId, sign: 1 | -1) => void
}

const CANVAS_SIZE = 104

/**
 * Live 3D orientation widget. Draws the three axes with a lightweight
 * perspective projection directly from the camera's actual right/up/forward
 * basis (no static illustration, no extra 3D library dependency).
 */
export default function NavigationGizmo({
  axes,
  frame,
  size = CANVAS_SIZE,
  onDragStart,
  onDrag,
  onDragEnd,
  onAxisClick,
}: NavigationGizmoProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [hover, setHover] = useState<string | null>(null)
  const pointerRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    lastX: number
    lastY: number
    hit: GizmoEndpoint | null
    moved: boolean
  } | null>(null)

  const center = size / 2
  const radius = GIZMO_RADIUS * (size / CANVAS_SIZE)
  const endpoints = useMemo(
    () =>
      projectGizmoAxes(axes, {
        centerX: center,
        centerY: center,
        radius,
        size,
      }),
    [axes, center, radius, size],
  )
  const ordered = useMemo(
    () => endpoints.slice().sort((a, b) => b.depth - a.depth),
    [endpoints],
  )

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const backing = Math.round(size * dpr)
    if (canvas.width !== backing) canvas.width = backing
    if (canvas.height !== backing) canvas.height = backing
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size, size)

    // Subtle 3D sphere ring and center origin.
    ctx.beginPath()
    ctx.arc(center, center, radius * 0.92, 0, Math.PI * 2)
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    ctx.lineWidth = 1
    ctx.stroke()

    // Draw the negative half of each axis first, dashed and dimmer.
    for (const endpoint of ordered) {
      const isHovered = hover === endpoint.id
      const color = AXIS_COLORS[endpoint.axis]
      const isPositive = endpoint.sign > 0
      ctx.globalAlpha = isPositive ? 1 : 0.55
      ctx.beginPath()
      ctx.moveTo(center, center)
      ctx.lineTo(endpoint.x, endpoint.y)
      ctx.strokeStyle = color
      ctx.lineWidth = isHovered ? 3 : 2
      if (!isPositive) ctx.setLineDash([3, 3])
      else ctx.setLineDash([])
      ctx.stroke()
      ctx.setLineDash([])
    }

    // Draw endpoints far to near; positive endpoints are filled discs, negative
    // endpoints are hollow rings so both directions stay distinguishable.
    for (const endpoint of ordered) {
      const isHovered = hover === endpoint.id
      const color = AXIS_COLORS[endpoint.axis]
      const r = Math.max(4, 5.5 * endpoint.scale) + (isHovered ? 1.5 : 0)
      const isPositive = endpoint.sign > 0
      ctx.globalAlpha = 1
      ctx.beginPath()
      ctx.arc(endpoint.x, endpoint.y, r, 0, Math.PI * 2)
      if (isPositive) {
        ctx.fillStyle = color
        ctx.fill()
        ctx.strokeStyle = isHovered ? '#ffffff' : 'rgba(255,255,255,0.7)'
        ctx.lineWidth = isHovered ? 2 : 1
        ctx.stroke()
      } else {
        ctx.fillStyle = 'rgba(8,18,28,0.88)'
        ctx.fill()
        ctx.strokeStyle = color
        ctx.lineWidth = isHovered ? 2.4 : 1.6
        ctx.stroke()
      }
      // Label with a dark halo for contrast on imagery.
      const labelX = endpoint.labelX
      const labelY = endpoint.labelY
      ctx.font = `700 ${isPositive ? 10 : 9}px ui-sans-serif, system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.lineWidth = 3
      ctx.strokeStyle = 'rgba(4,10,16,0.85)'
      ctx.strokeText(endpoint.label, labelX, labelY)
      ctx.fillStyle = isHovered ? '#ffffff' : color
      ctx.fillText(endpoint.label, labelX, labelY)
    }

    ctx.globalAlpha = 1
    ctx.beginPath()
    ctx.arc(center, center, 3.2, 0, Math.PI * 2)
    ctx.fillStyle = '#f8fafc'
    ctx.fill()
    ctx.strokeStyle = 'rgba(8,18,28,0.9)'
    ctx.lineWidth = 1.2
    ctx.stroke()
  }, [ordered, center, radius, size, hover])

  const localPoint = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width) * size,
      y: ((event.clientY - rect.top) / rect.height) * size,
    }
  }

  const endInteraction = (event?: React.PointerEvent<HTMLCanvasElement>) => {
    const state = pointerRef.current
    if (!state) return
    pointerRef.current = null
    if (event && event.currentTarget.hasPointerCapture(state.pointerId)) {
      event.currentTarget.releasePointerCapture(state.pointerId)
    }
    if (!state.moved && state.hit) {
      onAxisClick(state.hit.axis, state.hit.sign)
    }
    onDragEnd()
  }

  return (
    <div className="nav-gizmo-wrap">
      <canvas
        ref={canvasRef}
        className="nav-gizmo-canvas"
        width={size}
        height={size}
        style={{ width: size, height: size }}
        role="img"
        aria-label={`3D orientation gizmo (${frame} axes). Drag to orbit; click an axis endpoint to snap the view.`}
        title={`Orientation (${frame}) · drag to orbit · click ±X/±Y/±Z to snap`}
        onPointerDown={(event) => {
          if (event.button !== 0 && event.pointerType === 'mouse') return
          event.preventDefault()
          event.stopPropagation()
          const point = localPoint(event)
          const hit = hitTestGizmo(endpoints, point.x, point.y)
          pointerRef.current = {
            pointerId: event.pointerId,
            startX: point.x,
            startY: point.y,
            lastX: point.x,
            lastY: point.y,
            hit,
            moved: false,
          }
          event.currentTarget.setPointerCapture(event.pointerId)
          onDragStart()
        }}
        onPointerMove={(event) => {
          const point = localPoint(event)
          const state = pointerRef.current
          if (!state) {
            const hit = hitTestGizmo(endpoints, point.x, point.y)
            setHover(hit?.id ?? null)
            return
          }
          const dx = point.x - state.lastX
          const dy = point.y - state.lastY
          state.lastX = point.x
          state.lastY = point.y
          if (
            !state.moved &&
            Math.hypot(point.x - state.startX, point.y - state.startY) > 3
          ) {
            state.moved = true
            setHover(null)
          }
          if (state.moved && (dx !== 0 || dy !== 0)) {
            onDrag(dx, dy)
          }
        }}
        onPointerUp={(event) => {
          event.preventDefault()
          event.stopPropagation()
          endInteraction(event)
        }}
        onPointerCancel={(event) => {
          event.stopPropagation()
          if (pointerRef.current) {
            pointerRef.current.hit = null
            endInteraction(event)
          }
        }}
        onPointerLeave={() => {
          if (!pointerRef.current) setHover(null)
        }}
        onLostPointerCapture={() => {
          if (pointerRef.current) {
            pointerRef.current.hit = null
            endInteraction()
          }
        }}
      />
      <span className="nav-gizmo-frame" aria-hidden="true">
        {frame}
      </span>
    </div>
  )
}
