import type { CSSProperties } from 'react'

export interface RadarAxis {
  label: string
  value: number
  display?: string
}

// Sports-style hexagonal radar chart used for validator and jurisdiction scores.
export default function NetworkRadar({
  axes,
  color = 'var(--nx-green)',
  ariaLabel,
}: {
  axes: RadarAxis[]
  color?: string
  ariaLabel: string
}) {
  const W = 270
  const H = 228
  const CX = 135
  const CY = 108
  const R = 68
  const count = Math.max(3, axes.length)
  const angle = (i: number) => -Math.PI / 2 + (i / count) * Math.PI * 2
  const point = (i: number, value: number) => {
    const r = R * Math.max(0, Math.min(100, value)) / 100
    return [CX + Math.cos(angle(i)) * r, CY + Math.sin(angle(i)) * r] as const
  }
  const ring = (frac: number) =>
    Array.from({ length: count }, (_, i) => {
      const x = CX + Math.cos(angle(i)) * R * frac
      const y = CY + Math.sin(angle(i)) * R * frac
      return `${x.toFixed(1)},${y.toFixed(1)}`
    }).join(' ')
  const dataPoints = axes.map((axis, i) => point(i, axis.value))
  const dataPoly = dataPoints.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')

  return (
    <div className="netx-radar" style={{ '--radar-color': color } as CSSProperties}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
        {[0.25, 0.5, 0.75, 1].map((frac) => (
          <polygon key={frac} points={ring(frac)} className="netx-radar-ring" />
        ))}
        {axes.map((axis, i) => {
          const [x, y] = point(i, 100)
          const [lx, ly] = point(i, 118)
          const anchor = Math.abs(lx - CX) < 10 ? 'middle' : lx > CX ? 'start' : 'end'
          return (
            <g key={axis.label}>
              <line x1={CX} y1={CY} x2={x} y2={y} className="netx-radar-axis" />
              <text x={lx} y={ly + 2} textAnchor={anchor} className="netx-radar-label">
                {axis.label}
              </text>
              {axis.display && (
                <text x={lx} y={ly + 13} textAnchor={anchor} className="netx-radar-value">
                  {axis.display}
                </text>
              )}
            </g>
          )
        })}
        <polygon points={dataPoly} className="netx-radar-data" />
        {dataPoints.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="3" className="netx-radar-dot" />
        ))}
      </svg>
    </div>
  )
}
