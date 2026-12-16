// Shared Atlas map element used by every frontend map surface.
//
// Wraps the single TerraGlobe implementation (Cesium + Leaflet/Three
// fallbacks) so the atlas route, demo replay, parcels map and claims board all
// render the same map element, interaction model and progressive LOD stack.
// The 3D navigation HUD stays opt-in (`enableNavigation`) and is only enabled
// by the main Atlas map in 3D mode.
import TerraGlobe, { type TerraGlobeProps } from './TerraGlobe'

export type AtlasMapProps = TerraGlobeProps

export default function AtlasMap(props: AtlasMapProps) {
  return <TerraGlobe {...props} />
}
