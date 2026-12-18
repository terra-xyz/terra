// MoM-style demo shell: mirrors the structure and content of the reference
// page (nianticspatial.github.io/mom): hero ("Metric World Mapping on
// Maps" / "Preprint 2026"), World tour (interactive sequence parameters:
// 32x World, + -, drag to turn the Earth, pinch to zoom, click a city to
// visit it), Abstract, Method, Geo-referencing and BibTeX.

const CITIES = [
  'London 1', 'London 2', 'London 3', 'London 4',
  'Oxford', 'Bath', 'York', 'Edinburgh', 'Belfast', 'Paris',
  'Strasbourg', 'Luxembourg', 'Brussels', 'Amsterdam', 'Copenhagen',
  'Stockholm', 'Helsinki', 'Tallinn', 'Vilnius', 'Berlin', 'Dresden',
  'Prague', 'Krakow', 'Vienna', 'Ljubljana', 'Munich', 'Zurich',
  'Milan', 'Florence', 'Rome 1', 'Rome 2', 'Dubrovnik', 'Tirana',
  'Skopje', 'Belgrade', 'Bucharest', 'Chisinau', 'Madrid', 'Seville',
  'Lisbon', 'Las Palmas', 'Larnaca', 'Samarkand', 'Tokyo 1', 'Tokyo 2',
  'Shanghai 1', 'Shanghai 2', 'Hanoi', 'Chiang Mai', 'Bangkok',
  'Kuala Lumpur', 'Singapore', 'Sydney', 'Vancouver', 'San Francisco',
  'Morgantown', 'New York',
]

const ABSTRACT = 'Large-scale localization and mapping with monocular SLAM inherently suffers from accumulated drift and scale ambiguity without loop closures, while localization against pre-built 3D maps is prohibitively expensive to scale. In this paper, we introduce MoM, a framework that leverages standard-definition 2D street maps as a universal geometric and metric prior to ground 3D reconstruction. At its core, it is a multi-view transformer that jointly predicts gravity-aligned metric 3DoF map localization volumes from image and map tiles. To train MoM, we develop a pseudo ground-truth pipeline that fuses neural map matching with SfM poses to correct GPS noise. For large-scale online mapping, we formulate a submap-based pose graph optimization with a max-mixture dynamic program to correct accumulated drift. Experiments demonstrate that MoM achieves state-of-the-art large-scale metric tracking, eliminating horizontal drift and scale error, which consumer-grade GPS cannot.'

const METHOD = 'A feed-forward network unifies a frozen pre-trained model branch with a trainable map branch, exchanging visual and map cues through cross-attention. The network jointly predicts gravity-aligned 6-DoF camera poses, metric scale factor, depth, and 3-DoF map localization probability volumes, which can be further refined by a neural map matcher.'

const GEOREF = 'MoM grounds monocular reconstruction onto 2D standard-definition maps. Therefore, its metric tracking and geo-referencing are naturally geo-referenced in absolute geographic coordinates. It achieves higher accuracy than consumer-grade GPS, which suffers from multipath error in urban areas.'

const BIBTEX = `@article{wang2026mom,
  title={MoM: Metric World Mapping on Maps},
  author={Wang, Hengyi and Bruns, Leonard and Barroso-Laguna, Axel and Paul, Alan Savio and Chen, Shuai and Cavallari, Tommaso and Prisacariu, Victor Adrian and Brachmann, Eric},
  journal={arXiv preprint arXiv:2612.28885},
  year={2026}
}`

export function MomDemoHero() {
  return (
    <section className="mom-demo-hero" aria-label="MoM">
      <p className="mom-demo-venue">Preprint 2026</p>
      <h1>Metric World Mapping on Maps</h1>
    </section>
  )
}

export function MomDemoWorldTour() {
  return (
    <section className="mom-demo-section" id="world-tour">
      <h2>World tour</h2>
      <p>
        Take a World Tour with MoM — 32× World, + −, Drag to turn the Earth,
        pinch to zoom, click a city to visit it.
      </p>
      <ul className="mom-demo-cities">
        {CITIES.map((city) => (
          <li key={city}>{city}</li>
        ))}
      </ul>
      <p className="mom-demo-note">Hover over a city above to play its video.</p>
    </section>
  )
}

export function MomDemoAbstract() {
  return (
    <section className="mom-demo-section" id="abstract">
      <h2>Abstract</h2>
      <p>{ABSTRACT}</p>
      <p className="mom-demo-tldr">
        TL;DR: MoM achieves online, large-scale, gravity-aligned, metric-scale, and geo-referenced dense 3D mapping and localization by grounding monocular reconstruction onto 2D standard-definition maps.
      </p>
    </section>
  )
}

export function MomDemoMethod() {
  return (
    <section className="mom-demo-section" id="method">
      <h2>Method</h2>
      <p>{METHOD}</p>
    </section>
  )
}

export function MomDemoGeoReferencing() {
  return (
    <section className="mom-demo-section" id="geo-referencing">
      <h2>Geo-referencing</h2>
      <p>{GEOREF}</p>
    </section>
  )
}

export function MomDemoBibTeX() {
  return (
    <section className="mom-demo-section" id="bibtex">
      <h2>BibTeX</h2>
      <pre className="mom-demo-bibtex">{BIBTEX}</pre>
    </section>
  )
}

export function MomDemoShell() {
  return (
    <div className="mom-demo-shell">
      <MomDemoHero />
      <MomDemoWorldTour />
      <MomDemoAbstract />
      <MomDemoMethod />
      <MomDemoGeoReferencing />
      <MomDemoBibTeX />
    </div>
  )
}
