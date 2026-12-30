import type { ClockSpeed, PaceMode } from '../types.ts';

export interface InputCallbacks {
  onPace?: (pace: PaceMode) => void;
  onTogglePause?: () => void;
  onSpeed?: (speed: ClockSpeed) => void;
  onToggleMap?: () => void;
  onToggleFog?: () => void;
  onToggleDiary?: () => void;
  onTransfer?: () => void;
  onBoardShip?: () => void;
  onEnterVillage?: () => void;
  onAskBearers?: () => void;
  onOpenEurope?: () => void;
  onOpenPack?: () => void;
  onToggleBathymetry?: () => void;
  onExcavateMegalith?: () => void;
  onSonarPulse?: () => void;
  onStrike?: () => void;
  shouldInterceptSpace?: () => boolean;
  onEscape?: () => void;
  onClickCanvas?: (clientX: number, clientY: number) => void;
  onFirstGesture?: () => void;
}

export interface InputPollResult {
  dx: number;
  dy: number;
  panDelta: { x: number; y: number };
  zoomDelta: number;
}

const CLICK_DRAG_THRESHOLD_PX = 6;
const GAMEPAD_DEADZONE = 0.18;

const SPEED_LADDER: readonly ClockSpeed[] = [0, 1, 2, 4];

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Unified keyboard, mouse, and Gamepad input controller for the 3D diorama.
 * Emits one-shot action callbacks and exposes per-frame polled movement/camera deltas.
 */
export class InputController {
  private readonly canvas: HTMLElement;
  private readonly callbacks: InputCallbacks;

  private readonly keysDown = new Set<string>();
  private gestureFired = false;

  private leftDown = false;
  private leftStartX = 0;
  private leftStartY = 0;
  private leftDragged = false;

  private panning = false;
  private lastPanX = 0;
  private lastPanY = 0;

  private panAccumX = 0;
  private panAccumY = 0;
  private zoomAccum = 0;

  private readonly prevPadButtons = new Map<number, boolean[]>();
  private padSpeedIndex = 1;
  private spaceActionMode: 'pause' | 'strike' = 'pause';

  constructor(canvas: HTMLElement, callbacks: InputCallbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);

    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.handleContextMenu);
  }

  public poll(): InputPollResult {
    let dx = 0;
    let dy = 0;

    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) dx -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) dx += 1;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) dy -= 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) dy += 1;

    const padVec = this.pollGamepad();
    if (Math.hypot(padVec.dx, padVec.dy) > 0.001) {
      dx += padVec.dx;
      dy += padVec.dy;
    }

    const mag = Math.hypot(dx, dy);
    if (mag > 1) {
      dx /= mag;
      dy /= mag;
    }

    const panDelta = { x: this.panAccumX, y: this.panAccumY };
    const zoomDelta = this.zoomAccum;
    this.panAccumX = 0;
    this.panAccumY = 0;
    this.zoomAccum = 0;

    return { dx, dy, panDelta, zoomDelta };
  }

  public setSpaceActionMode(mode: 'pause' | 'strike'): void {
    this.spaceActionMode = mode;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);

    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.canvas.removeEventListener('contextmenu', this.handleContextMenu);

    this.keysDown.clear();
    this.prevPadButtons.clear();
  }

  private fireFirstGesture(): void {
    if (this.gestureFired) return;
    this.gestureFired = true;
    this.callbacks.onFirstGesture?.();
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    this.fireFirstGesture();

    const { code } = event;

    if (code === 'Escape' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (!event.repeat) {
        this.callbacks.onEscape?.();
      }
      return;
    }

    if (isEditableTarget(event.target)) {
      this.keysDown.clear();
      return;
    }

    if (event.ctrlKey || event.metaKey || event.altKey) return;

    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      event.preventDefault();
    }

    this.keysDown.add(code);

    if (event.repeat) return;

    switch (code) {
      case 'Digit1':
        this.callbacks.onPace?.(1);
        break;
      case 'Digit2':
        this.callbacks.onPace?.(2);
        break;
      case 'Digit3':
        this.callbacks.onPace?.(3);
        break;
      case 'Space':
        if (this.spaceActionMode === 'strike' || this.callbacks.shouldInterceptSpace?.()) {
          this.callbacks.onStrike?.();
        } else {
          this.callbacks.onTogglePause?.();
        }
        break;
      case 'KeyM':
        this.callbacks.onToggleMap?.();
        break;
      case 'KeyF':
        this.callbacks.onToggleFog?.();
        break;
      case 'KeyJ':
        this.callbacks.onToggleDiary?.();
        break;
      case 'KeyT':
        this.callbacks.onTransfer?.();
        break;
      case 'KeyB':
        this.callbacks.onBoardShip?.();
        break;
      case 'KeyE':
        this.callbacks.onEnterVillage?.();
        break;
      case 'KeyR':
        this.callbacks.onAskBearers?.();
        break;
      case 'KeyP':
        this.callbacks.onOpenEurope?.();
        break;
      case 'KeyI':
        this.callbacks.onOpenPack?.();
        break;
      case 'KeyG':
        this.callbacks.onToggleBathymetry?.();
        break;
      case 'KeyX':
        this.callbacks.onExcavateMegalith?.();
        break;
      case 'KeyQ':
        this.callbacks.onSonarPulse?.();
        break;
      case 'BracketLeft':
        this.stepSpeed(-1);
        break;
      case 'BracketRight':
        this.stepSpeed(1);
        break;
    }
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.keysDown.delete(event.code);
  };

  private readonly handleBlur = (): void => {
    this.keysDown.clear();
    this.leftDown = false;
    this.panning = false;
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    this.fireFirstGesture();

    if (event.button === 0) {
      this.leftDown = true;
      this.leftDragged = false;
      this.leftStartX = event.clientX;
      this.leftStartY = event.clientY;
    } else if (event.button === 1 || event.button === 2) {
      event.preventDefault();
      this.panning = true;
      this.lastPanX = event.clientX;
      this.lastPanY = event.clientY;
    }
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (this.leftDown) {
      const dist = Math.hypot(event.clientX - this.leftStartX, event.clientY - this.leftStartY);
      if (dist >= CLICK_DRAG_THRESHOLD_PX) {
        this.leftDragged = true;
      }
    }

    if (this.panning) {
      this.panAccumX += event.clientX - this.lastPanX;
      this.panAccumY += event.clientY - this.lastPanY;
      this.lastPanX = event.clientX;
      this.lastPanY = event.clientY;
    }
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (event.button === 0 && this.leftDown) {
      const wasClick = !this.leftDragged;
      this.leftDown = false;
      this.leftDragged = false;
      if (wasClick) {
        this.callbacks.onClickCanvas?.(event.clientX, event.clientY);
      }
    }

    if ((event.button === 1 || event.button === 2) && this.panning) {
      this.panning = false;
    } else if (event.type === 'pointercancel') {
      this.leftDown = false;
      this.leftDragged = false;
      this.panning = false;
    }
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    this.fireFirstGesture();

    // Normalize pixel, line, and page wheel modes into consistent zoom delta units.
    let delta = event.deltaY;
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
      delta *= 32;
    } else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
      delta *= 240;
    }

    this.zoomAccum += delta / 120;
  };

  private readonly handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private stepSpeed(dir: -1 | 1): void {
    const nextIdx = Math.max(0, Math.min(SPEED_LADDER.length - 1, this.padSpeedIndex + dir));
    this.padSpeedIndex = nextIdx;
    this.callbacks.onSpeed?.(SPEED_LADDER[nextIdx]);
  }

  private pollGamepad(): { dx: number; dy: number } {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return { dx: 0, dy: 0 };
    }

    let pads: Array<Gamepad | null>;
    try {
      pads = navigator.getGamepads();
    } catch {
      return { dx: 0, dy: 0 };
    }

    let dx = 0;
    let dy = 0;

    for (const pad of pads) {
      if (!pad || !pad.connected) continue;

      const rawX = pad.axes[0] ?? 0;
      const rawY = pad.axes[1] ?? 0;
      const radial = Math.hypot(rawX, rawY);
      if (radial > GAMEPAD_DEADZONE) {
        const scaled = Math.min(1, (radial - GAMEPAD_DEADZONE) / (1 - GAMEPAD_DEADZONE));
        dx += (rawX / radial) * scaled;
        dy += (rawY / radial) * scaled;
      }

      if (pad.buttons[14]?.pressed) dx -= 1;
      if (pad.buttons[15]?.pressed) dx += 1;
      if (pad.buttons[12]?.pressed) dy -= 1;
      if (pad.buttons[13]?.pressed) dy += 1;

      const prev = this.prevPadButtons.get(pad.index) ?? [];
      const isJustPressed = (idx: number): boolean => {
        const now = Boolean(pad.buttons[idx]?.pressed);
        const before = Boolean(prev[idx]);
        if (now && !before) this.fireFirstGesture();
        return now && !before;
      };

      if (isJustPressed(0) || isJustPressed(9)) this.callbacks.onTogglePause?.(); // A / Start
      if (isJustPressed(2)) this.callbacks.onToggleFog?.(); // X
      if (isJustPressed(3)) this.callbacks.onToggleMap?.(); // Y
      if (isJustPressed(4)) this.stepSpeed(-1); // LB
      if (isJustPressed(5)) this.stepSpeed(1); // RB
      if (isJustPressed(8)) this.callbacks.onToggleDiary?.(); // View / Select

      this.prevPadButtons.set(
        pad.index,
        pad.buttons.map((b) => Boolean(b?.pressed)),
      );
    }

    return { dx, dy };
  }
}
