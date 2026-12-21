interface Props {
  size?: number
  className?: string
}

// Terra logo — symmetric isometric cube with red wireframe edges, bolder core
// lines meeting at the centre node. Matches the welcome mark and favicon.
export default function TerraLogo({ size = 34, className }: Props) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      role="img"
      aria-label="Terra"
    >
      <path
        d="M24 4 40.8 13.6 24 23.2 7.2 13.6Z"
        fill="#ef4444"
        fillOpacity=".14"
        stroke="#ff5a5f"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d="M7.2 13.6 24 23.2V43.2L7.2 33.6Z"
        fill="#ef4444"
        fillOpacity=".09"
        stroke="#ff5a5f"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d="M40.8 13.6 24 23.2V43.2L40.8 33.6Z"
        fill="#ef4444"
        fillOpacity=".14"
        stroke="#ff5a5f"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d="M24 23.2 7.2 13.6M24 23.2l16.8-9.6M24 23.2v20"
        stroke="#ff3b41"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <circle cx="24" cy="23.2" r="3.5" fill="#120607" stroke="#ff3b41" strokeWidth="2.4" />
    </svg>
  )
}
