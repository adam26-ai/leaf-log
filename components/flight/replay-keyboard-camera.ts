import { cameraVelocityStep } from "@/lib/flights/replay-camera";

export const CAMERA_KEYBOARD_HELP = "WASD pan · Q/E rotate · R/F tilt · +/− zoom · Shift slow";

type CameraMotion = [panX: number, panY: number, bearing: number, pitch: number, zoom: number];
const cameraKeys = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "KeyR", "KeyF", "Equal", "Minus", "NumpadAdd", "NumpadSubtract"]);
const panKeys = new Set(["KeyW", "KeyA", "KeyS", "KeyD"]);
const stopped: CameraMotion = [0, 0, 0, 0, 0];

/** Use the focused map's display clock, independently of OS key repeat. */
export function installKeyboardCamera(canvas: HTMLElement, callbacks: {
  begin: () => void;
  pan: () => void;
  move: (motion: CameraMotion) => void;
  end: () => void;
}) {
  const held = new Set<string>();
  let precision = false;
  let velocity: CameraMotion = [...stopped];
  let frame: number | null = null;
  let previous = 0;

  function axis(positive: string[], negative: string[]) {
    return Number(positive.some(key => held.has(key))) - Number(negative.some(key => held.has(key)));
  }

  function stop() {
    if (frame != null) {
      cancelAnimationFrame(frame);
      frame = null;
      callbacks.end();
    }
    held.clear();
    velocity = [...stopped];
    precision = false;
  }

  function tick(now: number) {
    // Avoid a large accidental movement when the browser or tab stalls.
    const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
    previous = now;
    const factor = precision ? 0.28 : 1;
    const targets: CameraMotion = [
      axis(["KeyD"], ["KeyA"]) * 240 * factor,
      axis(["KeyS"], ["KeyW"]) * 240 * factor,
      axis(["KeyE"], ["KeyQ"]) * 28 * factor,
      axis(["KeyR"], ["KeyF"]) * 20 * factor,
      axis(["Equal", "NumpadAdd"], ["Minus", "NumpadSubtract"]) * 0.9 * factor,
    ];
    // Equal diagonal and cardinal pan speed.
    if (targets[0] !== 0 && targets[1] !== 0) {
      targets[0] *= Math.SQRT1_2;
      targets[1] *= Math.SQRT1_2;
    }
    const movement: CameraMotion = [...stopped];
    for (let i = 0; i < velocity.length; i++) {
      [velocity[i], movement[i]] = cameraVelocityStep(velocity[i], targets[i], dt);
    }
    callbacks.move(movement);
    if (!held.size && velocity.every((value, i) => Math.abs(value) < [0.4, 0.4, 0.04, 0.04, 0.002][i])) {
      stop();
      return;
    }
    frame = requestAnimationFrame(tick);
  }

  function keyDown(event: KeyboardEvent) {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    precision = event.shiftKey;
    if (!cameraKeys.has(event.code)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat || held.has(event.code)) return;
    held.add(event.code);
    if (frame == null) {
      callbacks.begin();
      previous = performance.now();
      frame = requestAnimationFrame(tick);
    }
    if (panKeys.has(event.code)) callbacks.pan();
  }

  function keyUp(event: KeyboardEvent) {
    precision = event.shiftKey;
    if (!held.delete(event.code)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  canvas.addEventListener("keydown", keyDown, true);
  window.addEventListener("keyup", keyUp, true);
  canvas.addEventListener("blur", stop);
  window.addEventListener("blur", stop);
  return () => {
    stop();
    canvas.removeEventListener("keydown", keyDown, true);
    window.removeEventListener("keyup", keyUp, true);
    canvas.removeEventListener("blur", stop);
    window.removeEventListener("blur", stop);
  };
}
