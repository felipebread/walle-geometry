/** Fly camera: WASD moves, Q and E go down and up, the mouse looks around. No DOM here, so it runs in tests;
 *  the view (viewer.ts) feeds it held keys, mouse movement and frame times.
 *
 *  W and S move along the viewing direction (so looking down and pressing W flies down), A and D sideways
 *  along the horizon, E and Q straight up and down in the level (Y is up in the game's coordinates). */
import { Euler, Vector3, type Camera } from "three";

/** Physical keys (KeyboardEvent.code), so the layout does not matter: on an AZERTY keyboard they are the
 *  keys in the same places. */
export const FLY_KEYS = {
  forward: "KeyW", back: "KeyS", left: "KeyA", right: "KeyD", up: "KeyE", down: "KeyQ",
} as const;
const MOVE_KEYS: ReadonlySet<string> = new Set(Object.values(FLY_KEYS));

const MAX_PITCH = (89 * Math.PI) / 180;
const UP = new Vector3(0, 1, 0);

export function isMoveKey(code: string): boolean {
  return MOVE_KEYS.has(code);
}

export class FlyCamera {
  /** Game units per second. */
  speed = 10;
  /** Radians per pixel of mouse movement. */
  sensitivity = 0.0025;
  private yaw = 0;
  private pitch = 0;
  private readonly camera: Camera;

  constructor(camera: Camera) {
    this.camera = camera;
    this.sync();
  }

  /** Take yaw and pitch from the camera as it is now (after the orbit controls moved it). */
  sync(): void {
    const angles = new Euler().setFromQuaternion(this.camera.quaternion, "YXZ");
    this.yaw = angles.y;
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, angles.x));
    this.apply();
  }

  /** Turn by a mouse movement in pixels: right turns right, down looks down. */
  look(dx: number, dy: number): void {
    this.yaw -= dx * this.sensitivity;
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch - dy * this.sensitivity));
    this.apply();
  }

  /** Move for `seconds` with the given keys held. True when the camera moved. */
  move(held: ReadonlySet<string>, seconds: number): boolean {
    const forward = this.camera.getWorldDirection(new Vector3());
    const right = new Vector3().crossVectors(forward, UP).normalize();
    if (right.lengthSq() === 0) right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const step = new Vector3();
    if (held.has(FLY_KEYS.forward)) step.add(forward);
    if (held.has(FLY_KEYS.back)) step.sub(forward);
    if (held.has(FLY_KEYS.right)) step.add(right);
    if (held.has(FLY_KEYS.left)) step.sub(right);
    if (held.has(FLY_KEYS.up)) step.add(UP);
    if (held.has(FLY_KEYS.down)) step.sub(UP);
    if (step.lengthSq() === 0 || seconds <= 0) return false;
    this.camera.position.addScaledVector(step.normalize(), this.speed * seconds);
    this.camera.updateMatrixWorld();
    return true;
  }

  /** Faster or slower by mouse-wheel steps (one step = 25%), within 0.1 to 10,000 units per second. */
  changeSpeed(steps: number): void {
    this.speed = Math.max(0.1, Math.min(10000, this.speed * 1.25 ** steps));
  }

  private apply(): void {
    this.camera.quaternion.setFromEuler(new Euler(this.pitch, this.yaw, 0, "YXZ"));
    this.camera.updateMatrixWorld();
  }
}

/** A key's name for the panel: "Right Shift" for ShiftRight, "F" for KeyF, "5" for Digit5. */
export function keyName(code: string): string {
  const side = /^(Shift|Control|Alt|Meta)(Left|Right)$/.exec(code);
  if (side) return `${side[2]} ${side[1] === "Control" ? "Ctrl" : side[1]}`;
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1];
  const digit = /^Digit(\d)$/.exec(code);
  if (digit) return digit[1];
  return code.replace(/^Numpad/, "Numpad ").replace(/^Arrow/, "Arrow ");
}

/** Pixels of wheel movement that make one speed step. A notched mouse wheel sends about this much per notch. */
export const WHEEL_STEP = 100;
/** Pixels in one line or page of a wheel that reports lines or pages (`deltaMode` 1 and 2) instead of pixels. */
const LINE_PIXELS = 34;
const PAGE_PIXELS = 800;

/** Turns wheel events into whole speed steps by how far the wheel moved, not by how many events came: a
 *  high-resolution wheel or a trackpad sends many small events for one swipe, and each must not count as a step.
 *  The remainder carries over to the next event, and turning the wheel the other way drops it. */
export class WheelSteps {
  private rest = 0;

  /** Add one wheel event (`deltaY`, `deltaMode` as the browser gives them). Returns whole steps, with the sign
   *  of `deltaY`, so 0 until enough has been scrolled. */
  push(deltaY: number, deltaMode = 0): number {
    const pixels = deltaY * (deltaMode === 1 ? LINE_PIXELS : deltaMode === 2 ? PAGE_PIXELS : 1);
    if (pixels === 0 || !Number.isFinite(pixels)) return 0;
    if (Math.sign(pixels) !== Math.sign(this.rest)) this.rest = 0;
    this.rest += pixels;
    const steps = Math.trunc(this.rest / WHEEL_STEP) || 0; // `|| 0`: not -0
    this.rest -= steps * WHEEL_STEP;
    return steps;
  }

  reset(): void {
    this.rest = 0;
  }
}
