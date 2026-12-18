interface Props {
  size?: number
  className?: string
}

// Cube logo: the three cube faces use the exact path data from the welcome
// page cube. Border lines are simple edge strokes (stroke traces each
// polygon outline), rendered in a dark theme via `.cube-logo` CSS rules.
export default function CubeLogo({ size = 34, className }: Props) {
  return (
    <svg
      className={className ? `cube-logo ${className}` : 'cube-logo'}
      width={size}
      height={size}
      viewBox="152 138 72 76"
      fill="none"
      role="img"
      aria-label="Terra cube"
    >
      <path className="cube-face cube-left" d="M152,156 L188,174 L188,214 L152,196 Z" />
      <path className="cube-face cube-right" d="M224,156 L188,174 L188,214 L224,196 Z" />
      <path className="cube-top" d="M188,138 L224,156 L188,174 L152,156 Z" />
    </svg>
  )
}
