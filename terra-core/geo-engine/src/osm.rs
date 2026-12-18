use std::collections::HashMap;
use std::path::Path;

use anyhow::{Context, Result};
use geo::Coord;

/// A road extracted from OSM (a `highway=*` way).
#[derive(Debug, Clone)]
pub struct RoadWay {
    pub id: i64,
    pub name: Option<String>,
    pub highway: String,
    pub oneway: bool,
    /// Node ids in traversal order.
    pub nodes: Vec<i64>,
}

/// A point of interest extracted from OSM.
#[derive(Debug, Clone)]
pub struct Poi {
    pub id: i64,
    pub name: Option<String>,
    /// Primary OSM key used to classify the POI (e.g. "amenity").
    pub category: String,
    /// The value for `category` (e.g. "school", "fuel").
    pub kind: String,
    pub tags: HashMap<String, String>,
    pub coord: Coord<f64>,
}

/// A closed building outline extracted from an OSM building way.
#[derive(Debug, Clone)]
pub struct BuildingFootprint {
    pub id: i64,
    pub name: Option<String>,
    pub building: String,
    /// `building:part=*` value when this way is a building component.
    pub building_part: Option<String>,
    /// Mapped height in metres (`height=*` tag), when present.
    pub height_m: Option<f32>,
    /// Mapped storey count (`building:levels=*` tag), when present.
    pub levels: Option<i16>,
    /// Approximate roof form (`roof:shape=*`), when mapped.
    pub roof_shape: Option<String>,
    /// Mapped roof height in metres (`roof:height=*`), when present.
    pub roof_height_m: Option<f32>,
    /// Mapped facade material (`building:material=*`), when present.
    pub material: Option<String>,
    /// Mapped facade colour (`building:colour=*` / `building:color=*`).
    pub colour: Option<String>,
    /// Mapped roof material/colour (`roof:material=*`, `roof:colour=*`).
    pub roof_material: Option<String>,
    pub roof_colour: Option<String>,
    /// Closed polygon ring in [longitude, latitude] order.
    pub ring: Vec<Coord<f64>>,
}

/// Trim an OSM tag value and bound its length; empty/control-only tags are
/// treated as absent so untrusted PBF data cannot bloat API responses.
fn clean_tag(raw: &str, max_len: usize) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let out: String = trimmed
        .chars()
        .filter(|c| !c.is_control())
        .take(max_len)
        .collect();
    let out = out.trim().to_string();
    if out.is_empty() { None } else { Some(out) }
}

/// Parse an OSM `height=*` value like "12", "12 m", or "12.5m" into metres.
fn parse_height_m(raw: &str) -> Option<f32> {
    let digits: String = raw
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    let value: f32 = digits.parse().ok()?;
    if value.is_finite() && value > 0.0 && value < 1000.0 {
        Some(value)
    } else {
        None
    }
}

/// Parse an OSM `building:levels=*` value into a storey count.
fn parse_levels(raw: &str) -> Option<i16> {
    let value: f32 = parse_height_m(raw)?;
    let rounded = value.round();
    if (1.0..=200.0).contains(&rounded) {
        Some(rounded as i16)
    } else {
        None
    }
}

/// Everything we care about from a PBF extract.
#[derive(Debug, Default)]
pub struct OsmData {
    /// node id -> coordinate
    pub nodes: HashMap<i64, Coord<f64>>,
    /// drivable/walkable roads (filtered `highway=*` ways)
    pub roads: Vec<RoadWay>,
    /// points of interest
    pub pois: Vec<Poi>,
    /// mapped building outlines (not cadastral parcel boundaries)
    pub buildings: Vec<BuildingFootprint>,
}

/// Parse an OSM PBF file, keeping roads and POIs.
pub fn read_osm_pbf(path: &Path) -> Result<OsmData> {
    let reader = osmpbf::ElementReader::from_path(path)
        .with_context(|| format!("failed to open {}", path.display()))?;

    let mut data = OsmData::default();
    let mut building_ways = Vec::new();
    reader.for_each(|element| match element {
        osmpbf::Element::Node(node) => {
            let coord = Coord {
                x: node.lon(),
                y: node.lat(),
            };
            data.nodes.insert(node.id(), coord);
            if let Some(poi) = poi_from_tags(node.id(), coord, node.tags()) {
                data.pois.push(poi);
            }
        }
        osmpbf::Element::DenseNode(node) => {
            let coord = Coord {
                x: node.lon(),
                y: node.lat(),
            };
            data.nodes.insert(node.id(), coord);
            if let Some(poi) = poi_from_tags(node.id(), coord, node.tags()) {
                data.pois.push(poi);
            }
        }
        osmpbf::Element::Way(way) => {
            let tags: HashMap<String, String> = way
                .tags()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect();
            let refs: Vec<i64> = way.refs().collect();
            let building = tags
                .get("building")
                .filter(|kind| kind.as_str() != "no")
                .cloned();
            let building_part = tags
                .get("building:part")
                .filter(|part| part.as_str() != "no")
                .and_then(|raw| clean_tag(raw, 64));
            if let Some(kind) = building.or_else(|| building_part.clone()) {
                let colour = tags
                    .get("building:colour")
                    .or_else(|| tags.get("building:color"))
                    .and_then(|raw| clean_tag(raw, 32));
                let roof_colour = tags
                    .get("roof:colour")
                    .or_else(|| tags.get("roof:color"))
                    .and_then(|raw| clean_tag(raw, 32));
                building_ways.push(RawBuilding {
                    id: way.id(),
                    name: tags.get("name").cloned(),
                    building: kind,
                    building_part,
                    height_m: tags.get("height").and_then(|raw| parse_height_m(raw)),
                    levels: tags
                        .get("building:levels")
                        .and_then(|raw| parse_levels(raw)),
                    roof_shape: tags
                        .get("roof:shape")
                        .and_then(|raw| clean_tag(raw, 32))
                        .map(|s| s.to_ascii_lowercase()),
                    roof_height_m: tags.get("roof:height").and_then(|raw| parse_height_m(raw)),
                    material: tags
                        .get("building:material")
                        .and_then(|raw| clean_tag(raw, 64))
                        .map(|s| s.to_ascii_lowercase()),
                    colour,
                    roof_material: tags
                        .get("roof:material")
                        .and_then(|raw| clean_tag(raw, 64))
                        .map(|s| s.to_ascii_lowercase()),
                    roof_colour,
                    refs: refs.clone(),
                });
            }
            if let Some(highway) = tags.get("highway")
                && is_road_highway(highway)
            {
                let oneway = matches!(
                    tags.get("oneway").map(String::as_str),
                    Some("yes") | Some("true") | Some("1")
                );
                data.roads.push(RoadWay {
                    id: way.id(),
                    name: tags.get("name").cloned(),
                    highway: highway.clone(),
                    oneway,
                    nodes: refs,
                });
            }
        }
        _ => {}
    })?;

    data.buildings = building_ways
        .into_iter()
        .filter_map(|raw| {
            if raw.refs.len() < 4 || raw.refs.first() != raw.refs.last() {
                return None;
            }
            let ring: Option<Vec<Coord<f64>>> = raw
                .refs
                .iter()
                .map(|node| data.nodes.get(node).copied())
                .collect();
            ring.map(|ring| BuildingFootprint {
                id: raw.id,
                name: raw.name,
                building: raw.building,
                building_part: raw.building_part,
                height_m: raw.height_m,
                levels: raw.levels,
                roof_shape: raw.roof_shape,
                roof_height_m: raw.roof_height_m,
                material: raw.material,
                colour: raw.colour,
                roof_material: raw.roof_material,
                roof_colour: raw.roof_colour,
                ring,
            })
        })
        .collect();

    Ok(data)
}

struct RawBuilding {
    id: i64,
    name: Option<String>,
    building: String,
    building_part: Option<String>,
    height_m: Option<f32>,
    levels: Option<i16>,
    roof_shape: Option<String>,
    roof_height_m: Option<f32>,
    material: Option<String>,
    colour: Option<String>,
    roof_material: Option<String>,
    roof_colour: Option<String>,
    refs: Vec<i64>,
}

/// `highway=*` values that count as a road for access purposes.
fn is_road_highway(highway: &str) -> bool {
    matches!(
        highway,
        "motorway"
            | "trunk"
            | "primary"
            | "secondary"
            | "tertiary"
            | "unclassified"
            | "residential"
            | "service"
            | "motorway_link"
            | "trunk_link"
            | "primary_link"
            | "secondary_link"
            | "tertiary_link"
            | "living_street"
            | "road"
            | "track"
    )
}

/// OSM keys that make a node a point of interest.
const POI_KEYS: &[&str] = &[
    "amenity",
    "shop",
    "tourism",
    "leisure",
    "office",
    "craft",
    "healthcare",
    "emergency",
    "public_transport",
    "railway",
];

fn poi_from_tags<'a, I>(id: i64, coord: Coord<f64>, tags: I) -> Option<Poi>
where
    I: IntoIterator<Item = (&'a str, &'a str)>,
{
    let mut map = HashMap::new();
    for (k, v) in tags {
        map.insert(k.to_string(), v.to_string());
    }
    let (category, kind) = POI_KEYS
        .iter()
        .find_map(|key| map.get(*key).map(|value| (key.to_string(), value.clone())))?;
    Some(Poi {
        id,
        name: map.get("name").cloned(),
        category,
        kind,
        tags: map,
        coord,
    })
}

#[cfg(test)]
mod tests {
    use super::{clean_tag, parse_height_m, parse_levels};

    #[test]
    fn clean_tag_trims_bounds_and_rejects_empty_values() {
        assert_eq!(clean_tag("  gabled  ", 32).as_deref(), Some("gabled"));
        assert_eq!(clean_tag("   \n", 32), None);
        assert_eq!(clean_tag("abcdef", 4).as_deref(), Some("abcd"));
        assert_eq!(
            clean_tag("red\u{0000}green", 32).as_deref(),
            Some("redgreen")
        );
    }

    #[test]
    fn height_parses_bare_and_suffixed_values() {
        assert_eq!(parse_height_m("12"), Some(12.0));
        assert_eq!(parse_height_m("12 m"), Some(12.0));
        assert_eq!(parse_height_m("12.5m"), Some(12.5));
        assert_eq!(parse_height_m("0"), None);
        assert_eq!(parse_height_m("nonsense"), None);
        assert_eq!(parse_height_m("5000"), None);
    }

    #[test]
    fn levels_parses_and_bounds_storey_counts() {
        assert_eq!(parse_levels("3"), Some(3));
        assert_eq!(parse_levels("3.4"), Some(3));
        assert_eq!(parse_levels("0"), None);
        assert_eq!(parse_levels("999"), None);
    }
}
