/** The 3D view: renderer, camera, mouse controls and lights. Draws only when something changed.
 *
 *  Two ways to move: the orbit controls (left-drag rotates, right-drag pans, wheel zooms), and fly mode
 *  (flyCamera.ts: WASD and QE move, the mouse looks, the wheel sets the speed). The page switches fly mode
 *  on and off; while it is on the mouse pointer is captured, and Escape or losing the capture leaves it.
 *
 *  The view also reports the point of the drawn geometry under the mouse (or under the cross in the middle while
 *  flying) and passes Ctrl+clicks on as measuring points; it draws the measuring line it is given. */
import {
  AxesHelper, Box3, BufferGeometry, Color, DirectionalLight, Float32BufferAttribute, Group, HemisphereLight, Line,
  LineBasicMaterial, PerspectiveCamera, Points, PointsMaterial, Raycaster, Scene, Sphere, Vector2, Vector3,
  WebGLRenderer, type Object3D,
} from "three";
import { pixelRatioFor } from "./display.ts";
import { firstShownHit, nodeOfHit, type Point } from "./measure.ts";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { CollisionScene } from "./collisionScene.ts";
import { FlyCamera, isMoveKey, WheelSteps } from "./flyCamera.ts";
import type { LevelScene } from "./levelScene.ts";
import { isTextEntry, opensWindowMenu } from "./shortcuts.ts";
import type { ExtrasScene } from "./extrasScene.ts";
import type { TriggerScene } from "./triggerScene.ts";

const BACKGROUND = 0x1a1a1a;
const VIEW_DIRECTION = new Vector3(0.6, 0.55, 0.6).normalize();
/** Fly speed at start, game units per second; the wheel changes it while flying. */
export const DEFAULT_FLY_SPEED = 850;

/** A point of the drawn geometry: where, and the id of the node whose object it belongs to. */
export interface GeometryPoint {
  point: Point;
  node: string | null;
}

/** Where the camera is and the point it turns around (or, while flying, looks at). */
export interface CameraState {
  position: Point;
  target: Point;
}

const MEASURE_COLOUR = 0xffe14d;

export class Viewer {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(55, 1, 1, 100000);
  private readonly controls: OrbitControls;
  private readonly axes = new AxesHelper(1);
  private readonly canvas: HTMLCanvasElement;
  private level: LevelScene | null = null;
  private triggers: TriggerScene | null = null;
  private extras: ExtrasScene | null = null;
  private collision: CollisionScene | null = null;
  private pending = false;
  private pressedAt: { x: number; y: number } | null = null;
  private readonly fly: FlyCamera;
  private flying = false;
  private locked = false;
  private readonly held = new Set<string>();
  private readonly wheel = new WheelSteps();
  private lastFrame = 0;
  private renderScale = 1;
  /** Called with the trigger index under a click (a press and release without dragging), or null. */
  onPick: ((trigger: number | null) => void) | null = null;
  /** Called when fly mode starts or ends; `captured` says whether the mouse pointer could be captured. */
  onFlyChange: ((flying: boolean, captured: boolean) => void) | null = null;
  /** Called, at most once a frame, with the geometry under the mouse (or under the cross while flying), or null. */
  onPointer: ((at: GeometryPoint | null) => void) | null = null;
  /** Called on a Ctrl+click with the geometry clicked (the cross while flying), or null when nothing was hit. */
  onMeasureClick: ((at: GeometryPoint | null) => void) | null = null;
  private pointerAt: { x: number; y: number } | null = null; // last mouse position over the view
  private pointerPending = false;
  private readonly measureGroup = new Group();
  private readonly measureMaterials = [
    new LineBasicMaterial({ color: MEASURE_COLOUR, depthTest: false, transparent: true }),
    new PointsMaterial({ color: MEASURE_COLOUR, size: 9, sizeAttenuation: false, depthTest: false, transparent: true }),
  ] as const;

  /** Whether the graphics card takes DXT textures in sRGB, so they can be used without decoding. */
  supportsCompressedTextures(): boolean {
    const extensions = this.renderer.extensions;
    return extensions.has("WEBGL_compressed_texture_s3tc") && extensions.has("WEBGL_compressed_texture_s3tc_srgb");
  }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new WebGLRenderer({ canvas, antialias: true });
    this.applyPixelRatio();
    this.watchPixelRatio();
    this.scene.background = new Color(BACKGROUND);

    // Soft light from all around plus a lamp that travels with the camera, so every surface
    // facing the viewer is lit whatever the viewing angle.
    this.scene.add(new HemisphereLight(0xffffff, 0x50505a, 1.5));
    const lamp = new DirectionalLight(0xffffff, 1.6);
    lamp.position.set(0.4, 0.8, 1);
    this.camera.add(lamp);
    this.scene.add(this.camera, this.axes, this.measureGroup);
    this.measureGroup.renderOrder = 10; // drawn over everything, through walls

    // OrbitControls defaults: left-drag rotates, right-drag pans, wheel zooms.
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.zoomToCursor = true;
    // Orbit, pan and zoom move the camera under a still mouse, so the readout is refreshed too.
    this.controls.addEventListener("change", () => {
      this.requestRender();
      this.schedulePointer();
    });

    canvas.addEventListener("pointerdown", (event) => { this.pressedAt = { x: event.clientX, y: event.clientY }; });
    canvas.addEventListener("pointerup", (event) => {
      const start = this.pressedAt;
      this.pressedAt = null;
      if (event.button !== 0) return;
      const captured = this.flying && document.pointerLockElement === canvas;
      if (!captured && (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4)) return; // a drag
      if (event.ctrlKey) {
        this.onMeasureClick?.(captured ? this.pointAtCentre() : this.pointAt(event.clientX, event.clientY));
      } else if (!this.flying) {
        this.onPick?.(this.pick(event.clientX, event.clientY));
      }
    });
    canvas.addEventListener("pointermove", (event) => {
      if (this.flying) return;
      this.pointerAt = { x: event.clientX, y: event.clientY };
      this.schedulePointer();
    });
    canvas.addEventListener("pointerleave", () => {
      if (this.flying) return;
      this.pointerAt = null;
      this.onPointer?.(null);
    });

    this.fly = new FlyCamera(this.camera);
    this.fly.speed = DEFAULT_FLY_SPEED;
    window.addEventListener("keydown", (event) => {
      if (!this.flying) return;
      // A key the page does not take is passed on to the window, where Alt or F10 would open the menu bar; held
      // back while flying (shortcuts.ts, opensWindowMenu).
      if (opensWindowMenu(event)) {
        event.preventDefault();
        return;
      }
      if (isTextEntry(event.target as HTMLElement | null)) return;
      if (event.code === "Escape") {
        this.setFlying(false);
      } else if (isMoveKey(event.code)) {
        this.held.add(event.code);
        event.preventDefault();
      }
    });
    window.addEventListener("keyup", (event) => {
      this.held.delete(event.code);
      if (this.flying && opensWindowMenu(event)) event.preventDefault(); // the menu bar opens when Alt is let go
    });
    window.addEventListener("blur", () => this.held.clear());
    canvas.addEventListener("mousemove", (event) => {
      if (!this.flying || document.pointerLockElement !== canvas) return;
      this.fly.look(event.movementX, event.movementY);
      this.requestRender();
      this.schedulePointer();
    });
    canvas.addEventListener("wheel", (event) => {
      if (!this.flying) return;
      event.preventDefault();
      // By distance scrolled, not by event: a trackpad sends many small events for one swipe.
      const steps = this.wheel.push(event.deltaY, event.deltaMode);
      if (steps === 0) return;
      this.fly.changeSpeed(-steps); // scrolling up (negative) is faster
      this.onFlyChange?.(true, this.locked); // the hint shows the speed
    }, { passive: false });
    document.addEventListener("pointerlockchange", () => {
      const nowLocked = document.pointerLockElement === canvas;
      // Escape releases the capture before the page sees the key; that ends fly mode.
      if (this.locked && !nowLocked && this.flying) this.setFlying(false);
      this.locked = nowLocked;
    });

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement ?? canvas);
    this.resize();
  }

  get isFlying(): boolean {
    return this.flying;
  }

  /** Draw with this fraction of the screen's width and height (1 = full, 0.5 = performance mode). The canvas keeps
   *  its size on screen, so picking, measuring and the readout are unaffected; the browser stretches the picture. */
  setRenderScale(scale: number): void {
    if (scale === this.renderScale) return;
    this.renderScale = scale;
    this.applyPixelRatio();
    this.requestRender();
  }

  /** The drawing buffer's size in pixels and the pixel ratio in use, for the self-check. */
  drawingBuffer(): { width: number; height: number; pixelRatio: number } {
    return { width: this.canvas.width, height: this.canvas.height, pixelRatio: this.renderer.getPixelRatio() };
  }

  /** Draw calls of the last frame drawn, for the self-check and for comparing builds. */
  drawCalls(): number {
    return this.renderer.info.render.calls;
  }

  private applyPixelRatio(): void {
    this.renderer.setPixelRatio(pixelRatioFor(window.devicePixelRatio, this.renderScale)); // resizes the buffer itself
  }

  /** The screen's pixel ratio changes with the Windows scaling and when the window moves to another monitor. A media
   *  query for the current ratio fires once when it stops being true; it is armed again for the new ratio. */
  private watchPixelRatio(): void {
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    query.addEventListener("change", () => {
      this.applyPixelRatio();
      this.requestRender();
      this.watchPixelRatio();
    }, { once: true });
  }

  /** Fly speed in game units per second (the wheel changes it while flying). */
  get flySpeed(): number {
    return this.fly.speed;
  }

  /** True while the mouse pointer is captured for mouse look (false in fly mode when the capture was refused). */
  get isCaptured(): boolean {
    return this.locked;
  }

  toggleFlying(): void {
    this.setFlying(!this.flying);
  }

  /** Start or end fly mode. Starting captures the mouse pointer where the page allows it (a key press
   *  counts as the user's gesture); without the capture the keys still fly, but the mouse does not look. */
  setFlying(on: boolean): void {
    if (on === this.flying) return;
    this.flying = on;
    this.held.clear();
    this.wheel.reset();
    if (on) {
      this.controls.enabled = false;
      this.fly.sync();
      this.lastFrame = performance.now();
      requestAnimationFrame((time) => this.flyFrame(time));
      const report = (captured: boolean) => { if (this.flying) this.onFlyChange?.(true, captured); };
      try {
        const request = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (request && typeof request.then === "function") request.then(() => report(true), () => report(false));
        else report(true);
      } catch {
        report(false);
      }
    } else {
      if (document.pointerLockElement === this.canvas) document.exitPointerLock();
      // Hand back to the orbit controls: orbit around a point ahead, as far as the old target was.
      const distance = Math.max(this.camera.position.distanceTo(this.controls.target), 10);
      const ahead = this.camera.getWorldDirection(new Vector3());
      this.controls.target.copy(this.camera.position).addScaledVector(ahead, distance);
      this.controls.enabled = true;
      this.controls.update();
      this.onFlyChange?.(false, false);
    }
    this.requestRender();
  }

  private flyFrame(time: number): void {
    if (!this.flying) return;
    const seconds = Math.min((time - this.lastFrame) / 1000, 0.1); // a stalled frame does not jump
    this.lastFrame = time;
    if (this.fly.move(this.held, seconds)) {
      this.requestRender();
      this.schedulePointer();
    }
    requestAnimationFrame((next) => this.flyFrame(next));
  }

  /** Replace the level on screen. The caller keeps ownership and disposes the old one. */
  show(level: LevelScene | null): void {
    if (this.level) this.scene.remove(this.level.root);
    this.level = level;
    if (level) this.scene.add(level.root);
    this.requestRender();
  }

  /** Replace the splines and markers on screen. The caller keeps ownership. */
  showExtras(extras: ExtrasScene | null): void {
    if (this.extras) this.scene.remove(this.extras.splines, this.extras.markers);
    this.extras = extras;
    if (extras) this.scene.add(extras.splines, extras.markers);
    this.requestRender();
  }

  /** Replace the collision layer on screen. The caller keeps ownership and disposes the old one. */
  showCollision(collision: CollisionScene | null): void {
    if (this.collision) this.scene.remove(this.collision.root);
    this.collision = collision;
    if (collision) this.scene.add(collision.root);
    this.requestRender();
  }

  /** Replace the trigger boxes on screen. The caller keeps ownership and disposes the old ones. */
  showTriggers(triggers: TriggerScene | null): void {
    if (this.triggers) this.scene.remove(this.triggers.root);
    this.triggers = triggers;
    if (triggers) this.scene.add(triggers.root);
    this.requestRender();
  }

  /** The drawn level geometry and, when shown, the collision layer: the objects a point can be read from.
   *  The raycaster does not skip hidden objects by itself, so only objects shown with all their parents are taken. */
  private geometryObjects(): Object3D[] {
    const shown = (object: Object3D) => {
      for (let at: Object3D | null = object; at; at = at.parent) if (!at.visible) return false;
      return true;
    };
    const roots = [this.level?.root, this.collision?.root].filter((root): root is Group => !!root && shown(root));
    return roots.flatMap((root) => root.children.filter((child) => child.visible));
  }

  private hitAt(normalised: Vector2): GeometryPoint | null {
    this.camera.updateMatrixWorld(); // the camera may have moved since the last frame was drawn
    const raycaster = new Raycaster();
    raycaster.setFromCamera(normalised, this.camera);
    const hit = firstShownHit(raycaster.intersectObjects(this.geometryObjects(), false)); // hidden kinds are passed through
    if (!hit) return null;
    return { point: [hit.point.x, hit.point.y, hit.point.z], node: nodeOfHit(hit) };
  }

  /** The drawn geometry at a point of the window (client coordinates), or null. */
  pointAt(clientX: number, clientY: number): GeometryPoint | null {
    const rect = this.canvas.getBoundingClientRect();
    return this.hitAt(new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1));
  }

  /** The drawn geometry under the cross in the middle of the view, or null. */
  pointAtCentre(): GeometryPoint | null {
    return this.hitAt(new Vector2(0, 0));
  }

  /** Report the point under the mouse (or the cross while flying) once in the next frame. */
  private schedulePointer(): void {
    if (this.pointerPending || !this.onPointer) return;
    this.pointerPending = true;
    requestAnimationFrame(() => {
      this.pointerPending = false;
      const captured = this.flying && document.pointerLockElement === this.canvas;
      const at = captured ? this.pointAtCentre() : this.pointerAt ? this.pointAt(this.pointerAt.x, this.pointerAt.y) : null;
      this.onPointer?.(at);
    });
  }

  /** Draw the measuring line from `from` to `to`, only the first point (`to` null), or nothing (both null). */
  showMeasure(from: Point | null, to: Point | null): void {
    for (const child of [...this.measureGroup.children]) {
      (child as Line).geometry.dispose();
      this.measureGroup.remove(child);
    }
    const points = [from, to].filter((point): point is Point => point !== null);
    if (points.length) {
      const geometry = () => new BufferGeometry().setAttribute("position", new Float32BufferAttribute(points.flat(), 3));
      const ends = new Points(geometry(), this.measureMaterials[1]);
      ends.renderOrder = 10;
      this.measureGroup.add(ends);
      if (points.length === 2) {
        const line = new Line(geometry(), this.measureMaterials[0]);
        line.renderOrder = 10;
        this.measureGroup.add(line);
      }
    }
    this.requestRender();
  }

  /** The camera now: its position and the point it turns around (while flying, a point straight ahead). */
  cameraState(): CameraState {
    const position = this.camera.position.toArray() as [number, number, number];
    if (!this.flying) return { position, target: this.controls.target.toArray() as [number, number, number] };
    const distance = Math.max(this.camera.position.distanceTo(this.controls.target), 10);
    const ahead = this.camera.position.clone().addScaledVector(this.camera.getWorldDirection(new Vector3()), distance);
    return { position, target: ahead.toArray() as [number, number, number] };
  }

  /** Put the camera back where a bookmark says. Leaves fly mode first, so the orbit controls take over. */
  setCameraState(state: CameraState): void {
    this.setFlying(false);
    this.camera.position.fromArray(state.position);
    this.controls.target.fromArray(state.target);
    this.controls.update();
    this.fly.sync();
    this.requestRender();
    this.schedulePointer();
  }

  /** The camera's position, for the readout. */
  cameraPosition(): Point {
    return this.camera.position.toArray() as [number, number, number];
  }

  /** The visible trigger nearest the camera at a point of the window, or null. */
  private pick(clientX: number, clientY: number): number | null {
    if (!this.triggers) return null;
    const rect = this.canvas.getBoundingClientRect();
    const point = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const raycaster = new Raycaster();
    raycaster.setFromCamera(point, this.camera);
    const hit = raycaster.intersectObjects(this.triggers.pickable() as Object3D[], false)[0];
    return hit ? (hit.object.userData.trigger as number) : null;
  }

  /** Move the camera so that `box` fills the view, keeping the viewing direction. */
  focus(box: Box3): void {
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new Sphere());
    const radius = Math.max(sphere.radius, 2);
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    if (direction.lengthSq() === 0) direction.copy(VIEW_DIRECTION);
    const distance = (radius / Math.sin((this.camera.fov * Math.PI) / 360)) * 1.3;
    this.controls.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).addScaledVector(direction, distance);
    this.controls.update();
    this.requestRender();
  }

  /** Point the camera at the whole level (its geometry, or its trigger boxes when it has none). */
  fit(): void {
    let bounds = this.level ? this.level.bounds() : new Box3();
    if (bounds.isEmpty() && this.triggers) bounds = this.triggers.bounds();
    const sphere = bounds.isEmpty() ? new Sphere(new Vector3(), 100) : bounds.getBoundingSphere(new Sphere());
    const radius = Math.max(sphere.radius, 1);
    const distance = radius / Math.sin((this.camera.fov * Math.PI) / 360);
    this.camera.near = radius / 2000;
    this.camera.far = radius * 40;
    this.camera.position.copy(sphere.center).addScaledVector(VIEW_DIRECTION, distance * 0.85);
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(sphere.center);
    this.controls.maxDistance = radius * 20;
    this.controls.update();
    this.fly.sync();
    this.axes.scale.setScalar(radius * 0.08);
    this.requestRender();
  }

  /** Put the camera at `position`, looking at `target` (both in level coordinates). */
  lookFrom(position: [number, number, number], target: [number, number, number]): void {
    this.camera.position.fromArray(position);
    this.controls.target.fromArray(target);
    this.controls.update();
    this.requestRender();
  }

  requestRender(): void {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      this.renderer.render(this.scene, this.camera);
    });
  }

  /** The camera's position and viewing direction, for the panel. */
  view(): { position: number[]; direction: number[] } {
    return { position: this.camera.position.toArray(), direction: this.camera.getWorldDirection(new Vector3()).toArray() };
  }

  private resize(): void {
    const width = this.canvas.clientWidth || 1;
    const height = this.canvas.clientHeight || 1;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }
}
