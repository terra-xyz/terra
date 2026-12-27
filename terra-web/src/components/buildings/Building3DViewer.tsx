// Rotatable 3D preview of a building footprint (extruded OSM polygon).
// - Drag to orbit, wheel to zoom, auto-rotates slowly until the user drags.
// - Top-right fullscreen button expands the viewer to the whole screen.
// - Dimensions / roof are typed approximations from public OSM tags
//   (mapped height or levels fallback); never survey-grade.
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Rotate3d } from 'lucide-react'
import type { OsmBuildingFootprint } from '../../lib/api'
import { buildingRing, buildingVisual } from '../../lib/atlasLayers'
import { polygonCentroid } from '../../lib/geo'
import MapFullscreenButton from '../map/MapFullscreenButton'

const M_PER_DEG_LAT = 110_540

export default function Building3DViewer({ footprint }: { footprint: OsmBuildingFootprint }) {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [error, setError] = useState<string | null>(null)
  const ring = useMemo(() => buildingRing(footprint), [footprint])
  const missingGeometry = !ring || ring.length < 4

  useEffect(() => {
    const host = hostRef.current
    if (!host || !ring || ring.length < 4) return
    queueMicrotask(() => setError(null))

    const visual = buildingVisual(footprint)
    const centroid = polygonCentroid(ring)
    const lon0 = centroid[0]
    const lat0 = centroid[1]
    const mPerDegLon = 111_320 * Math.cos((lat0 * Math.PI) / 180)
    const toLocal = (lon: number, lat: number): [number, number] => [
      (lon - lon0) * mPerDegLon,
      (lat - lat0) * M_PER_DEG_LAT,
    ]

    // Drop the closing duplicate vertex (if present) before building the shape.
    const pts = ring.map(([lon, lat]) => toLocal(lon, lat))
    if (pts.length > 1) {
      const first = pts[0]
      const last = pts[pts.length - 1]
      if (Math.abs(first[0] - last[0]) < 1e-3 && Math.abs(first[1] - last[1]) < 1e-3) pts.pop()
    }
    if (pts.length < 3) {
      queueMicrotask(() => setError('Footprint geometry is not available for this building.'))
      return
    }

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      queueMicrotask(() =>
        setError('3D preview is not available on this device (WebGL unavailable).'),
      )
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    const width = Math.max(1, host.clientWidth)
    const height = Math.max(1, host.clientHeight)
    renderer.setSize(width, height, false)
    renderer.domElement.className = 'b3d-canvas-el'
    host.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 4000)

    // Lights
    const hemi = new THREE.HemisphereLight(0xffffff, 0x8d99a6, 1.15)
    scene.add(hemi)
    const sun = new THREE.DirectionalLight(0xffffff, 1.35)
    sun.position.set(35, 70, 25)
    scene.add(sun)
    const fill = new THREE.DirectionalLight(0xffffff, 0.45)
    fill.position.set(-40, 25, -30)
    scene.add(fill)

    // Extrude the footprint to the wall height.
    const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)))
    const wallH = Math.max(2.2, visual.wallHeightM)
    const wallGeo = new THREE.ExtrudeGeometry(shape, { depth: wallH, bevelEnabled: false })
    wallGeo.rotateX(-Math.PI / 2)
    const wallMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(visual.wallColour || '#d8cfc0'),
      roughness: 0.88,
      metalness: 0.04,
    })
    const walls = new THREE.Mesh(wallGeo, wallMat)
    scene.add(walls)

    const bbox = new THREE.Box3().setFromObject(walls)
    const size = bbox.getSize(new THREE.Vector3())
    const center = bbox.getCenter(new THREE.Vector3())
    const maxDim = Math.max(size.x, size.z, 4)

    const roofMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(visual.roofColour || '#8f8a80'),
      roughness: 0.82,
      metalness: 0.05,
    })
    if (visual.roofShape === 'flat' || visual.roofHeightM <= 0.01) {
      const capGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.35, bevelEnabled: false })
      capGeo.rotateX(-Math.PI / 2)
      const cap = new THREE.Mesh(capGeo, roofMat)
      cap.position.y = wallH
      scene.add(cap)
    } else {
      const roofH = Math.max(0.8, visual.roofHeightM)
      const roofGeo = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1)
      roofGeo.rotateY(Math.PI / 4)
      const roof = new THREE.Mesh(roofGeo, roofMat)
      roof.scale.set(size.x, roofH, size.z)
      roof.position.set(center.x, wallH + roofH / 2, center.z)
      scene.add(roof)
    }

    // Ground grid + base pad for spatial orientation while rotating.
    const gridSize = Math.max(20, maxDim * 2.4)
    const grid = new THREE.GridHelper(gridSize, 16, 0x9aa5a0, 0xc4cbc7)
    const gridMat = grid.material as THREE.Material
    gridMat.transparent = true
    gridMat.opacity = 0.35
    grid.position.set(center.x, 0.01, center.z)
    scene.add(grid)

    const padGeo = new THREE.CircleGeometry(maxDim * 0.85, 40)
    padGeo.rotateX(-Math.PI / 2)
    const padMat = new THREE.MeshBasicMaterial({
      color: 0x2a2f2c,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
    })
    const pad = new THREE.Mesh(padGeo, padMat)
    pad.position.set(center.x, 0.005, center.z)
    scene.add(pad)

    // Camera
    const dist = Math.max(14, maxDim * 2.2)
    camera.position.set(center.x + dist * 0.85, wallH * 1.2 + dist * 0.45, center.z + dist * 0.95)
    camera.lookAt(center.x, wallH * 0.45, center.z)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.set(center.x, wallH * 0.45, center.z)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.enablePan = false
    controls.minDistance = Math.max(5, maxDim * 0.6)
    controls.maxDistance = Math.max(120, maxDim * 8)
    controls.maxPolarAngle = Math.PI * 0.49
    controls.autoRotate = true
    controls.autoRotateSpeed = 1.1
    const stopAutoRotate = () => {
      controls.autoRotate = false
    }
    controls.addEventListener('start', stopAutoRotate)
    controls.update()

    const resize = () => {
      const w = Math.max(1, host.clientWidth)
      const h = Math.max(1, host.clientHeight)
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    document.addEventListener('fullscreenchange', resize)

    let frame = 0
    const render = () => {
      frame = requestAnimationFrame(render)
      controls.update()
      renderer.render(scene, camera)
    }
    render()

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      document.removeEventListener('fullscreenchange', resize)
      controls.removeEventListener('start', stopAutoRotate)
      controls.dispose()
      wallGeo.dispose()
      wallMat.dispose()
      roofMat.dispose()
      grid.geometry.dispose()
      gridMat.dispose()
      padGeo.dispose()
      padMat.dispose()
      if (renderer.domElement.parentElement === host) host.removeChild(renderer.domElement)
      renderer.dispose()
    }
  }, [footprint, ring])

  return (
    <div className="b3d" ref={wrapRef}>
      <div className="b3d-host" ref={hostRef} role="img" aria-label="Rotatable 3D view of the building" />
      <div className="b3d-topbar">
        <span className="b3d-hint">
          <Rotate3d size={12} /> Drag to rotate · scroll to zoom
        </span>
        <MapFullscreenButton targetRef={wrapRef} label="Fullscreen 3D view" className="b3d-fs" />
      </div>
      {(missingGeometry || error) && (
        <div className="b3d-error">
          {missingGeometry
            ? 'Footprint geometry is not available for this building.'
            : error}
        </div>
      )}
    </div>
  )
}
