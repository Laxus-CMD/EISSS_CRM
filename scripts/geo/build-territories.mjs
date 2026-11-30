// Builds src/features/territory/geo/territories.generated.ts from public boundary data.
//
//   node scripts/geo/build-territories.mjs
//
// Input   geoBoundaries gbOpen PHL ADM2 (87 provinces), simplified geometry. NAMRIA, PSA and OCHA
//         Philippines, CC BY 3.0 IGO. Downloaded once into scripts/geo/.cache (git-ignored) and
//         checked against the SHA-256 below, so a changed upstream file cannot slip in unseen.
// Method  1. every province must belong to exactly one territory (assignments.ts); any unmapped or
//            unknown name stops the build.
//         2. provinces are joined into a topology and simplified (Visvalingam), so shared borders stay
//            shared, then dissolved into three shapes with no seams.
//         3. shapes are projected (Mercator, 560 units wide) into SVG path data. Islets under MIN_AREA
//            square units are dropped; everything larger is kept.
// Output  A small module: path data, label anchors, bounding boxes, and the provenance above.
//
// Dev-only tools (topojson-*, d3-geo) are devDependencies; none reaches the app bundle.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { geoArea, geoMercator, geoPath } from 'd3-geo'
import { merge } from 'topojson-client'
import { topology } from 'topojson-server'
import { presimplify, quantile, simplify } from 'topojson-simplify'
import { AMBIGUOUS, ASSIGNMENT_VERSION, PROVINCES } from '../../src/features/territory/geo/assignments.ts'

const SOURCE_URL =
  'https://www.geoboundaries.org/data/snapshots/1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc/gbOpen/PHL/ADM2/geoBoundaries-PHL-ADM2_simplified.geojson'
const SOURCE_SHA256 = 'bbe19145cbe6b954d44540f5d795c6b02642d3dae835511091abfd37ab044515'
const SIMPLIFY = 0.92 // share of the finest detail removed
const MIN_AREA = 1.5 // projected square units; smaller islets are dropped
const WIDTH = 560
const BUDGET_CHARS = 70_000

const here = path.dirname(fileURLToPath(import.meta.url))
const cache = path.join(here, '.cache')
const raw = path.join(cache, 'geoBoundaries-PHL-ADM2_simplified.geojson')
const out = path.join(here, '../../src/features/territory/geo/territories.generated.ts')

if (!fs.existsSync(raw)) {
  fs.mkdirSync(cache, { recursive: true })
  const res = await fetch(SOURCE_URL)
  if (!res.ok) throw new Error(`Could not download the boundaries: ${res.status}`)
  fs.writeFileSync(raw, Buffer.from(await res.arrayBuffer()))
}
const bytes = fs.readFileSync(raw)
const sha = createHash('sha256').update(bytes).digest('hex')
if (sha !== SOURCE_SHA256) throw new Error(`Boundary file changed: ${sha}. Review it, then update SOURCE_SHA256.`)
const fc = JSON.parse(bytes.toString('utf8'))

// 1. Every province in exactly one territory.
const owner = new Map()
for (const [t, names] of Object.entries(PROVINCES)) {
  for (const n of names) {
    if (owner.has(n)) throw new Error(`Province in two territories: ${n}`)
    owner.set(n, t)
  }
}
const unmapped = fc.features.map((f) => f.properties.shapeName).filter((n) => !owner.has(n))
const unknown = [...owner.keys()].filter((n) => !fc.features.some((f) => f.properties.shapeName === n))
if (unmapped.length || unknown.length) throw new Error(`Unmapped provinces: ${unmapped.join(', ') || 'none'}. Unknown names: ${unknown.join(', ') || 'none'}.`)
const unknownAmbiguous = AMBIGUOUS.filter((n) => !owner.has(n))
if (unknownAmbiguous.length) throw new Error(`Ambiguous list names unknown provinces: ${unknownAmbiguous.join(', ')}`)

// 2. Topology, simplification, dissolve.
let topo = presimplify(topology({ provinces: fc }))
topo = simplify(topo, quantile(topo, 1 - SIMPLIFY))
const geoms = topo.objects.provinces.geometries
// topojson merges wind rings the other way round from d3; flip any polygon that covers over a hemisphere.
const rewind = (g) => ({
  type: 'MultiPolygon',
  coordinates: g.coordinates.map((poly) => (geoArea({ type: 'Polygon', coordinates: poly }) > 2 * Math.PI ? poly.map((r) => [...r].reverse()) : poly)),
})
const shapes = Object.keys(PROVINCES).map((t) => ({
  type: 'Feature',
  properties: { id: t },
  geometry: rewind(merge(topo, geoms.filter((g) => owner.get(g.properties.shapeName) === t))),
}))
const all = { type: 'FeatureCollection', features: shapes }

// 3. Project to SVG.
const projection = geoMercator().fitWidth(WIDTH, all)
const toPath = geoPath(projection).digits(1)
const [[bx0, by0], [bx1, by1]] = toPath.bounds(all)
const height = Math.ceil(by1 + 6)
const territories = {}
for (const f of shapes) {
  const polys = f.geometry.coordinates.map((c) => ({ type: 'Polygon', coordinates: c }))
  const kept = polys.filter((p) => toPath.area(p) >= MIN_AREA)
  const geometry = { type: 'MultiPolygon', coordinates: kept.map((p) => p.coordinates) }
  const biggest = kept.reduce((b, p) => (toPath.area(p) > toPath.area(b) ? p : b))
  const [[x0, y0], [x1, y1]] = toPath.bounds(geometry)
  territories[f.properties.id] = {
    d: toPath(geometry),
    centroid: toPath.centroid(biggest).map(Math.round),
    bbox: [x0, y0, x1, y1].map(Math.round),
    islands: kept.length,
  }
}
const chars = Object.values(territories).reduce((s, t) => s + t.d.length, 0)
if (chars > BUDGET_CHARS) throw new Error(`Path data is ${chars} characters, over the ${BUDGET_CHARS} budget.`)

const generated = {
  width: WIDTH,
  height,
  territories,
  provenance: {
    source: 'geoBoundaries gbOpen, Philippines ADM2 (provinces), simplified',
    sourceUrl: SOURCE_URL,
    sourceSha256: SOURCE_SHA256,
    sourceData: 'National Mapping and Resource Information Authority (NAMRIA), Philippine Statistics Authority (PSA), OCHA Philippines, 2020',
    licence: 'Creative Commons Attribution 3.0 Intergovernmental Organisations (CC BY 3.0 IGO)',
    attribution: 'Boundaries: geoBoundaries (NAMRIA, PSA, OCHA), CC BY 3.0 IGO. Simplified and grouped by EISSS.',
    assignment: ASSIGNMENT_VERSION,
    assignmentNote: 'Philippine Statistics Authority island groups. Not confirmed as the company definition of TL1, TL2 and TL3.',
    ambiguousProvinces: AMBIGUOUS,
    provinces: fc.features.length,
    tools: { 'd3-geo': '3.1', 'topojson-server': '3.0', 'topojson-simplify': '3.0', 'topojson-client': '3.1' },
    simplified: { share: SIMPLIFY, minAreaSquareUnits: MIN_AREA },
  },
}
fs.writeFileSync(
  out,
  `// Generated by scripts/geo/build-territories.mjs. Do not edit by hand: run \`node scripts/geo/build-territories.mjs\`.\n` +
    `export const GEO = ${JSON.stringify(generated, null, 1)} as const\n`,
)
console.log(`Wrote ${path.relative(process.cwd(), out)}: ${chars} path characters, viewBox ${WIDTH} x ${height}.`)
for (const [k, v] of Object.entries(territories)) console.log(`${k}: ${PROVINCES[k].length} provinces, ${v.islands} islands, label at ${v.centroid}, box ${v.bbox}`)
void bx0
void bx1
void by0
