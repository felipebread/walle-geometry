/** Splines as lines and lights, fog and effects as point markers. No DOM here, so tests run it in Node. */
import {
  BufferAttribute, BufferGeometry, Group, LineBasicMaterial, LineSegments, Points, PointsMaterial,
} from "three";
import type { LevelMarker, LevelSpline } from "./levelFormat.ts";

const SPLINE_COLOUR = 0x40d0ff;
/** Marker colours by kind; kinds the extractor adds later get the last one. */
export const MARKER_COLOURS: Record<string, number> = {
  Light: 0xffe066, Omni: 0xffb347, HFog: 0xb0b0ff, Particles: 0xff66cc, Flare: 0xffffff, RotShape: 0x66ff99,
};
const OTHER_MARKER = 0xcccccc;

/** Line-segment pairs for a polyline: (p0, p1), (p1, p2), ... */
export function segmentPositions(points: number[]): Float32Array {
  const count = points.length / 3 - 1;
  const out = new Float32Array(Math.max(count, 0) * 6);
  for (let i = 0; i < count; i++) out.set(points.slice(3 * i, 3 * i + 6), 6 * i);
  return out;
}

export class ExtrasScene {
  readonly splines = new Group();
  readonly markers = new Group();
  readonly markerKinds: Map<string, number>; // kind -> count
  private readonly disposables: { dispose(): void }[] = [];
  private readonly kindShown = new Map<string, boolean>();
  private skyShown = false;

  /** `skyNodes`: indices of the nodes that belong to the level's sky. Their markers (the sky has its own
   *  lights and fog volumes, at the origin) follow the sky's checkbox, like the sky's meshes and collision. */
  constructor(splines: readonly LevelSpline[], markers: readonly LevelMarker[], skyNodes: ReadonlySet<number> = new Set()) {
    if (splines.length) {
      const geometry = new BufferGeometry();
      const positions = splines.flatMap((spline) => Array.from(segmentPositions(spline.points)));
      geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
      const material = new LineBasicMaterial({ color: SPLINE_COLOUR });
      this.splines.add(new LineSegments(geometry, material));
      this.disposables.push(geometry, material);
    }
    this.markerKinds = new Map();
    for (const marker of markers) this.markerKinds.set(marker.kind, (this.markerKinds.get(marker.kind) ?? 0) + 1);
    for (const kind of this.markerKinds.keys()) {
      // One Points per kind for the level's own markers, and another for the sky's (when it has any).
      for (const sky of [false, true]) {
        const own = markers.filter((marker) => marker.kind === kind && skyNodes.has(marker.node) === sky);
        if (own.length === 0) continue;
        const geometry = new BufferGeometry();
        geometry.setAttribute("position", new BufferAttribute(new Float32Array(own.flatMap((marker) => marker.position)), 3));
        // A fixed size on screen, so far markers stay visible.
        const material = new PointsMaterial({ color: MARKER_COLOURS[kind] ?? OTHER_MARKER, size: 6, sizeAttenuation: false });
        const points = new Points(geometry, material);
        points.name = kind;
        points.userData.sky = sky;
        points.visible = !sky; // the sky starts hidden
        this.markers.add(points);
        this.disposables.push(geometry, material);
      }
    }
  }

  /** The kinds of marker in the level with their count and colour, in name order: one legend row each. */
  kinds(): { kind: string; count: number; colour: number }[] {
    return [...this.markerKinds.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([kind, count]) => ({ kind, count, colour: MARKER_COLOURS[kind] ?? OTHER_MARKER }));
  }

  /** Show or hide one kind of marker (all kinds together are shown or hidden by setMarkersVisible). */
  setKindVisible(kind: string, visible: boolean): void {
    this.kindShown.set(kind, visible);
    this.applyMarkerVisibility();
  }

  /** The sky's markers show only when the sky does (hidden by default), and then by their kind's checkbox. */
  setSkyVisible(visible: boolean): void {
    this.skyShown = visible;
    this.applyMarkerVisibility();
  }

  private applyMarkerVisibility(): void {
    for (const points of this.markers.children) {
      points.visible = (this.kindShown.get(points.name) ?? true) && (points.userData.sky !== true || this.skyShown);
    }
  }

  setSplinesVisible(visible: boolean): void {
    this.splines.visible = visible;
  }

  setMarkersVisible(visible: boolean): void {
    this.markers.visible = visible;
  }

  dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.splines.clear();
    this.markers.clear();
  }
}
