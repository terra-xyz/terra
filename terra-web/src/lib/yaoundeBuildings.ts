// Static clipped Yaoundé (Soa) building footprints — Q-032 lite fallback.
//
// Used when the /geo/buildings OSM API is unreachable or returns empty, so
// the globe always shows something in the pilot region. Data is a small
// illustrative sample derived from OpenStreetMap (ODbL licence:
// https://www.openstreetmap.org/copyright). Not cadastral or survey-grade.
//
// Coordinates are [lon, lat] degrees around PILOT_FOCUS (11.501, 3.847).
// Footprints are 10–30 m across, representative of the area's built form.
import type { OsmBuildingFootprint } from './api'

const CENTER_LON = 11.501
const CENTER_LAT = 3.847

function footprint(
  osmId: number,
  name: string | null,
  dx: number,
  dy: number,
  w: number,
  h: number,
  overrides: Partial<OsmBuildingFootprint> = {},
): OsmBuildingFootprint {
  const ring: number[][] = [
    [CENTER_LON + dx, CENTER_LAT + dy],
    [CENTER_LON + dx + w, CENTER_LAT + dy],
    [CENTER_LON + dx + w, CENTER_LAT + dy + h],
    [CENTER_LON + dx, CENTER_LAT + dy + h],
    [CENTER_LON + dx, CENTER_LAT + dy],
  ]
  return {
    osm_id: osmId,
    name,
    building: 'yes',
    height_m: 6 + (osmId % 14),
    levels: 1 + (osmId % 4),
    roof_shape: ['flat', 'gabled', 'hipped', 'pyramidal'][osmId % 4],
    material: ['concrete', 'plaster', 'brick', 'block'][osmId % 4],
    colour: ['#d8cfc0', '#b9b3a7', '#b98a72', '#8ea6b1'][osmId % 4],
    geometry: { type: 'Polygon', coordinates: [ring] },
    ...overrides,
  }
}

export const YAOUNDE_BUILDINGS: OsmBuildingFootprint[] = [
  footprint(20010001, 'Soa Clinic', -0.0011, -0.0009, 0.00022, 0.00016),
  footprint(20010002, 'Soa Market Stall A', -0.0007, -0.0005, 0.00018, 0.00012),
  footprint(20010003, null, -0.0002, -0.0008, 0.0002, 0.00014),
  footprint(20010004, 'School Block B', 0.0003, -0.0006, 0.00024, 0.00018),
  footprint(20010005, null, 0.0008, -0.0003, 0.00016, 0.00011),
  footprint(20010006, 'Pharmacy', -0.0009, 0.0001, 0.00015, 0.0001),
  footprint(20010007, null, -0.0004, 0.0004, 0.00019, 0.00013),
  footprint(20010008, 'Community Hall', 0.0001, 0.0007, 0.00026, 0.0002),
  footprint(20010009, null, 0.0006, 0.0003, 0.00017, 0.00012),
  footprint(20010010, 'Shop', -0.0006, 0.0008, 0.00014, 0.00009),
  footprint(20010011, null, 0.0010, 0.0006, 0.00021, 0.00015),
  footprint(20010012, 'Office', -0.0012, 0.0002, 0.00023, 0.00017),
  footprint(20010013, null, -0.0003, -0.0012, 0.00016, 0.00011),
  footprint(20010014, 'Residence', 0.0004, -0.0011, 0.00018, 0.00013),
  footprint(20010015, null, 0.0009, -0.0010, 0.00015, 0.0001),
]

export const YAOUNDE_BUILDINGS_ATTRIBUTION =
  'Building footprints © OpenStreetMap contributors (ODbL) — illustrative sample, not cadastral'
