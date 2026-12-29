import * as THREE from 'three';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Smooth continuous tabletop diorama camera controller:
 * - zoomNormalized = 0.0: close tilted (~50°) local tactical diorama around the party
 * - zoomNormalized = 1.0: high overhead tabletop World Chart showing the entire Americas
 */
export class DioramaCameraController {
  readonly camera: THREE.PerspectiveCamera;

  private worldWidth = 256;
  private worldHeight = 400;

  private currentZoom = 0.1;
  private targetZoom = 0.1;
  private savedLocalZoom = 0.1;

  private currentFocusX = 238;
  private currentFocusZ = 100;
  private panOffsetX = 0;
  private panOffsetZ = 0;
  private targetPanOffsetX = 0;
  private targetPanOffsetZ = 0;

  private currentDistance = 30;
  private currentPitchRad = (50 * Math.PI) / 180;
  private currentTargetX = 238;
  private currentTargetZ = 100;

  constructor(aspect = 16 / 9) {
    this.camera = new THREE.PerspectiveCamera(40, Math.max(0.2, aspect), 0.5, 2400);
    this.applyCameraPose(true);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = Math.max(0.2, aspect);
    this.camera.updateProjectionMatrix();
  }

  setWorldBounds(width: number, height: number): void {
    this.worldWidth = Math.max(16, width);
    this.worldHeight = Math.max(16, height);
  }

  focusOn(x: number, z: number, resetPan = true): void {
    this.currentFocusX = clamp(x, 0, this.worldWidth);
    this.currentFocusZ = clamp(z, 0, this.worldHeight);
    if (resetPan) {
      this.targetPanOffsetX = 0;
      this.targetPanOffsetZ = 0;
      this.panOffsetX = 0;
      this.panOffsetZ = 0;
    }
    this.applyCameraPose(true);
  }

  applyZoomDelta(delta: number): void {
    // Support both normalized small deltas and raw wheel deltaY values gracefully.
    const normalizedStep = Math.abs(delta) > 2 ? delta * 0.00075 : delta;
    this.targetZoom = clamp(this.targetZoom + normalizedStep, 0, 1);
    if (this.targetZoom < 0.65) {
      this.savedLocalZoom = this.targetZoom;
    }
  }

  applyPanDelta(dxScreen: number, dyScreen: number): void {
    // Scale screen drag proportionally to distance so dragging feels glued to the board.
    const panScale = Math.max(0.035, this.currentDistance * 0.00145);
    this.targetPanOffsetX -= dxScreen * panScale;
    this.targetPanOffsetZ -= dyScreen * panScale;

    const maxPanX = this.worldWidth * 0.65;
    const maxPanZ = this.worldHeight * 0.65;
    this.targetPanOffsetX = clamp(this.targetPanOffsetX, -maxPanX, maxPanX);
    this.targetPanOffsetZ = clamp(this.targetPanOffsetZ, -maxPanZ, maxPanZ);
  }

  toggleWorldMap(): boolean {
    if (this.isWorldMap()) {
      this.targetZoom = clamp(this.savedLocalZoom, 0, 0.45);
    } else {
      this.savedLocalZoom = clamp(this.targetZoom, 0, 0.45);
      this.targetZoom = 1.0;
    }
    return this.isWorldMap();
  }

  isWorldMap(): boolean {
    return this.targetZoom >= 0.65;
  }

  getZoomState(): { zoomNormalized: number; isWorldMap: boolean } {
    return {
      zoomNormalized: this.currentZoom,
      isWorldMap: this.isWorldMap(),
    };
  }

  getFocusPoint(): { x: number; z: number } {
    return { x: this.currentTargetX, z: this.currentTargetZ };
  }

  getCurrentDistance(): number {
    return this.currentDistance;
  }

  private getWorldChartDistance(): number {
    const vFov = (this.camera.fov * Math.PI) / 180;
    const hFov = 2 * Math.atan(Math.tan(vFov * 0.5) * this.camera.aspect);
    const padW = this.worldWidth * 1.14;
    const padH = this.worldHeight * 1.14;
    const distH = padH * 0.5 / Math.tan(vFov * 0.5);
    const distW = padW * 0.5 / Math.tan(hFov * 0.5);
    return Math.max(distH, distW) * 1.02;
  }

  update(dtSeconds: number, followX: number, followZ: number): void {
    const dt = Math.min(Math.max(dtSeconds, 0), 0.1);
    const dampFast = 1 - Math.exp(-9.5 * dt);
    const dampFollow = 1 - Math.exp(-6.2 * dt);

    this.currentZoom += (this.targetZoom - this.currentZoom) * dampFast;
    this.panOffsetX += (this.targetPanOffsetX - this.panOffsetX) * dampFast;
    this.panOffsetZ += (this.targetPanOffsetZ - this.panOffsetZ) * dampFast;

    if (Math.abs(followX - this.currentFocusX) > this.worldWidth * 0.45) {
      this.currentFocusX = followX;
      this.currentTargetX = clamp(followX + this.panOffsetX, 0, this.worldWidth);
    } else {
      this.currentFocusX += (followX - this.currentFocusX) * dampFollow;
    }
    this.currentFocusZ += (followZ - this.currentFocusZ) * dampFollow;

    // Smoothly blend camera target from (party + pan) at local zoom toward board center at world-chart zoom.
    const centerWeight = Math.pow(clamp((this.currentZoom - 0.52) / 0.48, 0, 1), 1.4);
    const desiredLocalX = clamp(this.currentFocusX + this.panOffsetX, 0, this.worldWidth);
    const desiredLocalZ = clamp(this.currentFocusZ + this.panOffsetZ, 0, this.worldHeight);
    const boardCenterX = this.worldWidth * 0.5;
    const boardCenterZ = this.worldHeight * 0.5;

    const desiredTargetX = lerp(desiredLocalX, boardCenterX, centerWeight);
    const desiredTargetZ = lerp(desiredLocalZ, boardCenterZ, centerWeight);

    this.currentTargetX += (desiredTargetX - this.currentTargetX) * dampFast;
    this.currentTargetZ += (desiredTargetZ - this.currentTargetZ) * dampFast;

    const minDist = 20;
    const maxDist = this.getWorldChartDistance();
    // Exponential zoom curve gives uniform perceived speed from close caravel to entire Americas.
    const desiredDist = minDist * Math.pow(maxDist / minDist, this.currentZoom);
    // ~50° tilt at close diorama view rising smoothly to ~83° overhead tabletop chart.
    const desiredPitchDeg = lerp(50, 83, Math.pow(this.currentZoom, 1.35));
    const desiredPitchRad = (desiredPitchDeg * Math.PI) / 180;

    this.currentDistance += (desiredDist - this.currentDistance) * dampFast;
    this.currentPitchRad += (desiredPitchRad - this.currentPitchRad) * dampFast;

    this.applyCameraPose(false);
  }

  private applyCameraPose(immediate: boolean): void {
    if (immediate) {
      const minDist = 20;
      const maxDist = this.getWorldChartDistance();
      this.currentDistance = minDist * Math.pow(maxDist / minDist, this.currentZoom);
      const pitchDeg = lerp(50, 83, Math.pow(this.currentZoom, 1.35));
      this.currentPitchRad = (pitchDeg * Math.PI) / 180;
      this.currentTargetX = clamp(this.currentFocusX + this.panOffsetX, 0, this.worldWidth);
      this.currentTargetZ = clamp(this.currentFocusZ + this.panOffsetZ, 0, this.worldHeight);
    }

    const horiz = Math.cos(this.currentPitchRad) * this.currentDistance;
    const vert = Math.sin(this.currentPitchRad) * this.currentDistance;

    // Slight south offset looks north across the relief slopes toward sunlit peaks.
    this.camera.position.set(
      this.currentTargetX,
      vert,
      this.currentTargetZ + horiz,
    );
    this.camera.lookAt(this.currentTargetX, 0.25, this.currentTargetZ);
  }
}
