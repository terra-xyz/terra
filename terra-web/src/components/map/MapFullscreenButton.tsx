import { Maximize2, Minimize2 } from 'lucide-react'
import { useEffect, useState, type RefObject } from 'react'

/**
 * YouTube-style fullscreen toggle for map / 3D view containers.
 * Targets the given element and tracks `fullscreenchange` so the icon updates.
 */
export default function MapFullscreenButton({
  targetRef,
  label = 'Fullscreen map',
  className = '',
}: {
  targetRef: RefObject<HTMLElement | null>
  label?: string
  className?: string
}) {
  const [isFull, setIsFull] = useState(false)

  useEffect(() => {
    const onChange = () => {
      setIsFull(Boolean(targetRef.current) && document.fullscreenElement === targetRef.current)
    }
    document.addEventListener('fullscreenchange', onChange)
    onChange()
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [targetRef])

  const toggle = async () => {
    const el = targetRef.current
    if (!el) return
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen()
      } else {
        await el.requestFullscreen()
      }
    } catch {
      /* Fullscreen can be rejected (permissions / unsupported); keep normal view */
    }
  }

  return (
    <button
      type="button"
      className={`map-fs-btn ${className}`}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        void toggle()
      }}
      onPointerDown={(event) => event.stopPropagation()}
      title={isFull ? 'Exit fullscreen' : label}
      aria-label={isFull ? 'Exit fullscreen' : label}
      aria-pressed={isFull}
    >
      {isFull ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
    </button>
  )
}
