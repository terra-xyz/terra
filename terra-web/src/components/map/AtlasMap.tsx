// Shared Atlas map element used by every frontend map surface.
//
// Wraps the single TerraGlobe implementation (Cesium + Leaflet/Three
// fallbacks) so the atlas route, demo replay, parcels map and claims board all
// render the same map element, interaction model and progressive LOD stack.
// The 3D navigation HUD stays opt-in (`enableNavigation`) and is only enabled
// by the main Atlas map in 3D mode.
//
// Verification-state styling is applied to parcels by TerraGlobe/LeafletMap,
// keyed by geometry version hash (not parcel id). The legend below documents
// the colour coding and is rendered on every map surface (and can be hidden).
import { useRef, useState } from 'react'
import { Eye, X } from 'lucide-react'
import TerraGlobe, { type TerraGlobeProps } from './TerraGlobe'
import MapFullscreenButton from './MapFullscreenButton'
import { VERIFICATION_STATE_ORDER, VERIFICATION_STATE_COLORS } from '../../lib/api'

export type AtlasMapProps = TerraGlobeProps

export function VerificationStateLegend() {
  const [visible, setVisible] = useState(true)

  if (!visible) {
    return (
      <button
        type="button"
        className="dm-verif-legend-toggle"
        onClick={() => setVisible(true)}
        aria-label="Show verification state legend"
        title="Show verification state legend"
      >
        <Eye size={12} /> Legend
      </button>
    )
  }

  return (
    <div className="dm-verif-legend" aria-label="Verification state legend">
      <button
        type="button"
        className="dm-verif-legend-hide"
        onClick={() => setVisible(false)}
        aria-label="Hide verification state legend"
        title="Hide legend"
      >
        <X size={12} />
      </button>
      <div className="dm-verif-legend-title">Verification state</div>
      <ul className="dm-verif-legend-list">
        {VERIFICATION_STATE_ORDER.map((state) => {
          const style = VERIFICATION_STATE_COLORS[state]
          return (
            <li key={state} className="dm-verif-legend-item">
              <span
                className={`dm-verif-legend-swatch${style.dashed ? ' is-dashed' : ''}`}
                style={{
                  background: style.fill,
                  borderColor: style.outline,
                  borderStyle: style.dashed ? 'dashed' : 'solid',
                }}
              />
              <span className="dm-verif-legend-label">{style.label}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export default function AtlasMap(props: AtlasMapProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  return (
    <div
      ref={wrapRef}
      className="atlas-map-wrapper"
      style={{ position: 'relative', width: '100%', height: '100%' }}
    >
      <TerraGlobe {...props} />
      <MapFullscreenButton targetRef={wrapRef} label="Fullscreen map" />
      <VerificationStateLegend />
    </div>
  )
}
