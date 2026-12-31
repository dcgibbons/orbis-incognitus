import * as THREE from 'three';
import type {
  PropStyle,
  VillageAgent,
  VillageAgentKind,
  VillageCombatFlash,
  VillageInteriorState,
  WaterfrontBuilding,
  WaterfrontBuildingId,
  WaterfrontState,
} from '../types.ts';
import {
  animateArticulatedCharacter,
  buildArticulatedExplorer,
  buildArticulatedVillager,
  createBillowingSailGeometry,
  createLoftedHullGeometry,
  normalizeCharacterEra,
} from './characterMesh.ts';
import type { ArticulatedCharacter, ArticulatedVillager, CharacterEra } from './characterMesh.ts';
import { PALETTE } from './palette.ts';

/** Extruded modern pitched gable roof with overhanging eaves & ridge beam. */
function createPitchedRoofGeometry(width: number, depth: number, height: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(0, height);
  shape.lineTo(hw, 0);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.03,
    bevelSegments: 1,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/** Recessed framed window with warm interior glow, sill & optional timber shutters. */
function addFramedWindow(
  parent: THREE.Group,
  res: ReturnType<typeof createResourceTracker>,
  x: number,
  y: number,
  z: number,
  rotY: number,
  w = 0.52,
  h = 0.64,
  frameMat: THREE.Material,
  glowMat: THREE.Material,
  shutterMat?: THREE.Material,
): void {
  const wg = new THREE.Group();
  wg.position.set(x, y, z);
  wg.rotation.y = rotY;
  const pane = new THREE.Mesh(res.geo(new THREE.BoxGeometry(w, h, 0.06)), glowMat);
  const mullionV = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.045, h + 0.04, 0.09)), frameMat);
  const mullionH = new THREE.Mesh(res.geo(new THREE.BoxGeometry(w + 0.04, 0.045, 0.09)), frameMat);
  const sill = new THREE.Mesh(res.geo(new THREE.BoxGeometry(w + 0.14, 0.075, 0.15)), frameMat);
  sill.position.y = -h * 0.5 - 0.02;
  const lintel = new THREE.Mesh(res.geo(new THREE.BoxGeometry(w + 0.14, 0.07, 0.13)), frameMat);
  lintel.position.y = h * 0.5 + 0.02;
  wg.add(pane, mullionV, mullionH, sill, lintel);
  if (shutterMat) {
    for (const s of [-1, 1]) {
      const sh = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.18, h, 0.05)), shutterMat);
      sh.position.set(s * (w * 0.5 + 0.11), 0, 0.03);
      wg.add(sh);
    }
  }
  parent.add(wg);
}

/** Dockside crates, wooden barrels & rope coil clutter for lived-in harbor realism. */
function addDockClutter(
  parent: THREE.Group,
  res: ReturnType<typeof createResourceTracker>,
  x: number,
  z: number,
  woodMat: THREE.Material,
  ironMat: THREE.Material,
  ropeMat: THREE.Material,
): void {
  const cg = new THREE.Group();
  cg.position.set(x, 0, z);
  const barrel1 = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.24, 0.22, 0.58, 12)), woodMat);
  barrel1.position.set(0, 0.29, 0);
  barrel1.castShadow = true;
  const hoop1 = new THREE.Mesh(res.geo(new THREE.TorusGeometry(0.238, 0.018, 6, 12)), ironMat);
  hoop1.rotation.x = Math.PI / 2;
  hoop1.position.set(0, 0.42, 0);
  const barrel2 = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.22, 0.20, 0.52, 12)), woodMat);
  barrel2.position.set(0.46, 0.26, 0.18);
  barrel2.castShadow = true;
  const crate = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.62, 0.48, 0.54)), woodMat);
  crate.position.set(-0.56, 0.24, 0.14);
  crate.rotation.y = 0.24;
  crate.castShadow = true;
  const rope = new THREE.Mesh(res.geo(new THREE.TorusGeometry(0.20, 0.06, 8, 14)), ropeMat);
  rope.rotation.x = Math.PI / 2;
  rope.position.set(0.22, 0.06, -0.36);
  cg.add(barrel1, hoop1, barrel2, crate, rope);
  parent.add(cg);
}

function normalizeAngleDelta(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function createResourceTracker() {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  return {
    geo<T extends THREE.BufferGeometry>(g: T): T {
      geometries.push(g);
      return g;
    },
    mat<T extends THREE.Material>(m: T): T {
      materials.push(m);
      return m;
    },
    tex<T extends THREE.Texture>(t: T): T {
      textures.push(t);
      return t;
    },
    dispose(): void {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      geometries.length = 0;
      materials.length = 0;
      textures.length = 0;
    },
  };
}

/** Creates a warm procedural stone-and-earth plaza texture for village courtyards. */
function createCourtyardTexture(cultureColorHex: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Base packed sunlit ochre earth
    ctx.fillStyle = '#c8af84';
    ctx.fillRect(0, 0, size, size);

    // Subtle radial sunlit warmth toward central dais
    const grad = ctx.createRadialGradient(size / 2, size / 2, 24, size / 2, size / 2, size * 0.52);
    grad.addColorStop(0, '#ddc699');
    grad.addColorStop(0.55, '#c7ae80');
    grad.addColorStop(1, '#aa9064');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Subtle stone cobble stipple & pebbles
    for (let i = 0; i < 620; i++) {
      const px = ((i * 97 + 13) % size);
      const py = ((i * 151 + 29) % size);
      const w = 6 + (i % 10);
      const h = 4 + ((i * 3) % 7);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 244, 220, 0.14)' : 'rgba(92, 68, 40, 0.10)';
      ctx.fillRect(px, py, w, h);
    }

    // Concentric ritual flagstone rings around the central dais
    ctx.strokeStyle = 'rgba(110, 82, 48, 0.24)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 118, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(240, 220, 178, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 168, 0, Math.PI * 2);
    ctx.stroke();

    // Worn footpath from south entrance toward the center
    ctx.fillStyle = 'rgba(229, 206, 164, 0.32)';
    ctx.fillRect(size / 2 - 36, size / 2 + 40, 72, size / 2 - 40);

    // Faint culture-colored mosaic inset ring
    const accent = `#${(cultureColorHex & 0xffffff).toString(16).padStart(6, '0')}`;
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 92, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates a Mediterranean cobblestone quay texture for the Spain waterfront. */
function createQuayTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#bfb299';
    ctx.fillRect(0, 0, size, size);

    // Warm granite/travertine sett rows
    const rowH = 24;
    for (let row = 0; row < size / rowH; row++) {
      const y = row * rowH;
      const offset = (row % 2) * 20;
      for (let x = -24; x < size + 24; x += 40) {
        const shade = ((row * 31 + x * 7) & 15) - 8;
        ctx.fillStyle = `rgb(${194 + shade}, ${180 + shade}, ${154 + shade})`;
        ctx.fillRect(x + offset + 2, y + 2, 36, rowH - 4);
      }
    }

    // Subtle harbor edge sunlit border wash near bottom (south) edge
    const grad = ctx.createLinearGradient(0, size * 0.78, 0, size);
    grad.addColorStop(0, 'rgba(130, 114, 92, 0)');
    grad.addColorStop(1, 'rgba(84, 72, 54, 0.32)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, size * 0.78, size, size * 0.22);

    // Soft cobblestone plaza medallion in the middle
    ctx.strokeStyle = 'rgba(140, 118, 86, 0.38)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(size / 2, size * 0.56, 78, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates an animated Mediterranean harbor water texture. */
function createHarborWaterTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#2d6e82';
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(162, 218, 224, 0.22)';
    ctx.lineWidth = 2.5;
    for (let y = 10; y < size; y += 18) {
      ctx.beginPath();
      for (let x = 0; x <= size; x += 8) {
        const wave = Math.sin((x / size) * Math.PI * 4 + y * 0.3) * 3.5;
        if (x === 0) ctx.moveTo(x, y + wave);
        else ctx.lineTo(x, y + wave);
      }
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(255, 248, 225, 0.08)';
    for (let i = 0; i < 180; i++) {
      const px = (i * 67) % size;
      const py = (i * 109) % size;
      ctx.fillRect(px, py, 8, 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates a charming hanging parchment-and-brass building sign sprite texture. */
function createSignLabelTexture(label: string, accentHex: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const accent = `#${(accentHex & 0xffffff).toString(16).padStart(6, '0')}`;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Aged parchment signboard with rounded border
    const x = 10;
    const y = 8;
    const w = canvas.width - 20;
    const h = canvas.height - 16;
    const r = 10;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();

    ctx.fillStyle = 'rgba(244, 232, 204, 0.96)';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#6f4f28';
    ctx.stroke();

    // Inner accent trim bar
    ctx.lineWidth = 2;
    ctx.strokeStyle = accent;
    ctx.strokeRect(x + 6, y + 6, w - 12, h - 12);

    ctx.fillStyle = '#332210';
    ctx.font = 'bold 26px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const text = label.length > 20 ? `${label.slice(0, 19)}…` : label;
    ctx.fillText(text.toUpperCase(), canvas.width / 2, canvas.height / 2 + 1, w - 22);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates a sunlit sandy-limestone quay texture for the 1890s colonial port waterfront. */
function createZanzibarQuayTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Sun-bleached coral-limestone and warm coastal sand base
    ctx.fillStyle = '#d9c8a5';
    ctx.fillRect(0, 0, size, size);

    // Subtle limestone block paving with warm ochre/cream variation
    const rowH = 32;
    for (let row = 0; row < size / rowH; row++) {
      const y = row * rowH;
      const offset = (row % 2) * 28;
      for (let x = -32; x < size + 32; x += 56) {
        const shade = ((row * 37 + x * 11) & 15) - 7;
        ctx.fillStyle = `rgb(${220 + shade}, ${202 + shade}, ${166 + shade})`;
        ctx.fillRect(x + offset + 2, y + 2, 52, rowH - 4);
      }
    }

    // Windblown warm sand drifts across the limestone plaza
    for (let i = 0; i < 480; i++) {
      const px = (i * 89 + 17) % size;
      const py = (i * 131 + 43) % size;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(246, 232, 198, 0.22)' : 'rgba(168, 138, 96, 0.12)';
      ctx.fillRect(px, py, 6 + (i % 8), 3 + (i % 4));
    }

    // Subtle compass-like colonial harbor promenade medallion
    ctx.strokeStyle = 'rgba(146, 114, 72, 0.34)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(size / 2, size * 0.56, 86, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(68, 138, 128, 0.28)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(size / 2, size * 0.56, 70, 0, Math.PI * 2);
    ctx.stroke();

    // Soft coastal salt-darkened border along south harbor edge
    const grad = ctx.createLinearGradient(0, size * 0.8, 0, size);
    grad.addColorStop(0, 'rgba(128, 108, 82, 0)');
    grad.addColorStop(1, 'rgba(92, 76, 54, 0.28)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, size * 0.8, size, size * 0.2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates a luminous tropical turquoise harbor water texture for Zanzibar. */
function createTropicalWaterTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, '#36a8a8');
    grad.addColorStop(0.5, '#258c96');
    grad.addColorStop(1, '#1d6f82');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Bright turquoise caustic ripples
    ctx.strokeStyle = 'rgba(184, 244, 240, 0.28)';
    ctx.lineWidth = 2.5;
    for (let y = 10; y < size; y += 16) {
      ctx.beginPath();
      for (let x = 0; x <= size; x += 8) {
        const wave = Math.sin((x / size) * Math.PI * 4 + y * 0.35) * 4.0;
        if (x === 0) ctx.moveTo(x, y + wave);
        else ctx.lineTo(x, y + wave);
      }
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(255, 252, 232, 0.14)';
    for (let i = 0; i < 220; i++) {
      const px = (i * 61) % size;
      const py = (i * 103) % size;
      ctx.fillRect(px, py, 9, 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates a crisp miniature station clockface texture for the Ticket Office gable. */
function createClockfaceTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    // Brass bezel
    ctx.fillStyle = '#c4963c';
    ctx.beginPath();
    ctx.arc(c, c, 58, 0, Math.PI * 2);
    ctx.fill();
    // Ivory clock face
    ctx.fillStyle = '#f8f2e2';
    ctx.beginPath();
    ctx.arc(c, c, 48, 0, Math.PI * 2);
    ctx.fill();
    // Hour ticks
    ctx.strokeStyle = '#2d2318';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ctx.lineWidth = i % 3 === 0 ? 5 : 2.5;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(a) * 35, c + Math.sin(a) * 35);
      ctx.lineTo(c + Math.cos(a) * 44, c + Math.sin(a) * 44);
      ctx.stroke();
    }
    // Hands showing 10:10
    ctx.lineCap = 'round';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.lineTo(c - 18, c - 14);
    ctx.stroke();
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.lineTo(c + 24, c - 20);
    ctx.stroke();
    // Center pin
    ctx.fillStyle = '#b8362a';
    ctx.beginPath();
    ctx.arc(c, c, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Builds a stylized leaning coastal palm tree with curved trunk, arched fronds & coconuts. */
function buildPalmTree(
  tracker: ReturnType<typeof createResourceTracker>,
  scale = 1,
  leanAngle = 0,
): { group: THREE.Group; crown: THREE.Group } {
  const group = new THREE.Group();
  group.scale.setScalar(scale);
  group.rotation.y = leanAngle;

  const trunkMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x8a6844, roughness: 0.9, flatShading: true }),
  );
  const frondMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0x3b8a4e,
      roughness: 0.78,
      side: THREE.DoubleSide,
      flatShading: true,
    }),
  );
  const frondDarkMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0x2c6e3d,
      roughness: 0.82,
      side: THREE.DoubleSide,
      flatShading: true,
    }),
  );
  const nutMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x5c3e24, roughness: 0.88, flatShading: true }),
  );

  // Curved segmented trunk
  const segCount = 5;
  let px = 0;
  let py = 0;
  for (let i = 0; i < segCount; i++) {
    const t = i / segCount;
    const rBot = 0.22 - t * 0.08;
    const rTop = 0.20 - t * 0.08;
    const h = 0.72;
    const seg = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(rTop, rBot, h, 7)), trunkMat);
    const lean = 0.09 + t * 0.09;
    seg.position.set(px + Math.sin(lean) * (h * 0.5), py + Math.cos(lean) * (h * 0.5), 0);
    seg.rotation.z = -lean;
    seg.castShadow = true;
    group.add(seg);
    px += Math.sin(lean) * (h * 0.92);
    py += Math.cos(lean) * (h * 0.92);
  }

  const crown = new THREE.Group();
  crown.position.set(px, py, 0);
  group.add(crown);

  // 3 coconuts clustered at crown base
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const nut = new THREE.Mesh(tracker.geo(new THREE.SphereGeometry(0.11, 6, 5)), nutMat);
    nut.position.set(Math.cos(a) * 0.14, -0.05, Math.sin(a) * 0.14);
    crown.add(nut);
  }

  // 7 arched palm fronds radiating outward
  const frondCount = 7;
  for (let i = 0; i < frondCount; i++) {
    const a = (i / frondCount) * Math.PI * 2 + (i % 2) * 0.12;
    const holder = new THREE.Group();
    holder.rotation.y = a;
    const mat = i % 2 === 0 ? frondMat : frondDarkMat;

    const innerGeo = tracker.geo(new THREE.BoxGeometry(0.95, 0.04, 0.34));
    innerGeo.translate(0.46, 0, 0);
    const inner = new THREE.Mesh(innerGeo, mat);
    inner.rotation.z = 0.34;
    inner.castShadow = true;

    const outerGeo = tracker.geo(new THREE.ConeGeometry(0.18, 1.05, 4));
    outerGeo.rotateZ(-Math.PI / 2);
    outerGeo.scale(1, 0.16, 1);
    outerGeo.translate(0.52, 0, 0);
    const outer = new THREE.Mesh(outerGeo, mat);
    outer.position.set(0.84, 0.28, 0);
    outer.rotation.z = -0.32;
    outer.castShadow = true;

    holder.add(inner, outer);
    crown.add(holder);
  }

  return { group, crown };
}

/** Builds a stylized 1890s paddle/funnel steamboat for the Zanzibar Steamer Pier. */
function buildHarborSteamboat(tracker: ReturnType<typeof createResourceTracker>): {
  group: THREE.Group;
  pennant: THREE.Mesh;
  puffs: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; baseY: number }>;
} {
  const group = new THREE.Group();

  const hullMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x25282e, roughness: 0.58, metalness: 0.38, flatShading: true }),
  );
  const redTrimMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0xb8362a, roughness: 0.62, flatShading: true }),
  );
  const whiteDeckMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0xf4efe3, roughness: 0.72, flatShading: true }),
  );
  const awningMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xebe0c4,
      roughness: 0.88,
      side: THREE.DoubleSide,
      flatShading: true,
    }),
  );
  const woodMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x70492a, roughness: 0.82, flatShading: true }),
  );
  const brassMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: PALETTE.BRASS_BRIGHT, roughness: 0.28, metalness: 0.85 }),
  );
  const windowMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x233540, roughness: 0.35, metalness: 0.3 }),
  );
  const flagMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0xc2382c, roughness: 0.6, side: THREE.DoubleSide }),
  );

  // Black lofted iron hull with waterline red anti-fouling stripe
  const lowerHull = new THREE.Mesh(
    tracker.geo(createLoftedHullGeometry({ length: 4.9, beam: 1.56, depth: 0.30, sternWidth: 0.78, bowSharpness: 0.85, bevelThickness: 0.04, bevelSize: 0.04 })),
    redTrimMat,
  );
  lowerHull.position.set(0.15, -0.04, 0);
  const hull = new THREE.Mesh(
    tracker.geo(createLoftedHullGeometry({ length: 5.0, beam: 1.62, depth: 0.66, sternWidth: 0.80, bowSharpness: 0.88, bevelThickness: 0.08, bevelSize: 0.06 })),
    hullMat,
  );
  hull.position.set(0.15, 0.22, 0);
  hull.castShadow = true;
  hull.receiveShadow = true;
  group.add(lowerHull, hull);

  // Brass gunwale trim along curved hull top
  const trim = new THREE.Mesh(
    tracker.geo(createLoftedHullGeometry({ length: 5.08, beam: 1.68, depth: 0.08, sternWidth: 0.80, bowSharpness: 0.88, bevelThickness: 0.015, bevelSize: 0.02 })),
    brassMat,
  );
  trim.position.set(0.15, 0.84, 0);
  group.add(trim);

  // White upper passenger cabin deck
  const cabin = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(2.65, 0.72, 1.18)), whiteDeckMat);
  cabin.position.set(-0.2, 1.24, 0);
  cabin.castShadow = true;
  cabin.receiveShadow = true;
  group.add(cabin);

  // Porthole/window band along cabin sides
  const winBand = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(2.2, 0.22, 1.22)), windowMat);
  winBand.position.set(-0.2, 1.32, 0);
  group.add(winBand);

  // Wheelhouse bridge forward
  const bridge = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.82, 0.62, 0.94)), whiteDeckMat);
  bridge.position.set(0.65, 1.88, 0);
  bridge.castShadow = true;
  const bridgeRoof = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.96, 0.1, 1.08)), woodMat);
  bridgeRoof.position.set(0.65, 2.22, 0);
  const bridgeWin = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.86, 0.2, 0.8)), windowMat);
  bridgeWin.position.set(0.65, 1.98, 0);
  group.add(bridge, bridgeRoof, bridgeWin);

  // Canvas awning canopy stretched over the aft promenade deck
  const awning = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(2.8, 0.08, 1.36)), awningMat);
  awning.position.set(-0.35, 2.15, 0);
  awning.castShadow = true;
  group.add(awning);
  for (const ax of [-1.65, -0.35, 0.95]) {
    for (const az of [-0.6, 0.6]) {
      const stanchion = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.028, 0.028, 0.6, 5)), brassMat);
      stanchion.position.set(ax, 1.84, az);
      group.add(stanchion);
    }
  }

  // Side paddlewheel housings with bright spokes
  for (const side of [-1, 1]) {
    const housing = new THREE.Mesh(
      tracker.geo(new THREE.CylinderGeometry(0.56, 0.56, 0.28, 12, 1, false, 0, Math.PI)),
      whiteDeckMat,
    );
    housing.rotation.z = Math.PI / 2;
    housing.rotation.y = Math.PI / 2;
    housing.position.set(-0.15, 0.42, side * 0.86);
    housing.castShadow = true;
    const wheel = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.46, 0.46, 0.22, 10)), redTrimMat);
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(-0.15, 0.34, side * 0.88);
    group.add(housing, wheel);
  }

  // Tall black smokestack with signature red band & brass lip
  const funnel = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.24, 0.28, 2.2, 12)), hullMat);
  funnel.position.set(-0.45, 2.95, 0);
  funnel.castShadow = true;
  const redBand = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.256, 0.264, 0.48, 12)), redTrimMat);
  redBand.position.set(-0.45, 3.35, 0);
  const lip = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.275, 0.25, 0.12, 12)), brassMat);
  lip.position.set(-0.45, 4.02, 0);
  group.add(funnel, redBand, lip);

  // Rising/fading steam puff spheres above the smokestack
  const puffs: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; baseY: number }> = [];
  for (let i = 0; i < 4; i++) {
    const mat = tracker.mat(
      new THREE.MeshBasicMaterial({
        color: 0xfaf7f0,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
      }),
    );
    const mesh = new THREE.Mesh(tracker.geo(new THREE.IcosahedronGeometry(0.22, 1)), mat);
    mesh.position.set(-0.45, 4.35, 0);
    group.add(mesh);
    puffs.push({ mesh, mat, phase: i * 0.25, baseY: 4.18 });
  }

  // Slender bow flagstaff & fluttering pennant
  const mast = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.032, 0.042, 1.8, 6)), brassMat);
  mast.position.set(1.85, 1.75, 0);
  const penGeo = tracker.geo(new THREE.PlaneGeometry(0.82, 0.26, 3, 1));
  penGeo.translate(-0.41, 0, 0);
  const pennant = new THREE.Mesh(penGeo, flagMat);
  pennant.position.set(1.85, 2.52, 0);
  group.add(mast, pennant);

  return { group, pennant, puffs };
}

/** Builds a small stylized waypoint target marker on the interior floor. */
function buildWaypointMarker(tracker: ReturnType<typeof createResourceTracker>): {
  group: THREE.Group;
  ring: THREE.Mesh;
  pin: THREE.Mesh;
} {
  const group = new THREE.Group();
  group.visible = false;

  const ringGeo = tracker.geo(new THREE.RingGeometry(0.32, 0.44, 24));
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = tracker.mat(
    new THREE.MeshBasicMaterial({
      color: PALETTE.WAYPOINT_GOLD,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.03;

  const pinGeo = tracker.geo(new THREE.OctahedronGeometry(0.18, 0));
  pinGeo.scale(0.85, 1.4, 0.85);
  const pinMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.WAYPOINT_GOLD,
      emissive: 0xb67212,
      emissiveIntensity: 0.65,
      roughness: 0.25,
      metalness: 0.84,
    }),
  );
  const pin = new THREE.Mesh(pinGeo, pinMat);
  pin.position.y = 0.55;
  group.add(ring, pin);
  return { group, ring, pin };
}

/** Builds a sculpted 1920s oceanographic research steamer for London Quay. */
function buildHarborResearchSteamer(tracker: ReturnType<typeof createResourceTracker>): {
  group: THREE.Group;
  pennant: THREE.Mesh;
  puffs: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; baseY: number }>;
} {
  const group = new THREE.Group();
  const steelMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x22303c, roughness: 0.44, metalness: 0.62 }));
  const redTrimMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0xad3326, roughness: 0.58 }));
  const teakMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x8d6e4c, roughness: 0.78 }));
  const whiteMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0xf4f0e7, roughness: 0.56 }));
  const glassMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x203948, roughness: 0.12, metalness: 0.88 }));
  const ochreMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0xd9a13b, roughness: 0.38, metalness: 0.5 }));
  const brassMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0xffd778, emissive: 0xffb848, emissiveIntensity: 0.9, roughness: 0.22, metalness: 0.85 }));
  const flagMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x2d8a8a, roughness: 0.6, side: THREE.DoubleSide }));

  const lowerHull = new THREE.Mesh(
    tracker.geo(createLoftedHullGeometry({ length: 5.5, beam: 1.66, depth: 0.34, sternWidth: 0.78, bowSharpness: 0.9, bevelThickness: 0.05, bevelSize: 0.04 })),
    redTrimMat,
  );
  lowerHull.position.set(0.15, -0.05, 0);
  const hull = new THREE.Mesh(
    tracker.geo(createLoftedHullGeometry({ length: 5.6, beam: 1.72, depth: 0.76, sternWidth: 0.8, bowSharpness: 0.92, bevelThickness: 0.09, bevelSize: 0.06 })),
    steelMat,
  );
  hull.position.set(0.15, 0.26, 0);
  hull.castShadow = true;
  hull.receiveShadow = true;
  const deck = new THREE.Mesh(
    tracker.geo(createLoftedHullGeometry({ length: 5.2, beam: 1.48, depth: 0.10, sternWidth: 0.78, bowSharpness: 0.86, bevelThickness: 0.02, bevelSize: 0.02 })),
    teakMat,
  );
  deck.position.set(0.15, 0.96, 0);
  group.add(lowerHull, hull, deck);

  // Glowing brass portholes along both sides
  const portGeo = tracker.geo(new THREE.CylinderGeometry(0.085, 0.085, 0.06, 10));
  portGeo.rotateX(Math.PI / 2);
  for (const px of [-1.5, -0.8, -0.1, 0.6, 1.3]) {
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(portGeo, brassMat);
      p.position.set(px, 0.66, side * 0.86);
      group.add(p);
    }
  }

  // Stepped white deckhouse + glazed bridge
  const lower = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(2.55, 0.62, 1.22)), whiteMat);
  lower.position.set(-0.15, 1.34, 0);
  lower.castShadow = true;
  const upper = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(1.55, 0.52, 1.06)), whiteMat);
  upper.position.set(0.25, 1.88, 0);
  upper.castShadow = true;
  const bridge = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.86, 0.54, 1.28)), whiteMat);
  bridge.position.set(0.68, 2.34, 0);
  bridge.castShadow = true;
  const bridgeWin = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.90, 0.24, 1.32)), glassMat);
  bridgeWin.position.set(0.70, 2.38, 0);
  group.add(lower, upper, bridge, bridgeWin);

  // Twin lifeboats on davits
  const boatGeo = tracker.geo(
    createLoftedHullGeometry({ length: 1.05, beam: 0.36, depth: 0.20, sternWidth: 0.6, bowSharpness: 0.9, bevelThickness: 0.03, bevelSize: 0.03 }),
  );
  for (const side of [-1, 1]) {
    const boat = new THREE.Mesh(boatGeo, whiteMat);
    boat.position.set(-0.62, 1.66, side * 0.72);
    boat.castShadow = true;
    group.add(boat);
  }

  // Ochre tapered smokestack + black cap + puffs
  const funnel = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.24, 0.31, 1.48, 16)), ochreMat);
  funnel.position.set(-0.48, 2.68, 0);
  funnel.castShadow = true;
  const cap = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.255, 0.255, 0.26, 16)), steelMat);
  cap.position.set(-0.48, 3.38, 0);
  group.add(funnel, cap);

  const puffs: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; baseY: number }> = [];
  for (let i = 0; i < 4; i++) {
    const mat = tracker.mat(new THREE.MeshBasicMaterial({ color: 0xf4f0e8, transparent: true, opacity: 0.45, depthWrite: false }));
    const mesh = new THREE.Mesh(tracker.geo(new THREE.IcosahedronGeometry(0.22, 1)), mat);
    mesh.position.set(-0.48, 3.65, 0);
    group.add(mesh);
    puffs.push({ mesh, mat, phase: i * 0.25, baseY: 3.55 });
  }

  // Aft A-frame diving gantry + bow mast & pennant
  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.14, 1.38, 0.14)), ochreMat);
    leg.position.set(-2.1, 1.62, side * 0.42);
    leg.rotation.z = 0.22;
    group.add(leg);
  }
  const bar = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.18, 0.18, 1.04)), ochreMat);
  bar.position.set(-2.26, 2.24, 0);
  const mast = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.04, 0.06, 2.1, 8)), steelMat);
  mast.position.set(1.95, 2.02, 0);
  const penGeo = tracker.geo(new THREE.PlaneGeometry(0.86, 0.28, 3, 1));
  penGeo.translate(-0.43, 0, 0);
  const pennant = new THREE.Mesh(penGeo, flagMat);
  pennant.position.set(1.95, 2.94, 0);
  group.add(bar, mast, pennant);

  return { group, pennant, puffs };
}

/** Builds a moored sculpted Spanish caravel with lofted hull & billowing sails for Seville harbor. */
function buildHarborCaravel(tracker: ReturnType<typeof createResourceTracker>): {
  group: THREE.Group;
  pennant: THREE.Mesh;
} {
  const group = new THREE.Group();

  const hullMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x623a1f, roughness: 0.68, metalness: 0.08 }));
  const deckMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0xa67c4e, roughness: 0.80 }));
  const trimMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x452815, roughness: 0.62, metalness: 0.14 }));
  const sailMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0xf6eedb, roughness: 0.88, side: THREE.DoubleSide }));
  const flagMat = tracker.mat(new THREE.MeshStandardMaterial({ color: PALETTE.CARAVEL_FLAG, roughness: 0.65, side: THREE.DoubleSide }));
  const lanternMat = tracker.mat(new THREE.MeshStandardMaterial({ color: PALETTE.LANTERN_GLOW, emissive: 0xffb338, emissiveIntensity: 1.8 }));

  const hull = new THREE.Mesh(
    tracker.geo(createLoftedHullGeometry({ length: 4.15, beam: 1.54, depth: 0.78, sternWidth: 0.78, bowSharpness: 0.8, bevelThickness: 0.08, bevelSize: 0.06 })),
    hullMat,
  );
  hull.position.set(0.1, 0.04, 0);
  hull.castShadow = true;
  hull.receiveShadow = true;
  const deck = new THREE.Mesh(
    tracker.geo(createLoftedHullGeometry({ length: 3.7, beam: 1.28, depth: 0.12, sternWidth: 0.78, bowSharpness: 0.76, bevelThickness: 0.02, bevelSize: 0.02 })),
    deckMat,
  );
  deck.position.set(0.08, 0.76, 0);
  const stern = new THREE.Mesh(
    tracker.geo(createLoftedHullGeometry({ length: 1.55, beam: 1.32, depth: 0.62, sternWidth: 0.88, bowSharpness: 0.15, bevelThickness: 0.05, bevelSize: 0.04 })),
    trimMat,
  );
  stern.position.set(-1.18, 0.82, 0);
  stern.castShadow = true;
  group.add(hull, deck, stern);

  const spritGeo = tracker.geo(new THREE.CylinderGeometry(0.055, 0.08, 1.55, 8));
  spritGeo.rotateZ(-Math.PI * 0.39);
  const sprit = new THREE.Mesh(spritGeo, trimMat);
  sprit.position.set(2.45, 1.02, 0);
  const mainMast = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.08, 0.11, 3.75, 10)), trimMat);
  mainMast.position.set(0.18, 2.38, 0);
  mainMast.castShadow = true;
  const mizzenMast = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.06, 0.085, 2.5, 8)), trimMat);
  mizzenMast.position.set(-1.05, 2.08, 0);
  group.add(sprit, mainMast, mizzenMast);

  const mainSail = new THREE.Mesh(tracker.geo(createBillowingSailGeometry(2.15, 1.75, 0.56)), sailMat);
  mainSail.position.set(0.30, 2.48, 0);
  mainSail.castShadow = true;
  const topSail = new THREE.Mesh(tracker.geo(createBillowingSailGeometry(1.30, 0.82, 0.32)), sailMat);
  topSail.position.set(0.30, 3.62, 0);
  topSail.castShadow = true;
  group.add(mainSail, topSail);

  const crossV = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.06, 0.85, 0.16)), flagMat);
  crossV.position.set(0.86, 2.48, 0);
  const crossH = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.06, 0.16, 0.76)), flagMat);
  crossH.position.set(0.86, 2.58, 0);
  group.add(crossV, crossH);

  const lateenGeo = tracker.geo(new THREE.ConeGeometry(0.76, 1.38, 3));
  lateenGeo.scale(0.16, 1, 1);
  const lateen = new THREE.Mesh(lateenGeo, sailMat);
  lateen.position.set(-0.92, 2.3, 0);
  lateen.rotation.z = 0.24;
  lateen.castShadow = true;
  const penGeo = tracker.geo(new THREE.PlaneGeometry(0.95, 0.30, 3, 1));
  penGeo.translate(-0.475, 0, 0);
  const pennant = new THREE.Mesh(penGeo, flagMat);
  pennant.position.set(0.18, 4.18, 0);
  const lantern = new THREE.Mesh(tracker.geo(new THREE.SphereGeometry(0.17, 10, 8)), lanternMat);
  lantern.position.set(-1.92, 1.62, 0);
  group.add(lateen, pennant, lantern);

  return { group, pennant };
}

interface PooledAgentVisual extends ArticulatedVillager {
  id: string;
  kind: VillageAgentKind;
  lastYaw: number;
  lastX: number;
  lastZ: number;
}

interface PooledFlashVisual {
  group: THREE.Group;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  pillar: THREE.Mesh;
  pillarMat: THREE.MeshBasicMaterial;
}

interface BuildingVisual {
  id: WaterfrontBuildingId;
  x: number;
  z: number;
  radius: number;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  lanternMat: THREE.MeshStandardMaterial | null;
}

/**
 * Renders the Village Courtyard and Spain Waterfront interiors in Style A
 * (Stylized 3D Diorama / Tabletop Cartography) through DioramaRenderer's
 * single shared THREE.WebGLRenderer — zero second WebGL context.
 */
export class InteriorDioramaRenderer {
  private readonly villageScene = new THREE.Scene();
  private readonly waterfrontScene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;

  private readonly villageEnvGroup = new THREE.Group();
  private readonly villageAgentsGroup = new THREE.Group();
  private readonly villageFlashesGroup = new THREE.Group();
  private readonly waterfrontEnvGroup = new THREE.Group();

  private readonly villageEnvRes = createResourceTracker();
  private readonly villageDynamicRes = createResourceTracker();
  private readonly waterfrontEnvRes = createResourceTracker();
  private readonly waterfrontDynamicRes = createResourceTracker();

  // Village dynamic handles
  private villageCacheKey = '';
  private villageHalfW = 12;
  private villageHalfD = 9;
  private villageCultureColor = 0xb88f5a;
  private villageSunLight: THREE.DirectionalLight;
  private villageDaisRing: THREE.Mesh | null = null;
  private villageDaisRingMat: THREE.MeshBasicMaterial | null = null;
  private villageBraziers: THREE.MeshStandardMaterial[] = [];
  private villagePlayer: ArticulatedCharacter;
  private villagePlayerMap = new Map<CharacterEra, ArticulatedCharacter>();
  private villagePlayerLastX = 0;
  private villagePlayerLastZ = 0;
  private villageWaypoint: ReturnType<typeof buildWaypointMarker>;
  private villagePlayerYaw = 0;
  private villagePlayerInitialized = false;
  private agentVisuals = new Map<string, PooledAgentVisual>();
  private agentSkinMat: THREE.MeshStandardMaterial;
  private flashPool: PooledFlashVisual[] = [];
  private sharedFlashRingGeo: THREE.BufferGeometry;
  private sharedFlashPillarGeo: THREE.BufferGeometry;

  // Waterfront dynamic handles
  private waterfrontCacheKey = '';
  private waterfrontHalfW = 13;
  private waterfrontHalfD = 8;
  private waterfrontWaterTex: THREE.CanvasTexture | null = null;
  private waterfrontCaravel: { group: THREE.Group; pennant: THREE.Mesh } | null = null;
  private waterfrontSteamboat: {
    group: THREE.Group;
    pennant: THREE.Mesh;
    puffs: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; baseY: number }>;
  } | null = null;
  private waterfrontPalmCrowns: Array<{ crown: THREE.Group; phase: number }> = [];
  private waterfrontBuildings: BuildingVisual[] = [];
  private waterfrontPlayer: ArticulatedCharacter;
  private waterfrontPlayerMap = new Map<CharacterEra, ArticulatedCharacter>();
  private waterfrontPlayerLastX = 0;
  private waterfrontPlayerLastZ = 0;
  private waterfrontWaypoint: ReturnType<typeof buildWaypointMarker>;
  private waterfrontPlayerYaw = 0;
  private waterfrontPlayerInitialized = false;

  // Picking helpers
  private readonly raycaster = new THREE.Raycaster();
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly pickHit = new THREE.Vector3();
  private readonly pointerNdc = new THREE.Vector2();

  constructor(aspect = 16 / 9) {
    this.camera = new THREE.PerspectiveCamera(38, aspect, 0.5, 200);

    // --- Village Scene Lighting & Rig (rich dark studio surround) ---
    this.villageScene.background = new THREE.Color(0x241f19);
    this.villageScene.fog = new THREE.Fog(0x241f19, 60, 145);
    const vHemi = new THREE.HemisphereLight(0xfff4df, 0x6b563c, 0.44);
    this.villageScene.add(vHemi);

    this.villageSunLight = new THREE.DirectionalLight(0xfff0d0, 1.42);
    this.villageSunLight.position.set(18, 28, 16);
    this.villageSunLight.castShadow = true;
    this.villageSunLight.shadow.mapSize.set(2048, 2048);
    this.villageSunLight.shadow.camera.near = 2;
    this.villageSunLight.shadow.camera.far = 90;
    const vd = 22;
    this.villageSunLight.shadow.camera.left = -vd;
    this.villageSunLight.shadow.camera.right = vd;
    this.villageSunLight.shadow.camera.top = vd;
    this.villageSunLight.shadow.camera.bottom = -vd;
    this.villageSunLight.shadow.bias = -0.0006;
    this.villageSunLight.shadow.normalBias = 0.03;
    this.villageScene.add(this.villageSunLight);

    const vRim = new THREE.DirectionalLight(0xb7d4e2, 0.22);
    vRim.position.set(-16, 14, -18);
    this.villageScene.add(vRim);

    this.villageEnvGroup.name = 'VillageEnvironment';
    this.villageAgentsGroup.name = 'VillageAgents';
    this.villageFlashesGroup.name = 'VillageFlashes';
    this.villageScene.add(this.villageEnvGroup, this.villageAgentsGroup, this.villageFlashesGroup);

    for (const era of ['columbus', 'livingstone', 'before-the-ice'] as CharacterEra[]) {
      const vp = buildArticulatedExplorer(era, { scale: 1.38 });
      vp.root.visible = era === 'columbus';
      this.villageScene.add(vp.root);
      this.villagePlayerMap.set(era, vp);
    }
    this.villagePlayer = this.villagePlayerMap.get('columbus')!;
    this.villageWaypoint = buildWaypointMarker(this.villageDynamicRes);
    this.villageScene.add(this.villageWaypoint.group);

    this.agentSkinMat = this.villageDynamicRes.mat(
      new THREE.MeshStandardMaterial({
        color: 0xc28a5e,
        roughness: 0.80,
      }),
    );

    this.sharedFlashRingGeo = this.villageDynamicRes.geo(new THREE.RingGeometry(0.45, 0.65, 28));
    this.sharedFlashRingGeo.rotateX(-Math.PI / 2);
    this.sharedFlashPillarGeo = this.villageDynamicRes.geo(
      new THREE.CylinderGeometry(0.48, 0.6, 1.6, 18, 1, true),
    );
    this.sharedFlashPillarGeo.translate(0, 0.8, 0);

    // --- Waterfront Scene Lighting & Rig (rich dark studio surround) ---
    this.waterfrontScene.background = new THREE.Color(0x26201a);
    this.waterfrontScene.fog = new THREE.Fog(0x26201a, 65, 155);
    const wHemi = new THREE.HemisphereLight(0xfff5e2, 0x626b70, 0.44);
    this.waterfrontScene.add(wHemi);

    const wSun = new THREE.DirectionalLight(0xfff2d8, 1.42);
    wSun.position.set(20, 30, 18);
    wSun.castShadow = true;
    wSun.shadow.mapSize.set(2048, 2048);
    wSun.shadow.camera.near = 2;
    wSun.shadow.camera.far = 95;
    const wd = 26;
    wSun.shadow.camera.left = -wd;
    wSun.shadow.camera.right = wd;
    wSun.shadow.camera.top = wd;
    wSun.shadow.camera.bottom = -wd;
    wSun.shadow.bias = -0.0006;
    wSun.shadow.normalBias = 0.03;
    this.waterfrontScene.add(wSun);

    const wRim = new THREE.DirectionalLight(0x9ecbe0, 0.22);
    wRim.position.set(-18, 16, -16);
    this.waterfrontScene.add(wRim);

    this.waterfrontEnvGroup.name = 'WaterfrontEnvironment';
    this.waterfrontScene.add(this.waterfrontEnvGroup);

    for (const era of ['columbus', 'livingstone', 'before-the-ice'] as CharacterEra[]) {
      const wp = buildArticulatedExplorer(era, { scale: 1.42 });
      wp.root.visible = era === 'columbus';
      this.waterfrontScene.add(wp.root);
      this.waterfrontPlayerMap.set(era, wp);
    }
    this.waterfrontPlayer = this.waterfrontPlayerMap.get('columbus')!;
    this.waterfrontWaypoint = buildWaypointMarker(this.waterfrontDynamicRes);
    this.waterfrontScene.add(this.waterfrontWaypoint.group);
  }

  public setEnvironment(envTex: THREE.Texture | null): void {
    this.villageScene.environment = envTex;
    this.waterfrontScene.environment = envTex;
    this.villageScene.environmentIntensity = 0.22;
    this.waterfrontScene.environmentIntensity = 0.22;
  }

  public setEra(episodeId: string): void {
    const era = normalizeCharacterEra(episodeId);
    for (const [e, ch] of this.villagePlayerMap.entries()) ch.root.visible = e === era;
    for (const [e, ch] of this.waterfrontPlayerMap.entries()) ch.root.visible = e === era;
    this.villagePlayer = this.villagePlayerMap.get(era)!;
    this.waterfrontPlayer = this.waterfrontPlayerMap.get(era)!;
    const bgHex = era === 'before-the-ice' ? 0x182129 : era === 'livingstone' ? 0x29231b : 0x26201a;
    this.waterfrontScene.background = new THREE.Color(bgHex);
    (this.waterfrontScene.fog as THREE.Fog).color.setHex(bgHex);
  }

  private applyCameraForMode(mode: 'village' | 'europe'): void {
    if (mode === 'village') {
      const span = Math.max(this.villageHalfW * 1.15, this.villageHalfD * 1.55, 10);
      this.camera.position.set(0, span * 1.28, span * 1.65);
      this.camera.lookAt(0, 0.4, -0.4);
    } else {
      const span = Math.max(this.waterfrontHalfW * 1.1, this.waterfrontHalfD * 1.65, 11);
      this.camera.position.set(0, span * 1.32, span * 1.62);
      this.camera.lookAt(0, 0.5, 0.6);
    }
    this.camera.updateMatrixWorld();
  }

  // =========================================================================
  // VILLAGE COURTYARD
  // =========================================================================

  private clearVillageEnvironment(): void {
    while (this.villageEnvGroup.children.length > 0) {
      this.villageEnvGroup.remove(this.villageEnvGroup.children[0]);
    }
    this.villageEnvRes.dispose();
    this.villageDaisRing = null;
    this.villageDaisRingMat = null;
    this.villageBraziers = [];
  }

  private clearVillageAgents(): void {
    while (this.villageAgentsGroup.children.length > 0) {
      this.villageAgentsGroup.remove(this.villageAgentsGroup.children[0]);
    }
    for (const v of this.agentVisuals.values()) {
      v.bodyMat.dispose();
      v.accentMat.dispose();
      v.ringMat.dispose();
      v.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
        }
      });
    }
    this.agentVisuals.clear();
  }

  private rebuildVillageEnvironment(state: VillageInteriorState): void {
    this.clearVillageEnvironment();
    this.clearVillageAgents();
    this.villageHalfW = state.halfWidth;
    this.villageHalfD = state.halfDepth;
    this.villageCultureColor = state.cultureColorHex;
    const hw = state.halfWidth;
    const hd = state.halfDepth;
    const res = this.villageEnvRes;

    // 1. Walnut tabletop plinth & burnished brass trim frame
    const plinthPad = 2.6;
    const plinthH = 1.5;
    const plinth = new THREE.Mesh(
      res.geo(new THREE.BoxGeometry(hw * 2 + plinthPad * 2, plinthH, hd * 2 + plinthPad * 2)),
      res.mat(new THREE.MeshStandardMaterial({ color: PALETTE.WOOD_PLINTH, roughness: 0.72, metalness: 0.08 })),
    );
    plinth.position.y = -plinthH * 0.5 - 0.14;
    plinth.receiveShadow = true;
    this.villageEnvGroup.add(plinth);

    const floorSlab = new THREE.Mesh(
      res.geo(new THREE.BoxGeometry(hw * 2 + 1.4, 0.28, hd * 2 + 1.4)),
      res.mat(new THREE.MeshStandardMaterial({ color: PALETTE.CLIFF_STRATA, roughness: 0.9, flatShading: true })),
    );
    floorSlab.position.y = -0.15;
    floorSlab.receiveShadow = true;
    this.villageEnvGroup.add(floorSlab);

    // Brass trim rails
    const brassMat = res.mat(
      new THREE.MeshStandardMaterial({ color: PALETTE.BRASS, roughness: 0.34, metalness: 0.78 }),
    );
    const studMat = res.mat(
      new THREE.MeshStandardMaterial({ color: PALETTE.BRASS_BRIGHT, roughness: 0.24, metalness: 0.88 }),
    );
    const railT = 0.45;
    const railH = 0.22;
    const rails: Array<[number, number, number, number]> = [
      [0, -hd - 0.9, hw * 2 + 2.25, railT],
      [0, hd + 0.9, hw * 2 + 2.25, railT],
      [-hw - 0.9, 0, railT, hd * 2 + 1.4],
      [hw + 0.9, 0, railT, hd * 2 + 1.4],
    ];
    for (const [rx, rz, rw, rd] of rails) {
      const rail = new THREE.Mesh(res.geo(new THREE.BoxGeometry(rw, railH, rd)), brassMat);
      rail.position.set(rx, -0.02, rz);
      rail.receiveShadow = true;
      this.villageEnvGroup.add(rail);
    }

    const studGeo = res.geo(new THREE.CylinderGeometry(0.32, 0.38, 0.34, 8));
    const corners: Array<[number, number]> = [
      [-hw - 1.1, -hd - 1.1],
      [hw + 1.1, -hd - 1.1],
      [-hw - 1.1, hd + 1.1],
      [hw + 1.1, hd + 1.1],
    ];
    for (const [cx, cz] of corners) {
      const stud = new THREE.Mesh(studGeo, studMat);
      stud.position.set(cx, 0.04, cz);
      this.villageEnvGroup.add(stud);
    }

    // 2. Stylized courtyard stone/earth surface at y = 0
    const courtyardTex = res.tex(createCourtyardTexture(state.cultureColorHex));
    const floorGeo = res.geo(new THREE.PlaneGeometry(hw * 2 + 1.2, hd * 2 + 1.2));
    floorGeo.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(
      floorGeo,
      res.mat(new THREE.MeshStandardMaterial({ map: courtyardTex, roughness: 0.92, metalness: 0.02 })),
    );
    floor.position.y = 0;
    floor.receiveShadow = true;
    this.villageEnvGroup.add(floor);

    // 3. Exit / retreat threshold markers along all perimeter edges + prominent south gate
    const exitMarkerMat = res.mat(
      new THREE.MeshBasicMaterial({
        color: PALETTE.HOME_LAT_LINE,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    );
    const southEdgeGeo = res.geo(new THREE.PlaneGeometry(4.2, 0.28));
    southEdgeGeo.rotateX(-Math.PI / 2);
    const southEdge = new THREE.Mesh(southEdgeGeo, exitMarkerMat);
    southEdge.position.set(0, 0.015, hd - 0.14);
    this.villageEnvGroup.add(southEdge);

    // Dashed subtle perimeter boundary markers along west/east/north/south edges
    const dashGeo = res.geo(new THREE.PlaneGeometry(0.95, 0.14));
    dashGeo.rotateX(-Math.PI / 2);
    for (let x = -hw + 1.2; x <= hw - 1.2; x += 2.4) {
      if (Math.abs(x) < 2.2) continue; // leave south main gateway open
      const sDash = new THREE.Mesh(dashGeo, exitMarkerMat);
      sDash.position.set(x, 0.012, hd - 0.12);
      const nDash = new THREE.Mesh(dashGeo, exitMarkerMat);
      nDash.position.set(x, 0.012, -hd + 0.12);
      this.villageEnvGroup.add(sDash, nDash);
    }
    const vDashGeo = res.geo(new THREE.PlaneGeometry(0.14, 0.95));
    vDashGeo.rotateX(-Math.PI / 2);
    for (let z = -hd + 1.2; z <= hd - 1.2; z += 2.4) {
      const wDash = new THREE.Mesh(vDashGeo, exitMarkerMat);
      wDash.position.set(-hw + 0.12, 0.012, z);
      const eDash = new THREE.Mesh(vDashGeo, exitMarkerMat);
      eDash.position.set(hw - 0.12, 0.012, z);
      this.villageEnvGroup.add(wDash, eDash);
    }

    // Two low carved entry posts flanking the south exit path
    const postMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x6b472a, roughness: 0.86, flatShading: true }),
    );
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.18, 0.24, 1.55, 7)), postMat);
      post.position.set(side * 2.55, 0.775, hd - 0.35);
      post.castShadow = true;
      this.villageEnvGroup.add(post);

      const capMat = res.mat(
        new THREE.MeshStandardMaterial({
          color: 0xffb347,
          emissive: 0xd96e14,
          emissiveIntensity: 0.95,
          roughness: 0.3,
        }),
      );
      this.villageBraziers.push(capMat);
      const ember = new THREE.Mesh(res.geo(new THREE.SphereGeometry(0.19, 7, 6)), capMat);
      ember.position.set(side * 2.55, 1.66, hd - 0.35);
      this.villageEnvGroup.add(ember);
    }

    // 4. Central raised dais with glowing gold Chief ring
    const daisBaseMat = res.mat(
      new THREE.MeshStandardMaterial({
        color: state.propStyle === 'lost' ? PALETTE.LOST_CITY_GOLD : 0xd5c09b,
        roughness: state.propStyle === 'lost' ? 0.32 : 0.84,
        metalness: state.propStyle === 'lost' ? 0.72 : 0.06,
        flatShading: true,
      }),
    );
    const daisOuter = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(2.15, 2.38, 0.14, 16)), daisBaseMat);
    daisOuter.position.y = 0.07;
    daisOuter.receiveShadow = true;
    daisOuter.castShadow = true;
    const daisInner = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(1.45, 1.62, 0.12, 16)), daisBaseMat);
    daisInner.position.y = 0.18;
    daisInner.receiveShadow = true;
    this.villageEnvGroup.add(daisOuter, daisInner);

    const daisRingGeo = res.geo(new THREE.RingGeometry(2.24, 2.58, 36));
    daisRingGeo.rotateX(-Math.PI / 2);
    const daisRingMat = res.mat(
      new THREE.MeshBasicMaterial({
        color: PALETTE.LOST_CITY_GOLD,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    const daisRing = new THREE.Mesh(daisRingGeo, daisRingMat);
    daisRing.position.y = 0.025;
    this.villageEnvGroup.add(daisRing);
    this.villageDaisRing = daisRing;
    this.villageDaisRingMat = daisRingMat;

    // 5. Culture-matched perimeter architecture around north/east/west edges
    this.buildVillageArchitecture(state.propStyle, state.cultureColorHex, hw, hd);
  }

  private buildVillageArchitecture(
    style: PropStyle,
    cultureColorHex: number,
    hw: number,
    hd: number,
  ): void {
    const res = this.villageEnvRes;
    const accentMat = res.mat(
      new THREE.MeshStandardMaterial({ color: cultureColorHex, roughness: 0.78, flatShading: true }),
    );
    const wallMat = res.mat(
      new THREE.MeshStandardMaterial({
        color:
          style === 'pueblo'
            ? 0xd6b084
            : style === 'pyramid' || style === 'citadel'
              ? 0xb5aa96
              : style === 'lost'
                ? PALETTE.LOST_CITY_GOLD
                : 0xc29e70,
        roughness: style === 'lost' ? 0.3 : 0.88,
        metalness: style === 'lost' ? 0.84 : 0.04,
        flatShading: true,
      }),
    );
    const roofMat = res.mat(
      new THREE.MeshStandardMaterial({
        color: style === 'hut' || style === 'lodge' ? 0x9c7b42 : 0x7d6546,
        roughness: 0.9,
        flatShading: true,
      }),
    );
    const darkDoorMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x382819, roughness: 0.95 }),
    );
    const woodMat = res.mat(
      new THREE.MeshStandardMaterial({ color: PALETTE.TREE_TRUNK, roughness: 0.9, flatShading: true }),
    );
    const foliageMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x3d6e35, roughness: 0.86, flatShading: true }),
    );

    const addBrazier = (x: number, z: number) => {
      const stand = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.18, 0.28, 0.65, 6)), woodMat);
      stand.position.set(x, 0.325, z);
      stand.castShadow = true;
      const fireMat = res.mat(
        new THREE.MeshStandardMaterial({
          color: 0xffbc42,
          emissive: 0xe66e14,
          emissiveIntensity: 1.05,
        }),
      );
      this.villageBraziers.push(fireMat);
      const flame = new THREE.Mesh(res.geo(new THREE.ConeGeometry(0.22, 0.42, 6)), fireMat);
      flame.position.set(x, 0.84, z);
      this.villageEnvGroup.add(stand, flame);
    };

    const addTree = (x: number, z: number, scale = 1) => {
      const trunk = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.14, 0.2, 1.1, 6)), woodMat);
      trunk.position.set(x, 0.55 * scale, z);
      trunk.scale.setScalar(scale);
      trunk.castShadow = true;
      const crown = new THREE.Mesh(res.geo(new THREE.IcosahedronGeometry(0.85, 0)), foliageMat);
      crown.position.set(x, 1.48 * scale, z);
      crown.scale.set(scale * 1.1, scale * 0.92, scale * 1.1);
      crown.castShadow = true;
      this.villageEnvGroup.add(trunk, crown);
    };

    const addHut = (x: number, z: number, rotY: number, scale = 1) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      g.scale.setScalar(scale);
      const base = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(1.15, 1.24, 1.05, 8)), wallMat);
      base.position.y = 0.525;
      base.castShadow = true;
      base.receiveShadow = true;
      const roof = new THREE.Mesh(res.geo(new THREE.ConeGeometry(1.52, 1.42, 8)), roofMat);
      roof.position.y = 1.72;
      roof.castShadow = true;
      const door = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.45, 0.68, 0.2)), darkDoorMat);
      door.position.set(0, 0.34, 1.12);
      g.add(base, roof, door);
      this.villageEnvGroup.add(g);
    };

    const addLodge = (x: number, z: number, rotY: number, length = 3.8) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(length, 1.35, 1.85)), wallMat);
      body.position.y = 0.675;
      body.castShadow = true;
      body.receiveShadow = true;
      const roofGeo = res.geo(new THREE.CylinderGeometry(1.22, 1.22, length + 0.35, 4));
      roofGeo.rotateZ(Math.PI / 2);
      roofGeo.rotateX(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.y = 1.72;
      roof.scale.set(1, 0.62, 1.05);
      roof.castShadow = true;
      const door = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.65, 0.85, 0.16)), darkDoorMat);
      door.position.set(0, 0.425, 0.92);
      const band = new THREE.Mesh(res.geo(new THREE.BoxGeometry(length + 0.08, 0.22, 1.9)), accentMat);
      band.position.y = 1.18;
      g.add(body, roof, door, band);
      this.villageEnvGroup.add(g);
    };

    const addPuebloBlock = (x: number, z: number, rotY: number, tiers = 2) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      const low = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.8, 1.35, 2.2)), wallMat);
      low.position.y = 0.675;
      low.castShadow = true;
      low.receiveShadow = true;
      g.add(low);
      const door = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.52, 0.78, 0.14)), darkDoorMat);
      door.position.set(-0.6, 0.39, 1.1);
      g.add(door);
      if (tiers >= 2) {
        const mid = new THREE.Mesh(res.geo(new THREE.BoxGeometry(2.5, 1.15, 1.65)), wallMat);
        mid.position.set(0.2, 1.92, -0.15);
        mid.castShadow = true;
        g.add(mid);
        const stripe = new THREE.Mesh(res.geo(new THREE.BoxGeometry(2.56, 0.18, 1.7)), accentMat);
        stripe.position.set(0.2, 2.38, -0.15);
        g.add(stripe);
      }
      if (tiers >= 3) {
        const top = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.5, 0.95, 1.25)), wallMat);
        top.position.set(0.4, 2.95, -0.25);
        top.castShadow = true;
        g.add(top);
      }
      // Roof beam vigas
      const vigaGeo = res.geo(new THREE.CylinderGeometry(0.06, 0.06, 2.55, 5));
      vigaGeo.rotateX(Math.PI / 2);
      for (let i = -1.3; i <= 1.3; i += 0.65) {
        const viga = new THREE.Mesh(vigaGeo, woodMat);
        viga.position.set(i, 1.22, 0);
        g.add(viga);
      }
      this.villageEnvGroup.add(g);
    };

    const northZ = -hd + 0.9;
    const westX = -hw + 0.9;
    const eastX = hw - 0.9;

    if (style === 'hut') {
      addHut(-5.8, northZ, 0.25, 1.15);
      addHut(0, northZ - 0.2, 0, 1.35);
      addHut(5.8, northZ, -0.25, 1.15);
      addHut(westX, -1.8, Math.PI * 0.48, 1.0);
      addHut(eastX, -1.8, -Math.PI * 0.48, 1.0);
      addHut(westX, 3.2, Math.PI * 0.35, 0.9);
      addHut(eastX, 3.2, -Math.PI * 0.35, 0.9);
      addBrazier(-2.6, northZ + 1.8);
      addBrazier(2.6, northZ + 1.8);
      addTree(-8.6, northZ + 0.2, 1.05);
      addTree(8.6, northZ + 0.2, 1.05);
    } else if (style === 'lodge') {
      addLodge(0, northZ - 0.1, 0, 5.2);
      addLodge(westX + 0.1, -0.8, Math.PI / 2, 3.9);
      addLodge(eastX - 0.1, -0.8, -Math.PI / 2, 3.9);
      addHut(-6.8, northZ + 0.6, 0.3, 0.95);
      addHut(6.8, northZ + 0.6, -0.3, 0.95);
      addBrazier(-3.4, northZ + 1.9);
      addBrazier(3.4, northZ + 1.9);
      addTree(-8.8, 3.5, 1.1);
      addTree(8.8, 3.5, 1.1);
    } else if (style === 'pueblo') {
      addPuebloBlock(-4.4, northZ - 0.1, 0, 3);
      addPuebloBlock(4.4, northZ - 0.1, 0, 2);
      addPuebloBlock(westX + 0.1, 0.6, Math.PI / 2, 2);
      addPuebloBlock(eastX - 0.1, 0.6, -Math.PI / 2, 2);
      // Circular ceremonial kiva at north center
      const kiva = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(1.55, 1.65, 0.85, 12)), wallMat);
      kiva.position.set(0, 0.425, northZ + 0.5);
      kiva.castShadow = true;
      this.villageEnvGroup.add(kiva);
      addBrazier(-1.9, northZ + 1.9);
      addBrazier(1.9, northZ + 1.9);
    } else if (style === 'pyramid') {
      // Grand stepped Aztec ziggurat centerpiece at north edge
      const py = new THREE.Group();
      py.position.set(0, 0, northZ - 0.4);
      const t1 = new THREE.Mesh(res.geo(new THREE.BoxGeometry(6.8, 1.05, 4.4)), wallMat);
      t1.position.y = 0.525;
      t1.castShadow = true;
      const t2 = new THREE.Mesh(res.geo(new THREE.BoxGeometry(5.1, 0.98, 3.4)), wallMat);
      t2.position.y = 1.54;
      t2.castShadow = true;
      const t3 = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.4, 0.9, 2.4)), wallMat);
      t3.position.y = 2.48;
      t3.castShadow = true;
      const shrine = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.85, 1.25, 1.6)), wallMat);
      shrine.position.y = 3.55;
      shrine.castShadow = true;
      const band = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.98, 0.34, 1.72)), accentMat);
      band.position.y = 4.1;
      const stairs = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.45, 3.3, 1.2)), wallMat);
      stairs.position.set(0, 1.5, 2.1);
      stairs.rotation.x = -0.52;
      py.add(t1, t2, t3, shrine, band, stairs);
      this.villageEnvGroup.add(py);

      // Flanking stone shrines & braziers
      addPuebloBlock(westX + 0.1, 0.4, Math.PI / 2, 1);
      addPuebloBlock(eastX - 0.1, 0.4, -Math.PI / 2, 1);
      addBrazier(-2.2, northZ + 2.3);
      addBrazier(2.2, northZ + 2.3);
      addTree(-7.6, northZ + 0.8, 1.15);
      addTree(7.6, northZ + 0.8, 1.15);
    } else if (style === 'citadel') {
      // Terraced Inca ashlar stronghold
      const gate = new THREE.Group();
      gate.position.set(0, 0, northZ - 0.15);
      const wallL = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.2, 2.3, 1.5)), wallMat);
      wallL.position.set(-2.6, 1.15, 0);
      wallL.castShadow = true;
      const wallR = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.2, 2.3, 1.5)), wallMat);
      wallR.position.set(2.6, 1.15, 0);
      wallR.castShadow = true;
      const lintel = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.4, 0.72, 1.6)), wallMat);
      lintel.position.set(0, 2.25, 0);
      const keep = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(1.2, 1.45, 3.6, 8)), wallMat);
      keep.position.set(0, 1.8, -1.2);
      keep.castShadow = true;
      const cap = new THREE.Mesh(res.geo(new THREE.ConeGeometry(1.38, 1.1, 8)), accentMat);
      cap.position.set(0, 4.15, -1.2);
      gate.add(wallL, wallR, lintel, keep, cap);
      this.villageEnvGroup.add(gate);

      addLodge(westX + 0.1, 0.2, Math.PI / 2, 4.2);
      addLodge(eastX - 0.1, 0.2, -Math.PI / 2, 4.2);
      addBrazier(-1.9, northZ + 1.8);
      addBrazier(1.9, northZ + 1.8);
    } else {
      // Mythic Lost City gleaming golden sanctuary & obelisks
      const sanct = new THREE.Group();
      sanct.position.set(0, 0, northZ - 0.25);
      const base = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(3.1, 3.6, 0.85, 8)), wallMat);
      base.position.y = 0.425;
      base.castShadow = true;
      const mid = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(2.1, 2.5, 1.0, 8)), wallMat);
      mid.position.y = 1.35;
      mid.castShadow = true;
      const spire = new THREE.Mesh(res.geo(new THREE.OctahedronGeometry(1.55, 0)), wallMat);
      spire.position.y = 3.25;
      spire.scale.set(0.75, 1.65, 0.75);
      spire.castShadow = true;
      sanct.add(base, mid, spire);
      this.villageEnvGroup.add(sanct);

      const obGeo = res.geo(new THREE.ConeGeometry(0.45, 3.2, 4));
      const obCoords: Array<[number, number]> = [
        [-5.6, northZ + 0.6],
        [5.6, northZ + 0.6],
        [westX + 0.2, -0.5],
        [eastX - 0.2, -0.5],
        [westX + 0.2, 3.8],
        [eastX - 0.2, 3.8],
      ];
      for (const [ox, oz] of obCoords) {
        const ob = new THREE.Mesh(obGeo, wallMat);
        ob.position.set(ox, 1.6, oz);
        ob.castShadow = true;
        this.villageEnvGroup.add(ob);
      }
      addBrazier(-2.8, northZ + 2.1);
      addBrazier(2.8, northZ + 2.1);
    }
  }

  private createAgentVisual(agent: VillageAgent, cultureColorHex: number): PooledAgentVisual {
    const v = buildArticulatedVillager(agent.kind, cultureColorHex, this.agentSkinMat);
    this.villageAgentsGroup.add(v.group);
    return {
      ...v,
      id: agent.id,
      kind: agent.kind,
      lastYaw: -agent.headingRad,
      lastX: agent.x,
      lastZ: agent.z,
    };
  }

  private getOrCreateFlash(index: number): PooledFlashVisual {
    if (index < this.flashPool.length) {
      return this.flashPool[index];
    }
    const group = new THREE.Group();
    const ringMat = this.villageDynamicRes.mat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    const pillarMat = this.villageDynamicRes.mat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    const ring = new THREE.Mesh(this.sharedFlashRingGeo, ringMat);
    ring.position.y = 0.04;
    const pillar = new THREE.Mesh(this.sharedFlashPillarGeo, pillarMat);
    group.add(ring, pillar);
    this.villageFlashesGroup.add(group);

    const visual: PooledFlashVisual = { group, ring, ringMat, pillar, pillarMat };
    this.flashPool.push(visual);
    return visual;
  }

  syncVillage(state: VillageInteriorState, elapsed: number): void {
    const key = `${state.settlementId}:${state.propStyle}:${state.cultureColorHex}:${state.halfWidth}:${state.halfDepth}`;
    if (key !== this.villageCacheKey) {
      this.villageCacheKey = key;
      this.rebuildVillageEnvironment(state);
      this.villagePlayerInitialized = false;
    }

    // Subtle mood/alarm lighting cue
    if (state.inCombat || state.alarm >= 5) {
      this.villageSunLight.color.setHex(0xffd6b0);
      this.villageSunLight.intensity = 1.62;
    } else if (state.amazementActive) {
      this.villageSunLight.color.setHex(0xfff4cc);
      this.villageSunLight.intensity = 1.72;
    } else {
      this.villageSunLight.color.setHex(0xfff0d0);
      this.villageSunLight.intensity = 1.55;
    }

    // Flicker braziers gently
    for (let i = 0; i < this.villageBraziers.length; i++) {
      this.villageBraziers[i].emissiveIntensity = 0.88 + 0.28 * Math.sin(elapsed * 7.5 + i * 1.9);
    }

    // Central raised dais glowing gold Chief ring
    if (this.villageDaisRing && this.villageDaisRingMat) {
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * (state.nearChief ? 4.6 : 2.5));
      const scale = state.nearChief ? 1.04 + 0.09 * pulse : 0.98 + 0.05 * pulse;
      this.villageDaisRing.scale.set(scale, 1, scale);
      if (state.amazementActive) {
        this.villageDaisRingMat.color.setHex(0x66f0df);
        this.villageDaisRingMat.opacity = 0.72 + 0.26 * pulse;
      } else if (state.inCombat) {
        this.villageDaisRingMat.color.setHex(0xe85a3c);
        this.villageDaisRingMat.opacity = 0.65 + 0.3 * pulse;
      } else {
        this.villageDaisRingMat.color.setHex(PALETTE.LOST_CITY_GOLD);
        this.villageDaisRingMat.opacity = (state.nearChief ? 0.82 : 0.56) + 0.2 * pulse;
      }
    }

    // Update player articulated explorer (animate stride on click-to-move OR WASD delta)
    const pYaw = -state.playerHeadingRad;
    const pDelta = Math.hypot(state.playerX - this.villagePlayerLastX, state.playerZ - this.villagePlayerLastZ);
    this.villagePlayerLastX = state.playerX;
    this.villagePlayerLastZ = state.playerZ;
    if (!this.villagePlayerInitialized) {
      this.villagePlayerYaw = pYaw;
      this.villagePlayerInitialized = true;
    } else {
      this.villagePlayerYaw += normalizeAngleDelta(this.villagePlayerYaw, pYaw) * 0.25;
    }
    const pMoving = (state.playerTargetX !== null && state.playerTargetZ !== null) || pDelta > 0.004;
    this.villagePlayer.root.position.set(state.playerX, 0, state.playerZ);
    this.villagePlayer.body.rotation.y = this.villagePlayerYaw;
    animateArticulatedCharacter(this.villagePlayer, pMoving, elapsed, 1.0);
    const pRingScale = 1 + 0.07 * Math.sin(elapsed * 3.1);
    this.villagePlayer.ring.scale.set(pRingScale, 1, pRingScale);

    // Waypoint target marker
    if (state.playerTargetX !== null && state.playerTargetZ !== null) {
      this.villageWaypoint.group.visible = true;
      this.villageWaypoint.group.position.set(state.playerTargetX, 0, state.playerTargetZ);
      this.villageWaypoint.pin.position.y = 0.52 + Math.sin(elapsed * 4.5) * 0.12;
      this.villageWaypoint.pin.rotation.y = elapsed * 2.4;
      const wpScale = 0.92 + 0.22 * Math.sin(elapsed * 4.2);
      this.villageWaypoint.ring.scale.set(wpScale, 1, wpScale);
    } else {
      this.villageWaypoint.group.visible = false;
    }

    // Sync pooled villager/warrior/chief meshes
    const seenIds = new Set<string>();
    for (let i = 0; i < state.agents.length; i++) {
      const a = state.agents[i];
      seenIds.add(a.id);
      let vis = this.agentVisuals.get(a.id);
      if (!vis) {
        vis = this.createAgentVisual(a, this.villageCultureColor);
        this.agentVisuals.set(a.id, vis);
      }
      vis.group.visible = true;
      const onDais = a.kind === 'chief' && Math.hypot(a.x, a.z) < 1.5;
      vis.group.position.set(a.x, onDais ? 0.24 : 0, a.z);

      const targetYaw = -a.headingRad;
      vis.lastYaw += normalizeAngleDelta(vis.lastYaw, targetYaw) * 0.22;
      vis.body.rotation.y = vis.lastYaw;

      const phase = i * 1.37;
      const aDelta = Math.hypot(a.x - vis.lastX, a.z - vis.lastZ);
      vis.lastX = a.x;
      vis.lastZ = a.z;
      const aMoving = aDelta > 0.003 || a.state === 'hostile' || a.state === 'flee' || a.state === 'approach' || a.state === 'wander';
      if (a.state === 'down') {
        vis.body.rotation.z = Math.PI * 0.48;
        vis.body.rotation.x = 0;
        vis.body.position.y = 0.16;
        vis.bodyMat.color.setHex(0x6b6257);
        vis.bodyMat.emissive.setHex(0x000000);
        vis.bodyMat.emissiveIntensity = 0;
        vis.ring.visible = false;
        if (vis.spear) vis.spear.rotation.x = 1.1;
      } else {
        vis.body.rotation.z = 0;
        vis.ring.visible = true;
        const baseColor =
          a.kind === 'chief' ? 0xf2c54b : a.kind === 'warrior' ? 0x9b452d : this.villageCultureColor;
        vis.bodyMat.color.setHex(baseColor);
        animateArticulatedCharacter(
          { body: vis.body, leftLeg: vis.leftLeg, rightLeg: vis.rightLeg, leftArm: vis.leftArm, rightArm: vis.rightArm, pennant: null },
          aMoving,
          elapsed + phase,
          a.state === 'hostile' || a.state === 'flee' ? 1.25 : 0.85,
        );

        if (a.state === 'hostile') {
          vis.body.rotation.x = 0.12;
          vis.bodyMat.emissive.setHex(0xc9301e);
          vis.bodyMat.emissiveIntensity = 0.35 + 0.25 * Math.sin(elapsed * 9 + phase);
          vis.ringMat.color.setHex(0xe83b28);
          vis.ringMat.opacity = 0.72 + 0.25 * Math.sin(elapsed * 8 + phase);
          if (vis.spear) vis.spear.rotation.x = 0.95 + Math.sin(elapsed * 12 + phase) * 0.2;
        } else if (a.state === 'flee') {
          vis.body.rotation.x = -0.10;
          vis.bodyMat.emissive.setHex(0x000000);
          vis.bodyMat.emissiveIntensity = 0;
          vis.ringMat.color.setHex(0x9bc4d9);
          vis.ringMat.opacity = 0.5;
          if (vis.spear) vis.spear.rotation.x = 0.05;
        } else if (a.state === 'approach') {
          vis.body.rotation.x = 0.05;
          vis.bodyMat.emissive.setHex(0x4d3a10);
          vis.bodyMat.emissiveIntensity = 0.18;
          vis.ringMat.color.setHex(a.kind === 'chief' ? PALETTE.LOST_CITY_GOLD : 0xf2c96b);
          vis.ringMat.opacity = 0.72;
          if (vis.spear) vis.spear.rotation.x = 0.3;
        } else if (a.state === 'wander') {
          vis.body.rotation.x = 0;
          vis.bodyMat.emissive.setHex(0x000000);
          vis.bodyMat.emissiveIntensity = 0;
          vis.ringMat.color.setHex(a.kind === 'chief' ? PALETTE.LOST_CITY_GOLD : this.villageCultureColor);
          vis.ringMat.opacity = a.kind === 'chief' ? 0.78 : 0.36;
          if (vis.spear) vis.spear.rotation.x = 0.2;
        } else {
          vis.body.rotation.x = 0;
          vis.bodyMat.emissive.setHex(0x000000);
          vis.bodyMat.emissiveIntensity = 0;
          vis.ringMat.color.setHex(a.kind === 'chief' ? PALETTE.LOST_CITY_GOLD : this.villageCultureColor);
          vis.ringMat.opacity = a.kind === 'chief' ? 0.78 : 0.32;
          if (vis.spear) vis.spear.rotation.x = 0.18;
        }
      }
    }
    for (const [id, vis] of this.agentVisuals.entries()) {
      if (!seenIds.has(id)) {
        vis.group.visible = false;
      }
    }

    // Combat / amaze / gift expanding & fading flash rings
    const flashes: VillageCombatFlash[] = state.flashes;
    for (let i = 0; i < flashes.length; i++) {
      const f = flashes[i];
      const vis = this.getOrCreateFlash(i);
      const t = Math.max(0, Math.min(1, f.duration > 0 ? f.age / f.duration : 1));
      vis.group.visible = true;
      vis.group.position.set(f.x, 0, f.z);

      const color =
        f.kind === 'hit'
          ? 0xe03d2b
          : f.kind === 'alarm'
            ? 0xf0a629
            : f.kind === 'amaze'
              ? 0x5be8da
              : 0xf5cb5c;
      const ringScale = 0.7 + t * 2.6;
      vis.ring.scale.set(ringScale, 1, ringScale);
      vis.ringMat.color.setHex(color);
      vis.ringMat.opacity = (1 - t) * 0.9;

      const pillarScale = 0.5 + t * 1.4;
      vis.pillar.scale.set(pillarScale, 0.7 + (1 - t) * 0.8, pillarScale);
      vis.pillarMat.color.setHex(color);
      vis.pillarMat.opacity = (1 - t) * 0.36;
    }
    for (let i = flashes.length; i < this.flashPool.length; i++) {
      this.flashPool[i].group.visible = false;
    }
  }

  // =========================================================================
  // SPAIN WATERFRONT
  // =========================================================================

  private clearWaterfrontEnvironment(): void {
    while (this.waterfrontEnvGroup.children.length > 0) {
      this.waterfrontEnvGroup.remove(this.waterfrontEnvGroup.children[0]);
    }
    this.waterfrontEnvRes.dispose();
    this.waterfrontWaterTex = null;
    this.waterfrontCaravel = null;
    this.waterfrontSteamboat = null;
    this.waterfrontPalmCrowns = [];
    this.waterfrontBuildings = [];
  }

  private rebuildWaterfrontEnvironment(state: WaterfrontState): void {
    this.clearWaterfrontEnvironment();
    this.waterfrontHalfW = state.halfWidth;
    this.waterfrontHalfD = state.halfDepth;
    if (state.theme === 'zanzibar') {
      this.rebuildZanzibarWaterfront(state);
      return;
    }
    if (state.theme === 'london') {
      this.rebuildLondonWaterfront(state);
      return;
    }
    const hw = state.halfWidth;
    const hd = state.halfDepth;
    const res = this.waterfrontEnvRes;

    const harborDepth = 8.5;
    const totalDepth = hd * 2 + harborDepth;
    const centerZ = harborDepth * 0.5;

    // 1. Walnut tabletop plinth framing both stone quay and harbor water
    const plinthPad = 2.6;
    const plinthH = 1.6;
    const plinth = new THREE.Mesh(
      res.geo(new THREE.BoxGeometry(hw * 2 + plinthPad * 2, plinthH, totalDepth + plinthPad * 2)),
      res.mat(new THREE.MeshStandardMaterial({ color: PALETTE.WOOD_PLINTH, roughness: 0.72, metalness: 0.08 })),
    );
    plinth.position.set(0, -plinthH * 0.5 - 0.55, centerZ);
    plinth.receiveShadow = true;
    this.waterfrontEnvGroup.add(plinth);

    // Brass rim around the harbor diorama
    const brassMat = res.mat(
      new THREE.MeshStandardMaterial({ color: PALETTE.BRASS, roughness: 0.34, metalness: 0.78 }),
    );
    const railT = 0.45;
    const railH = 0.24;
    const rails: Array<[number, number, number, number]> = [
      [0, -hd - 1.1, hw * 2 + 2.6, railT],
      [0, hd + harborDepth + 1.1, hw * 2 + 2.6, railT],
      [-hw - 1.1, centerZ, railT, totalDepth + 1.8],
      [hw + 1.1, centerZ, railT, totalDepth + 1.8],
    ];
    for (const [rx, rz, rw, rd] of rails) {
      const rail = new THREE.Mesh(res.geo(new THREE.BoxGeometry(rw, railH, rd)), brassMat);
      rail.position.set(rx, -0.4, rz);
      this.waterfrontEnvGroup.add(rail);
    }

    // 2. Harbor water plane on south side
    const waterTex = res.tex(createHarborWaterTexture());
    waterTex.repeat.set(3.5, 1.5);
    this.waterfrontWaterTex = waterTex;
    const waterGeo = res.geo(new THREE.PlaneGeometry(hw * 2 + 1.8, harborDepth + 2.0));
    waterGeo.rotateX(-Math.PI / 2);
    const waterMesh = new THREE.Mesh(
      waterGeo,
      res.mat(
        new THREE.MeshStandardMaterial({
          map: waterTex,
          color: 0xffffff,
          roughness: 0.42,
          metalness: 0.14,
        }),
      ),
    );
    waterMesh.position.set(0, -0.42, hd + harborDepth * 0.5);
    waterMesh.receiveShadow = true;
    this.waterfrontEnvGroup.add(waterMesh);

    // 3. Stone quay plinth (y = 0 playable top surface)
    const quaySideMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x8f826d, roughness: 0.9, flatShading: true }),
    );
    const quaySlab = new THREE.Mesh(
      res.geo(new THREE.BoxGeometry(hw * 2 + 1.6, 0.72, hd * 2 + 1.4)),
      quaySideMat,
    );
    quaySlab.position.set(0, -0.37, 0);
    quaySlab.receiveShadow = true;
    quaySlab.castShadow = true;
    this.waterfrontEnvGroup.add(quaySlab);

    const quayTex = res.tex(createQuayTexture());
    const quayTopGeo = res.geo(new THREE.PlaneGeometry(hw * 2 + 1.6, hd * 2 + 1.4));
    quayTopGeo.rotateX(-Math.PI / 2);
    const quayTop = new THREE.Mesh(
      quayTopGeo,
      res.mat(new THREE.MeshStandardMaterial({ map: quayTex, roughness: 0.88, metalness: 0.03 })),
    );
    quayTop.position.y = 0;
    quayTop.receiveShadow = true;
    this.waterfrontEnvGroup.add(quayTop);

    // Stone sea-wall coping bollards along south quay edge
    const bollardMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x5c5244, roughness: 0.82, flatShading: true }),
    );
    for (let x = -hw + 1.5; x <= hw - 1.5; x += 4.2) {
      const bollard = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.18, 0.24, 0.52, 7)), bollardMat);
      bollard.position.set(x, 0.26, hd + 0.42);
      bollard.castShadow = true;
      this.waterfrontEnvGroup.add(bollard);
    }

    // 4. Locate ship building so pier + anchored caravel align naturally
    const shipBldg = state.buildings.find((b) => b.id === 'ship');
    const pierX = shipBldg ? shipBldg.x : -hw * 0.55;

    const timberMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x7a5434, roughness: 0.88, flatShading: true }),
    );
    const pierDeck = new THREE.Mesh(res.geo(new THREE.BoxGeometry(2.6, 0.22, 6.2)), timberMat);
    pierDeck.position.set(pierX, -0.06, hd + 3.4);
    pierDeck.castShadow = true;
    pierDeck.receiveShadow = true;
    this.waterfrontEnvGroup.add(pierDeck);

    // Pier timber pilings
    for (const px of [-1.05, 1.05]) {
      for (const pz of [1.2, 3.4, 5.8]) {
        const pile = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.14, 0.16, 1.2, 6)), timberMat);
        pile.position.set(pierX + px, -0.25, hd + pz);
        pile.castShadow = true;
        this.waterfrontEnvGroup.add(pile);
      }
    }

    // Anchored Spanish caravel gently floating beside the pier
    const caravel = buildHarborCaravel(res);
    caravel.group.position.set(Math.min(hw - 3.2, pierX + 4.4), -0.36, hd + 4.5);
    caravel.group.rotation.y = 0.22;
    this.waterfrontEnvGroup.add(caravel.group);
    this.waterfrontCaravel = caravel;

    // 5. Build the 5 charming stylized waterfront buildings
    for (const b of state.buildings) {
      this.buildWaterfrontBuilding(b, hd);
    }
  }

  // =========================================================================
  // 1920s LONDON QUAY & GLOBAL RESEARCH PORT
  // =========================================================================

  private rebuildLondonWaterfront(state: WaterfrontState): void {
    const hw = state.halfWidth;
    const hd = state.halfDepth;
    const res = this.waterfrontEnvRes;
    const harborDepth = 8.8;
    const totalDepth = hd * 2 + harborDepth;
    const centerZ = harborDepth * 0.5;

    // 1. Slate-granite plinth & brushed-brass rim rail
    const plinthPad = 2.6;
    const plinthH = 1.6;
    const plinth = new THREE.Mesh(
      res.geo(new THREE.BoxGeometry(hw * 2 + plinthPad * 2, plinthH, totalDepth + plinthPad * 2)),
      res.mat(new THREE.MeshStandardMaterial({ color: 0x34383e, roughness: 0.74, metalness: 0.16 })),
    );
    plinth.position.set(0, -plinthH * 0.5 - 0.55, centerZ);
    plinth.receiveShadow = true;
    this.waterfrontEnvGroup.add(plinth);

    const brassMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0xc29e56, roughness: 0.32, metalness: 0.82 }),
    );
    const railT = 0.45;
    const railH = 0.24;
    for (const [rx, rz, rw, rd] of [
      [0, -hd - 1.1, hw * 2 + 2.6, railT],
      [0, hd + harborDepth + 1.1, hw * 2 + 2.6, railT],
      [-hw - 1.1, centerZ, railT, totalDepth + 1.8],
      [hw + 1.1, centerZ, railT, totalDepth + 1.8],
    ] as Array<[number, number, number, number]>) {
      const rail = new THREE.Mesh(res.geo(new THREE.BoxGeometry(rw, railH, rd)), brassMat);
      rail.position.set(rx, -0.4, rz);
      this.waterfrontEnvGroup.add(rail);
    }

    // 2. Cool North Atlantic harbor water plane
    const waterTex = res.tex(createTropicalWaterTexture());
    waterTex.repeat.set(3.2, 1.4);
    this.waterfrontWaterTex = waterTex;
    const waterGeo = res.geo(new THREE.PlaneGeometry(hw * 2 + 1.8, harborDepth + 2.0));
    waterGeo.rotateX(-Math.PI / 2);
    const waterMesh = new THREE.Mesh(
      waterGeo,
      res.mat(
        new THREE.MeshStandardMaterial({
          map: waterTex,
          color: 0x5c7f90,
          roughness: 0.36,
          metalness: 0.24,
        }),
      ),
    );
    waterMesh.position.set(0, -0.42, hd + harborDepth * 0.5);
    waterMesh.receiveShadow = true;
    this.waterfrontEnvGroup.add(waterMesh);

    // 3. Dark slate-cobble quay slab & granite curb
    const quayMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x62676f, roughness: 0.88, flatShading: true }),
    );
    const quayTopMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x7b8088, roughness: 0.84, flatShading: true }),
    );
    const quaySlab = new THREE.Mesh(
      res.geo(new THREE.BoxGeometry(hw * 2 + 1.6, 0.72, hd * 2 + 1.4)),
      [quayMat, quayMat, quayTopMat, quayMat, quayMat, quayMat],
    );
    quaySlab.position.set(0, -0.36, 0);
    quaySlab.receiveShadow = true;
    this.waterfrontEnvGroup.add(quaySlab);

    const ironMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x262b30, roughness: 0.45, metalness: 0.7 }),
    );
    const lampGlowMat = res.mat(
      new THREE.MeshStandardMaterial({
        color: 0xffe29a,
        emissive: 0xffb340,
        emissiveIntensity: 0.9,
      }),
    );

    // Quay iron bollards & glowing brass dock lanterns along harbor wall
    for (let bx = -hw + 2.2; bx <= hw - 2.2; bx += 4.6) {
      const bollard = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.18, 0.24, 0.48, 8)), ironMat);
      bollard.position.set(bx, 0.24, hd + 0.15);
      bollard.castShadow = true;
      this.waterfrontEnvGroup.add(bollard);
    }
    for (const lx of [-hw + 3.2, -2.2, 4.4, hw - 3.2]) {
      const post = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.06, 0.09, 2.2, 7)), ironMat);
      post.position.set(lx, 1.1, hd - 0.55);
      const bulb = new THREE.Mesh(res.geo(new THREE.SphereGeometry(0.16, 8, 6)), lampGlowMat);
      bulb.position.set(lx, 2.26, hd - 0.55);
      const cap = new THREE.Mesh(res.geo(new THREE.ConeGeometry(0.24, 0.18, 6)), brassMat);
      cap.position.set(lx, 2.44, hd - 0.55);
      this.waterfrontEnvGroup.add(post, bulb, cap);
    }

    // 4. Steamer & Seaplane timber-and-iron pier + research steamship
    const shipB = state.buildings.find((b) => b.id === 'ship');
    const pierX = shipB ? shipB.x : -5.4;
    const timberMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x564638, roughness: 0.88, flatShading: true }),
    );
    const pierDeck = new THREE.Mesh(res.geo(new THREE.BoxGeometry(2.6, 0.22, 7.2)), timberMat);
    pierDeck.position.set(pierX, -0.02, hd + 3.6);
    pierDeck.receiveShadow = true;
    this.waterfrontEnvGroup.add(pierDeck);
    for (const px of [-1.0, 1.0]) {
      for (const pz of [1.4, 3.8, 6.2]) {
        const pile = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.11, 0.13, 1.1, 6)), ironMat);
        pile.position.set(pierX + px, -0.46, hd + pz);
        this.waterfrontEnvGroup.add(pile);
      }
    }

    const steamboat = buildHarborResearchSteamer(res);
    steamboat.group.position.set(Math.min(hw - 3.6, pierX + 4.8), -0.34, hd + 4.65);
    steamboat.group.rotation.y = 0.14;
    this.waterfrontEnvGroup.add(steamboat.group);
    this.waterfrontSteamboat = steamboat;

    // Warm golden harbor lantern PointLight pools
    for (const lx of [-hw + 4.5, hw - 4.5]) {
      const pLight = new THREE.PointLight(0xffb85c, 4.2, 11, 1.8);
      pLight.position.set(lx, 2.5, hd - 0.5);
      this.waterfrontEnvGroup.add(pLight);
    }

    // 5. Five modern 1920s brick & Portland-limestone harbor buildings with pitched gable roofs & framed windows
    const brickMat = res.mat(new THREE.MeshStandardMaterial({ color: 0x8d493c, roughness: 0.84 }));
    const stoneMat = res.mat(new THREE.MeshStandardMaterial({ color: 0xd9d2c2, roughness: 0.78 }));
    const slateRoofMat = res.mat(new THREE.MeshStandardMaterial({ color: 0x36424d, roughness: 0.68, metalness: 0.2 }));
    const winMat = res.mat(new THREE.MeshStandardMaterial({ color: 0xffd98a, emissive: 0xc98a2e, emissiveIntensity: 0.85 }));
    const shutterMat = res.mat(new THREE.MeshStandardMaterial({ color: 0x2c3c48, roughness: 0.82 }));
    const ropeMat = res.mat(new THREE.MeshStandardMaterial({ color: 0xa6895a, roughness: 0.92 }));

    addDockClutter(this.waterfrontEnvGroup, res, pierX + 2.1, hd - 0.8, timberMat, ironMat, ropeMat);
    addDockClutter(this.waterfrontEnvGroup, res, hw - 2.6, hd - 1.1, timberMat, ironMat, ropeMat);

    for (const b of state.buildings) {
      const g = new THREE.Group();
      g.position.set(b.x, 0, b.z);
      if (b.id === 'ship') {
        const plinth = new THREE.Mesh(res.geo(new THREE.BoxGeometry(2.85, 0.16, 1.95)), stoneMat);
        plinth.position.y = 0.08;
        const shed = new THREE.Mesh(res.geo(new THREE.BoxGeometry(2.6, 1.38, 1.7)), timberMat);
        shed.position.set(0, 0.82, 0);
        shed.castShadow = true;
        const roof = new THREE.Mesh(res.geo(createPitchedRoofGeometry(2.15, 3.05, 0.78)), slateRoofMat);
        roof.rotation.y = Math.PI / 2;
        roof.position.set(0, 1.5, 0);
        roof.castShadow = true;
        const lantern = new THREE.Mesh(res.geo(new THREE.SphereGeometry(0.14, 10, 8)), lampGlowMat);
        lantern.position.set(0, 1.76, 0.92);
        addFramedWindow(g, res, -0.72, 0.92, 0.87, 0, 0.48, 0.46, ironMat, winMat);
        addFramedWindow(g, res, 0.72, 0.92, 0.87, 0, 0.48, 0.46, ironMat, winMat);
        g.add(plinth, shed, roof, lantern);
      } else if (b.id === 'palace') {
        const plinth = new THREE.Mesh(res.geo(new THREE.BoxGeometry(4.9, 0.24, 3.4)), stoneMat);
        plinth.position.y = 0.12;
        const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(4.4, 2.4, 2.8)), stoneMat);
        body.position.set(0, 1.4, 0);
        body.castShadow = true;
        const cornice = new THREE.Mesh(res.geo(new THREE.BoxGeometry(4.65, 0.22, 3.05)), stoneMat);
        cornice.position.set(0, 2.66, 0);
        const pediment = new THREE.Mesh(res.geo(createPitchedRoofGeometry(3.2, 4.75, 0.88)), slateRoofMat);
        pediment.rotation.y = Math.PI / 2;
        pediment.position.set(0, 2.75, 0);
        pediment.castShadow = true;
        const dome = new THREE.Mesh(res.geo(new THREE.SphereGeometry(0.95, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2)), brassMat);
        dome.position.set(0, 3.15, 0);
        dome.castShadow = true;
        g.add(plinth, body, cornice, pediment, dome);
        for (const cx of [-1.4, -0.5, 0.5, 1.4]) {
          const col = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.12, 0.14, 2.1, 12)), stoneMat);
          col.position.set(cx, 1.25, 1.54);
          col.castShadow = true;
          g.add(col);
        }
        addFramedWindow(g, res, -1.62, 1.58, 1.43, 0, 0.54, 0.78, stoneMat, winMat);
        addFramedWindow(g, res, 1.62, 1.58, 1.43, 0, 0.54, 0.78, stoneMat, winMat);
      } else {
        const w = b.id === 'outfit' ? 3.2 : 2.8;
        const h = b.id === 'home' ? 2.15 : 1.9;
        const mat = b.id === 'outfit' ? stoneMat : brickMat;
        const plinth = new THREE.Mesh(res.geo(new THREE.BoxGeometry(w + 0.24, 0.18, 2.44)), stoneMat);
        plinth.position.y = 0.09;
        const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(w, h, 2.2)), mat);
        body.position.set(0, h * 0.5 + 0.16, 0);
        body.castShadow = true;
        const roof = new THREE.Mesh(res.geo(createPitchedRoofGeometry(2.65, w + 0.42, 0.92)), slateRoofMat);
        roof.rotation.y = Math.PI / 2;
        roof.position.set(0, h + 0.14, 0);
        roof.castShadow = true;
        const chimney = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.42, 1.1, 0.42)), brickMat);
        chimney.position.set(-w * 0.28, h + 0.72, -0.4);
        const door = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.66, 1.0, 0.10)), ironMat);
        door.position.set(0, 0.64, 1.12);
        const step = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.95, 0.12, 0.36)), stoneMat);
        step.position.set(0, 0.06, 1.24);
        addFramedWindow(g, res, -w * 0.30, h * 0.68, 1.12, 0, 0.48, 0.58, stoneMat, winMat, shutterMat);
        addFramedWindow(g, res, w * 0.30, h * 0.68, 1.12, 0, 0.48, 0.58, stoneMat, winMat, shutterMat);
        g.add(plinth, body, roof, chimney, door, step);
      }
      const signMat = res.mat(
        new THREE.SpriteMaterial({
          map: res.tex(createSignLabelTexture(b.label, b.colorHex)),
          transparent: true,
          depthWrite: false,
        }),
      );
      const sign = new THREE.Sprite(signMat);
      sign.position.set(0, b.id === 'palace' ? 4.15 : b.id === 'ship' ? 2.55 : 3.45, 0);
      sign.scale.set(3.4, 0.85, 1);
      g.add(sign);

      const doorOffsetZ = b.id === 'ship' ? 0.95 : b.id === 'palace' ? 1.65 : 1.25;
      const ringGeo = res.geo(new THREE.RingGeometry(b.radius * 0.62, b.radius * 0.86, 24));
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = res.mat(
        new THREE.MeshBasicMaterial({
          color: 0xe6c57a,
          transparent: true,
          opacity: 0.45,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        }),
      );
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(0, 0.03, doorOffsetZ);
      g.add(ring);

      this.waterfrontEnvGroup.add(g);
      this.waterfrontBuildings.push({
        id: b.id,
        x: b.x,
        z: b.z,
        radius: b.radius,
        ring,
        ringMat,
        lanternMat: null,
      });
    }
  }

  // =========================================================================
  // 1890s COLONIAL PORT QUAY (ZANZIBAR)
  // =========================================================================

  private rebuildZanzibarWaterfront(state: WaterfrontState): void {
    const hw = state.halfWidth;
    const hd = state.halfDepth;
    const res = this.waterfrontEnvRes;

    const harborDepth = 8.8;
    const totalDepth = hd * 2 + harborDepth;
    const centerZ = harborDepth * 0.5;

    // 1. Walnut tabletop plinth & brass rim rail framing quay and turquoise harbor
    const plinthPad = 2.6;
    const plinthH = 1.6;
    const plinth = new THREE.Mesh(
      res.geo(new THREE.BoxGeometry(hw * 2 + plinthPad * 2, plinthH, totalDepth + plinthPad * 2)),
      res.mat(new THREE.MeshStandardMaterial({ color: PALETTE.WOOD_PLINTH, roughness: 0.72, metalness: 0.08 })),
    );
    plinth.position.set(0, -plinthH * 0.5 - 0.55, centerZ);
    plinth.receiveShadow = true;
    this.waterfrontEnvGroup.add(plinth);

    const brassMat = res.mat(
      new THREE.MeshStandardMaterial({ color: PALETTE.BRASS, roughness: 0.34, metalness: 0.78 }),
    );
    const railT = 0.45;
    const railH = 0.24;
    const rails: Array<[number, number, number, number]> = [
      [0, -hd - 1.1, hw * 2 + 2.6, railT],
      [0, hd + harborDepth + 1.1, hw * 2 + 2.6, railT],
      [-hw - 1.1, centerZ, railT, totalDepth + 1.8],
      [hw + 1.1, centerZ, railT, totalDepth + 1.8],
    ];
    for (const [rx, rz, rw, rd] of rails) {
      const rail = new THREE.Mesh(res.geo(new THREE.BoxGeometry(rw, railH, rd)), brassMat);
      rail.position.set(rx, -0.4, rz);
      this.waterfrontEnvGroup.add(rail);
    }

    // 2. Tropical turquoise harbor water plane on south side
    const waterTex = res.tex(createTropicalWaterTexture());
    waterTex.repeat.set(3.5, 1.5);
    this.waterfrontWaterTex = waterTex;
    const waterGeo = res.geo(new THREE.PlaneGeometry(hw * 2 + 1.8, harborDepth + 2.0));
    waterGeo.rotateX(-Math.PI / 2);
    const waterMesh = new THREE.Mesh(
      waterGeo,
      res.mat(
        new THREE.MeshStandardMaterial({
          map: waterTex,
          color: 0xffffff,
          roughness: 0.34,
          metalness: 0.16,
        }),
      ),
    );
    waterMesh.position.set(0, -0.42, hd + harborDepth * 0.5);
    waterMesh.receiveShadow = true;
    this.waterfrontEnvGroup.add(waterMesh);

    // 3. Sandy-limestone colonial quay slab (y = 0 playable top surface)
    const quaySideMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0xbda784, roughness: 0.9, flatShading: true }),
    );
    const quaySlab = new THREE.Mesh(
      res.geo(new THREE.BoxGeometry(hw * 2 + 1.6, 0.72, hd * 2 + 1.4)),
      quaySideMat,
    );
    quaySlab.position.set(0, -0.37, 0);
    quaySlab.receiveShadow = true;
    quaySlab.castShadow = true;
    this.waterfrontEnvGroup.add(quaySlab);

    const quayTex = res.tex(createZanzibarQuayTexture());
    const quayTopGeo = res.geo(new THREE.PlaneGeometry(hw * 2 + 1.6, hd * 2 + 1.4));
    quayTopGeo.rotateX(-Math.PI / 2);
    const quayTop = new THREE.Mesh(
      quayTopGeo,
      res.mat(new THREE.MeshStandardMaterial({ map: quayTex, roughness: 0.86, metalness: 0.03 })),
    );
    quayTop.position.y = 0;
    quayTop.receiveShadow = true;
    this.waterfrontEnvGroup.add(quayTop);

    // Limestone coping bollards & brass promenade lamp posts along south quay edge
    const bollardMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x6f6252, roughness: 0.8, flatShading: true }),
    );
    const ironMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x2c3035, roughness: 0.45, metalness: 0.65 }),
    );
    const lampGlowMat = res.mat(
      new THREE.MeshStandardMaterial({
        color: 0xffe296,
        emissive: 0xffa833,
        emissiveIntensity: 0.85,
      }),
    );
    for (let x = -hw + 1.6; x <= hw - 1.6; x += 4.2) {
      const bollard = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.18, 0.24, 0.5, 7)), bollardMat);
      bollard.position.set(x, 0.25, hd + 0.42);
      bollard.castShadow = true;
      this.waterfrontEnvGroup.add(bollard);
    }
    for (const lx of [-hw + 2.8, 0, hw - 2.8]) {
      const pole = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.06, 0.09, 2.2, 6)), ironMat);
      pole.position.set(lx, 1.1, hd + 0.15);
      pole.castShadow = true;
      const globe = new THREE.Mesh(res.geo(new THREE.SphereGeometry(0.17, 8, 6)), lampGlowMat);
      globe.position.set(lx, 2.3, hd + 0.15);
      this.waterfrontEnvGroup.add(pole, globe);
    }

    // 4. Stylized palm trees framing north promenade and east/west corners
    const palmPlacements: Array<[number, number, number, number]> = [
      [-hw + 1.1, -hd + 0.9, 1.15, 0.35],
      [hw - 1.1, -hd + 0.9, 1.1, Math.PI - 0.35],
      [-hw + 0.85, hd - 0.9, 0.95, 0.18],
      [hw - 0.85, hd - 0.9, 1.0, Math.PI - 0.22],
      [-hw * 0.34, -hd - 0.15, 1.02, -0.4],
      [hw * 0.34, -hd - 0.15, 1.06, 2.75],
    ];
    for (let i = 0; i < palmPlacements.length; i++) {
      const [px, pz, scale, lean] = palmPlacements[i];
      const palm = buildPalmTree(res, scale, lean);
      palm.group.position.set(px, 0, pz);
      this.waterfrontEnvGroup.add(palm.group);
      this.waterfrontPalmCrowns.push({ crown: palm.crown, phase: i * 1.17 });
    }

    // 5. Timber Steamer Pier extending south from the `ship` building
    const shipBldg = state.buildings.find((b) => b.id === 'ship');
    const pierX = shipBldg ? shipBldg.x : -hw * 0.55;

    const timberMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x6f4b2f, roughness: 0.88, flatShading: true }),
    );
    const pierDeck = new THREE.Mesh(res.geo(new THREE.BoxGeometry(2.9, 0.24, 6.6)), timberMat);
    pierDeck.position.set(pierX, -0.05, hd + 3.55);
    pierDeck.castShadow = true;
    pierDeck.receiveShadow = true;
    this.waterfrontEnvGroup.add(pierDeck);

    for (const px of [-1.2, 1.2]) {
      for (const pz of [1.1, 3.5, 6.0]) {
        const pile = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.15, 0.17, 1.3, 6)), timberMat);
        pile.position.set(pierX + px, -0.26, hd + pz);
        pile.castShadow = true;
        this.waterfrontEnvGroup.add(pile);
      }
    }

    // Expedition trunk & pier bollard lamp at end of pier
    const trunkBox = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.75, 0.45, 0.5)), timberMat);
    trunkBox.position.set(pierX - 0.72, 0.29, hd + 4.8);
    trunkBox.castShadow = true;
    const pierLampPost = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.05, 0.07, 1.5, 6)), ironMat);
    pierLampPost.position.set(pierX + 1.1, 0.82, hd + 6.4);
    const pierLamp = new THREE.Mesh(res.geo(new THREE.SphereGeometry(0.14, 7, 6)), lampGlowMat);
    pierLamp.position.set(pierX + 1.1, 1.65, hd + 6.4);
    this.waterfrontEnvGroup.add(trunkBox, pierLampPost, pierLamp);

    // 6. Stylized 1890s paddle/funnel steamboat gently bobbing beside Steamer Pier
    const steamboat = buildHarborSteamboat(res);
    steamboat.group.position.set(Math.min(hw - 3.6, pierX + 4.8), -0.34, hd + 4.65);
    steamboat.group.rotation.y = 0.14;
    this.waterfrontEnvGroup.add(steamboat.group);
    this.waterfrontSteamboat = steamboat;

    // 7. Build the 5 distinct colonial port buildings
    for (const b of state.buildings) {
      this.buildZanzibarBuilding(b);
    }
  }

  private buildZanzibarBuilding(b: WaterfrontBuilding): void {
    const res = this.waterfrontEnvRes;
    const g = new THREE.Group();
    g.position.set(b.x, 0, b.z);

    const limestoneMat = res.mat(new THREE.MeshStandardMaterial({ color: 0xeee4cf, roughness: 0.80 }));
    const terracottaMat = res.mat(new THREE.MeshStandardMaterial({ color: 0xd07852, roughness: 0.80 }));
    const clayRoofMat = res.mat(new THREE.MeshStandardMaterial({ color: 0xa44b32, roughness: 0.82 }));
    const timberMat = res.mat(new THREE.MeshStandardMaterial({ color: 0x764f2d, roughness: 0.84 }));
    const darkTimberMat = res.mat(new THREE.MeshStandardMaterial({ color: 0x4f341e, roughness: 0.86 }));
    const canvasMat = res.mat(new THREE.MeshStandardMaterial({ color: 0xf4ead2, roughness: 0.90, side: THREE.DoubleSide }));
    const verdigrisMat = res.mat(new THREE.MeshStandardMaterial({ color: 0x4d8c7c, roughness: 0.50, metalness: 0.30 }));
    const emeraldRoofMat = res.mat(new THREE.MeshStandardMaterial({ color: 0x2a6e54, roughness: 0.58, metalness: 0.16 }));
    const slateRoofMat = res.mat(new THREE.MeshStandardMaterial({ color: 0x4f5f68, roughness: 0.62, metalness: 0.24 }));
    const ironMat = res.mat(new THREE.MeshStandardMaterial({ color: 0x2c3036, roughness: 0.44, metalness: 0.68 }));
    const doorMat = res.mat(new THREE.MeshStandardMaterial({ color: 0x3b2615, roughness: 0.88 }));
    const goldMat = res.mat(new THREE.MeshStandardMaterial({ color: PALETTE.BRASS_BRIGHT, roughness: 0.24, metalness: 0.88 }));
    const lanternMat = res.mat(new THREE.MeshStandardMaterial({ color: 0xffd26a, emissive: 0xff9e2c, emissiveIntensity: 0.85 }));
    const winGlowMat = res.mat(new THREE.MeshStandardMaterial({ color: 0xffdfa0, emissive: 0xc98a2e, emissiveIntensity: 0.65 }));

    let signY = 4.55;
    const doorOffsetZ = 1.9;

    if (b.id === 'outfit') {
      // Society Outfitter: timber storehouse with cream canvas awning & supply crates
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.45, 2.3, 2.6)), timberMat);
      body.position.y = 1.15;
      body.castShadow = true;
      body.receiveShadow = true;
      const gable = new THREE.Mesh(res.geo(createPitchedRoofGeometry(3.0, 3.85, 1.05)), darkTimberMat);
      gable.rotation.y = Math.PI / 2;
      gable.position.y = 2.28;
      gable.castShadow = true;
      addFramedWindow(g, res, -1.05, 1.45, 1.32, 0, 0.52, 0.56, darkTimberMat, winGlowMat, timberMat);
      addFramedWindow(g, res, 1.05, 1.45, 1.32, 0, 0.52, 0.56, darkTimberMat, winGlowMat, timberMat);
      // Cream canvas awning supported by timber posts
      const awning = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.35, 0.1, 1.3)), canvasMat);
      awning.position.set(0, 1.62, 1.78);
      awning.rotation.x = 0.26;
      awning.castShadow = true;
      for (const px of [-1.45, 1.45]) {
        const post = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.06, 0.06, 1.5, 6)), darkTimberMat);
        post.position.set(px, 0.75, 2.28);
        post.castShadow = true;
        g.add(post);
      }
      // Stacked supply crates & canvas roll
      const crate1 = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.68, 0.56, 0.58)), timberMat);
      crate1.position.set(-1.12, 0.28, 1.75);
      crate1.castShadow = true;
      const crate2 = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.54, 0.44, 0.52)), darkTimberMat);
      crate2.position.set(1.16, 0.22, 1.72);
      crate2.rotation.y = 0.3;
      const baleGeo = res.geo(new THREE.CylinderGeometry(0.24, 0.24, 0.85, 8));
      baleGeo.rotateZ(Math.PI / 2);
      const bale = new THREE.Mesh(baleGeo, canvasMat);
      bale.position.set(-1.08, 0.78, 1.72);
      bale.rotation.y = 0.15;
      bale.castShadow = true;
      g.add(body, gable, awning, crate1, crate2, bale);
      signY = 4.25;
    } else if (b.id === 'palace') {
      // Geographical Hall: colonial stone hall with arched portico & verdigris copper dome
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(4.6, 2.95, 2.95)), limestoneMat);
      body.position.y = 1.475;
      body.castShadow = true;
      body.receiveShadow = true;
      const plinth = new THREE.Mesh(res.geo(new THREE.BoxGeometry(4.95, 0.24, 3.65)), limestoneMat);
      plinth.position.set(0, 0.12, 0.25);
      plinth.receiveShadow = true;
      const cornice = new THREE.Mesh(res.geo(new THREE.BoxGeometry(4.85, 0.26, 3.2)), goldMat);
      cornice.position.y = 3.04;
      // Arched portico drum & pillars
      for (const cx of [-1.45, -0.48, 0.48, 1.45]) {
        const col = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.15, 0.17, 2.15, 8)), limestoneMat);
        col.position.set(cx, 1.2, 1.78);
        col.castShadow = true;
        g.add(col);
      }
      const porticoBeam = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.45, 0.36, 0.85)), limestoneMat);
      porticoBeam.position.set(0, 2.38, 1.62);
      porticoBeam.castShadow = true;
      // Decorative dark arches recessed between pillars
      for (const ax of [-0.96, 0, 0.96]) {
        const arch = new THREE.Mesh(
          res.geo(new THREE.CylinderGeometry(0.36, 0.36, 0.14, 10, 1, false, Math.PI / 2, Math.PI)),
          doorMat,
        );
        arch.rotation.x = Math.PI / 2;
        arch.position.set(ax, 1.98, 1.5);
        g.add(arch);
      }
      // Octagonal drum + verdigris copper dome + brass finial
      const drum = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(1.32, 1.38, 0.65, 12)), limestoneMat);
      drum.position.y = 3.42;
      drum.castShadow = true;
      const dome = new THREE.Mesh(
        res.geo(new THREE.SphereGeometry(1.26, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.5)),
        verdigrisMat,
      );
      dome.position.y = 3.68;
      dome.castShadow = true;
      const spire = new THREE.Mesh(res.geo(new THREE.OctahedronGeometry(0.24, 0)), goldMat);
      spire.position.y = 5.1;
      g.add(body, plinth, cornice, porticoBeam, drum, dome, spire);
      signY = 6.0;
    } else if (b.id === 'home') {
      // Harbor Inn: warm terracotta veranda inn with lantern posts
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.3, 2.35, 2.5)), terracottaMat);
      body.position.y = 1.175;
      body.castShadow = true;
      body.receiveShadow = true;
      const roof = new THREE.Mesh(res.geo(createPitchedRoofGeometry(2.9, 3.7, 1.08)), clayRoofMat);
      roof.rotation.y = Math.PI / 2;
      roof.position.y = 2.32;
      roof.castShadow = true;
      addFramedWindow(g, res, -0.96, 1.52, 1.28, 0, 0.52, 0.56, limestoneMat, winGlowMat, darkTimberMat);
      addFramedWindow(g, res, 0.96, 1.52, 1.28, 0, 0.52, 0.56, limestoneMat, winGlowMat, darkTimberMat);
      // Shaded colonnade veranda
      const verandaRoof = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.55, 0.16, 1.25)), timberMat);
      verandaRoof.position.set(0, 1.56, 1.72);
      verandaRoof.rotation.x = 0.18;
      verandaRoof.castShadow = true;
      for (const vx of [-1.45, -0.5, 0.5, 1.45]) {
        const vPost = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.065, 0.075, 1.55, 6)), limestoneMat);
        vPost.position.set(vx, 0.775, 2.15);
        vPost.castShadow = true;
        g.add(vPost);
      }
      // Twin flanking iron lantern posts out front
      for (const lx of [-1.75, 1.75]) {
        const lPost = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.05, 0.075, 1.75, 6)), ironMat);
        lPost.position.set(lx, 0.875, 2.45);
        lPost.castShadow = true;
        const lGlobe = new THREE.Mesh(res.geo(new THREE.SphereGeometry(0.16, 8, 6)), lanternMat);
        lGlobe.position.set(lx, 1.82, 2.45);
        g.add(lPost, lGlobe);
      }
      g.add(body, roof, verandaRoof);
      signY = 4.4;
    } else if (b.id === 'ship') {
      // Steamer Pier: dock warehouse & coal hoist gantry
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.5, 2.35, 2.75)), timberMat);
      body.position.y = 1.175;
      body.castShadow = true;
      body.receiveShadow = true;
      const roof = new THREE.Mesh(res.geo(createPitchedRoofGeometry(3.1, 3.9, 1.05)), slateRoofMat);
      roof.rotation.y = Math.PI / 2;
      roof.position.y = 2.34;
      roof.castShadow = true;
      addFramedWindow(g, res, -1.0, 1.48, 1.40, 0, 0.54, 0.54, ironMat, winGlowMat);
      addFramedWindow(g, res, 1.0, 1.48, 1.40, 0, 0.54, 0.54, ironMat, winGlowMat);
      const trim = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.6, 0.2, 2.84)), ironMat);
      trim.position.y = 2.26;
      // Coal hoist gantry frame beside warehouse
      for (const gx of [2.05, 2.85]) {
        const leg = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.14, 3.35, 0.14)), ironMat);
        leg.position.set(gx, 1.675, 0.95);
        leg.castShadow = true;
        g.add(leg);
      }
      const crossBeam = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.5, 0.18, 0.18)), ironMat);
      crossBeam.position.set(2.58, 3.25, 0.95);
      crossBeam.castShadow = true;
      const cable = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.025, 0.025, 1.85, 5)), ironMat);
      cable.position.set(3.12, 2.28, 0.95);
      const coalBin = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.85, 0.45, 0.85)), darkTimberMat);
      coalBin.position.set(2.45, 0.225, 0.95);
      const coalHeap = new THREE.Mesh(res.geo(new THREE.ConeGeometry(0.38, 0.34, 6)), ironMat);
      coalHeap.position.set(2.45, 0.56, 0.95);
      g.add(body, roof, trim, crossBeam, cable, coalBin, coalHeap);
      signY = 4.65;
    } else {
      // Ticket Office: emerald-roofed railway/steamer station kiosk with clockface & arched window
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.15, 2.2, 2.45)), limestoneMat);
      body.position.y = 1.1;
      body.castShadow = true;
      body.receiveShadow = true;
      const skirt = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.3, 0.52, 2.58)), emeraldRoofMat);
      skirt.position.y = 0.26;
      const roof = new THREE.Mesh(res.geo(createPitchedRoofGeometry(2.85, 3.55, 1.28)), emeraldRoofMat);
      roof.rotation.y = Math.PI / 2;
      roof.position.y = 2.18;
      roof.castShadow = true;
      const finial = new THREE.Mesh(res.geo(new THREE.OctahedronGeometry(0.2, 0)), goldMat);
      finial.position.y = 3.78;
      // Front clock gable & crisp clockface texture
      const gable = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.12, 0.95, 0.36)), emeraldRoofMat);
      gable.position.set(0, 2.48, 1.2);
      gable.castShadow = true;
      const clockTex = res.tex(createClockfaceTexture());
      const clockGeo = res.geo(new THREE.CircleGeometry(0.38, 20));
      const clockMesh = new THREE.Mesh(
        clockGeo,
        res.mat(new THREE.MeshBasicMaterial({ map: clockTex, transparent: true })),
      );
      clockMesh.position.set(0, 2.52, 1.4);
      // Arched brass-trimmed ticket window
      const winArch = new THREE.Mesh(
        res.geo(new THREE.CylinderGeometry(0.45, 0.45, 0.14, 12, 1, false, Math.PI / 2, Math.PI)),
        doorMat,
      );
      winArch.rotation.x = Math.PI / 2;
      winArch.position.set(-0.92, 1.18, 1.24);
      const winRect = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.9, 0.48, 0.14)), doorMat);
      winRect.position.set(-0.92, 0.94, 1.24);
      const counter = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.06, 0.1, 0.34)), goldMat);
      counter.position.set(-0.92, 0.7, 1.38);
      g.add(body, skirt, roof, finial, gable, clockMesh, winArch, winRect, counter);
      signY = 4.65;
    }

    // Common doorway & warm lantern
    const doorZ = b.id === 'palace' ? 1.5 : b.id === 'ship' ? 1.42 : 1.32;
    const doorY = b.id === 'palace' ? 0.84 : 0.625;
    const door = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.82, 1.25, 0.16)), doorMat);
    door.position.set(b.id === 'pub' ? 0.58 : 0, doorY, doorZ);
    const lantern = new THREE.Mesh(res.geo(new THREE.SphereGeometry(0.15, 7, 6)), lanternMat);
    lantern.position.set(b.id === 'pub' ? 1.15 : 0.62, doorY + 0.75, doorZ + 0.16);
    g.add(door, lantern);

    // Canvas-textured hanging signage label sprite above building
    const signTex = res.tex(createSignLabelTexture(b.label, b.colorHex));
    const signMat = res.mat(new THREE.SpriteMaterial({ map: signTex, transparent: true }));
    const sign = new THREE.Sprite(signMat);
    sign.position.set(0, signY, 0.35);
    sign.scale.set(3.85, 1.08, 1);
    g.add(sign);

    // Glowing doorway ring (brightens when player is nearby)
    const ringGeo = res.geo(new THREE.RingGeometry(0.75, 1.02, 28));
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = res.mat(
      new THREE.MeshBasicMaterial({
        color: PALETTE.BRASS_BRIGHT,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(0, 0.03, doorOffsetZ);
    g.add(ring);

    this.waterfrontEnvGroup.add(g);
    this.waterfrontBuildings.push({
      id: b.id,
      x: b.x,
      z: b.z,
      radius: b.radius,
      ring,
      ringMat,
      lanternMat,
    });
  }

  private buildWaterfrontBuilding(b: WaterfrontBuilding, _hd: number): void {
    const res = this.waterfrontEnvRes;
    const g = new THREE.Group();
    g.position.set(b.x, 0, b.z);

    const creamMat = res.mat(new THREE.MeshStandardMaterial({ color: 0xf0e6d2, roughness: 0.80 }));
    const roofTileMat = res.mat(new THREE.MeshStandardMaterial({ color: 0xb8593a, roughness: 0.80 }));
    const timberMat = res.mat(new THREE.MeshStandardMaterial({ color: 0x6f4a2b, roughness: 0.84 }));
    const accentMat = res.mat(new THREE.MeshStandardMaterial({ color: b.colorHex, roughness: 0.68 }));
    const doorMat = res.mat(new THREE.MeshStandardMaterial({ color: 0x422b18, roughness: 0.88 }));
    const goldMat = res.mat(new THREE.MeshStandardMaterial({ color: PALETTE.BRASS_BRIGHT, roughness: 0.24, metalness: 0.88 }));
    const lanternMat = res.mat(new THREE.MeshStandardMaterial({ color: 0xffd26a, emissive: 0xff9e2c, emissiveIntensity: 0.85 }));
    const winGlowMat = res.mat(new THREE.MeshStandardMaterial({ color: 0xffe09c, emissive: 0xc98a2e, emissiveIntensity: 0.65 }));

    let signY = 4.6;
    const doorOffsetZ = 1.85;

    if (b.id === 'ship') {
      // Maritime boathouse & crane derrick
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.4, 2.35, 2.7)), timberMat);
      body.position.y = 1.175;
      body.castShadow = true;
      body.receiveShadow = true;
      const roof = new THREE.Mesh(res.geo(createPitchedRoofGeometry(3.05, 3.75, 1.15)), roofTileMat);
      roof.rotation.y = Math.PI / 2;
      roof.position.y = 2.32;
      roof.castShadow = true;
      addFramedWindow(g, res, -0.95, 1.48, 1.38, 0, 0.52, 0.56, timberMat, winGlowMat, accentMat);
      addFramedWindow(g, res, 0.95, 1.48, 1.38, 0, 0.52, 0.56, timberMat, winGlowMat, accentMat);
      const trim = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.52, 0.24, 2.8)), accentMat);
      trim.position.y = 2.22;
      // Hoist crane arm
      const cranePost = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.1, 0.12, 3.0, 6)), timberMat);
      cranePost.position.set(2.05, 1.5, 0.85);
      const craneArm = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.5, 0.16, 0.16)), timberMat);
      craneArm.position.set(2.6, 2.85, 0.85);
      craneArm.rotation.z = -0.18;
      g.add(body, roof, trim, cranePost, craneArm);
      signY = 4.55;
    } else if (b.id === 'outfit') {
      // Provisioner storefront with maritime teal awning, crates & sailcloth bale
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.3, 2.25, 2.5)), creamMat);
      body.position.y = 1.125;
      body.castShadow = true;
      body.receiveShadow = true;
      const roof = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.55, 0.35, 2.75)), accentMat);
      roof.position.y = 2.4;
      roof.castShadow = true;
      const awning = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.2, 0.12, 1.15)), accentMat);
      awning.position.set(0, 1.52, 1.65);
      awning.rotation.x = 0.28;
      awning.castShadow = true;
      const crate1 = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.62, 0.56, 0.58)), timberMat);
      crate1.position.set(-1.15, 0.28, 1.65);
      crate1.castShadow = true;
      const crate2 = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.5, 0.44, 0.5)), timberMat);
      crate2.position.set(1.15, 0.22, 1.6);
      crate2.rotation.y = 0.35;
      const sailBaleGeo = res.geo(new THREE.CylinderGeometry(0.24, 0.24, 0.78, 8));
      sailBaleGeo.rotateZ(Math.PI / 2);
      const sailBale = new THREE.Mesh(
        sailBaleGeo,
        res.mat(new THREE.MeshStandardMaterial({ color: 0xf4ebd6, roughness: 0.92, flatShading: true })),
      );
      sailBale.position.set(-1.08, 0.78, 1.62);
      sailBale.rotation.y = 0.2;
      sailBale.castShadow = true;
      g.add(body, roof, awning, crate1, crate2, sailBale);
      signY = 3.85;
    } else if (b.id === 'palace') {
      // Grand Royal Palace with portico columns, red carpet & gilded dome
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(4.4, 2.95, 2.9)), creamMat);
      body.position.y = 1.475;
      body.castShadow = true;
      body.receiveShadow = true;
      const cornice = new THREE.Mesh(res.geo(new THREE.BoxGeometry(4.7, 0.28, 3.15)), goldMat);
      cornice.position.y = 3.04;
      const dome = new THREE.Mesh(
        res.geo(new THREE.SphereGeometry(1.15, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5)),
        accentMat,
      );
      dome.position.y = 3.15;
      dome.castShadow = true;
      const spire = new THREE.Mesh(res.geo(new THREE.OctahedronGeometry(0.24, 0)), goldMat);
      spire.position.y = 4.48;
      const carpetGeo = res.geo(new THREE.PlaneGeometry(1.4, 1.8));
      carpetGeo.rotateX(-Math.PI / 2);
      const carpet = new THREE.Mesh(
        carpetGeo,
        res.mat(new THREE.MeshBasicMaterial({ color: 0xa62c22 })),
      );
      carpet.position.set(0, 0.015, 2.05);
      for (const cx of [-1.25, -0.55, 0.55, 1.25]) {
        const col = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.14, 0.16, 2.25, 8)), creamMat);
        col.position.set(cx, 1.125, 1.62);
        col.castShadow = true;
        g.add(col);
      }
      g.add(body, cornice, dome, spire, carpet);
      signY = 5.45;
    } else if (b.id === 'home') {
      // Cozy Andalusian villa with clay tile roof & cypress tree
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.0, 2.15, 2.4)), creamMat);
      body.position.y = 1.075;
      body.castShadow = true;
      body.receiveShadow = true;
      const roofGeo = res.geo(new THREE.CylinderGeometry(1.8, 1.8, 3.25, 4));
      roofGeo.rotateZ(Math.PI / 2);
      roofGeo.rotateX(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, roofTileMat);
      roof.position.y = 2.65;
      roof.scale.set(1, 0.62, 1.04);
      roof.castShadow = true;
      const balcony = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.35, 0.12, 0.55)), accentMat);
      balcony.position.set(0, 1.55, 1.38);
      // Cypress beside villa
      const cyTrunk = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.12, 0.14, 0.7, 6)), timberMat);
      cyTrunk.position.set(1.9, 0.35, 0.8);
      const cyCrown = new THREE.Mesh(
        res.geo(new THREE.ConeGeometry(0.45, 2.45, 7)),
        res.mat(new THREE.MeshStandardMaterial({ color: 0x355c33, roughness: 0.9, flatShading: true })),
      );
      cyCrown.position.set(1.9, 1.75, 0.8);
      cyCrown.castShadow = true;
      g.add(body, roof, balcony, cyTrunk, cyCrown);
      signY = 4.3;
    } else {
      // Mariner's Pub: half-timbered tavern with chimney & outdoor barrel table
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.3, 2.35, 2.55)), creamMat);
      body.position.y = 1.175;
      body.castShadow = true;
      body.receiveShadow = true;
      const beam = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.38, 0.24, 2.62)), timberMat);
      beam.position.y = 1.32;
      const roof = new THREE.Mesh(res.geo(createPitchedRoofGeometry(2.9, 3.65, 1.18)), accentMat);
      roof.rotation.y = Math.PI / 2;
      roof.position.y = 2.32;
      roof.castShadow = true;
      addFramedWindow(g, res, -0.95, 1.56, 1.30, 0, 0.52, 0.56, timberMat, winGlowMat, accentMat);
      addFramedWindow(g, res, 0.95, 1.56, 1.30, 0, 0.52, 0.56, timberMat, winGlowMat, accentMat);
      const chimney = new THREE.Mesh(
        res.geo(new THREE.BoxGeometry(0.55, 1.6, 0.55)),
        res.mat(new THREE.MeshStandardMaterial({ color: 0x8a7d6d, roughness: 0.9, flatShading: true })),
      );
      chimney.position.set(-1.1, 3.0, -0.5);
      chimney.castShadow = true;
      const barrel = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.32, 0.34, 0.72, 8)), timberMat);
      barrel.position.set(1.2, 0.36, 1.72);
      barrel.castShadow = true;
      g.add(body, beam, roof, chimney, barrel);
      signY = 4.5;
    }

    // Common doorway & warm lantern
    const door = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.82, 1.25, 0.16)), doorMat);
    door.position.set(0, 0.625, 1.3);
    const lantern = new THREE.Mesh(res.geo(new THREE.SphereGeometry(0.15, 7, 6)), lanternMat);
    lantern.position.set(0.62, 1.35, 1.48);
    g.add(door, lantern);

    // Canvas-textured hanging signage label sprite above building
    const signTex = res.tex(createSignLabelTexture(b.label, b.colorHex));
    const signMat = res.mat(new THREE.SpriteMaterial({ map: signTex, transparent: true }));
    const sign = new THREE.Sprite(signMat);
    sign.position.set(0, signY, 0.3);
    sign.scale.set(3.7, 1.04, 1);
    g.add(sign);

    // Glowing doorway ring (brightens when player is nearby)
    const ringGeo = res.geo(new THREE.RingGeometry(0.75, 1.02, 28));
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = res.mat(
      new THREE.MeshBasicMaterial({
        color: PALETTE.BRASS_BRIGHT,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(0, 0.03, doorOffsetZ);
    g.add(ring);

    this.waterfrontEnvGroup.add(g);
    this.waterfrontBuildings.push({
      id: b.id,
      x: b.x,
      z: b.z,
      radius: b.radius,
      ring,
      ringMat,
      lanternMat,
    });
  }

  syncWaterfront(state: WaterfrontState, elapsed: number): void {
    const theme = state.theme ?? 'seville';
    const portName = state.portName ?? '';
    const bSig = state.buildings.map((b) => `${b.id}@${b.x},${b.z}`).join('|');
    const key = `${theme}:${portName}:${state.halfWidth}:${state.halfDepth}:${bSig}`;
    if (key !== this.waterfrontCacheKey) {
      this.waterfrontCacheKey = key;
      this.rebuildWaterfrontEnvironment(state);
      this.waterfrontPlayerInitialized = false;
    }

    // Gentle harbor water shimmer
    if (this.waterfrontWaterTex) {
      this.waterfrontWaterTex.offset.x = (elapsed * 0.035) % 1;
      this.waterfrontWaterTex.offset.y = Math.sin(elapsed * 0.35) * 0.05;
    }

    // Gently rock the anchored Spanish caravel (Seville)
    if (this.waterfrontCaravel) {
      this.waterfrontCaravel.group.position.y = -0.36 + Math.sin(elapsed * 1.9) * 0.09;
      this.waterfrontCaravel.group.rotation.x = Math.sin(elapsed * 1.4) * 0.032;
      this.waterfrontCaravel.group.rotation.z = Math.cos(elapsed * 1.7) * 0.028;
      this.waterfrontCaravel.pennant.rotation.y = Math.sin(elapsed * 4.8) * 0.24;
    }

    // Gently bob the 1890s paddle/funnel steamboat & drift smokestack puffs (Zanzibar)
    if (this.waterfrontSteamboat) {
      const sb = this.waterfrontSteamboat;
      sb.group.position.y = -0.34 + Math.sin(elapsed * 1.75) * 0.08;
      sb.group.rotation.x = Math.sin(elapsed * 1.3) * 0.022;
      sb.group.rotation.z = Math.cos(elapsed * 1.55) * 0.02;
      sb.pennant.rotation.y = Math.sin(elapsed * 4.6) * 0.24;
      for (const puff of sb.puffs) {
        const life = (elapsed * 0.42 + puff.phase) % 1;
        puff.mesh.position.set(
          -0.45 - life * 0.85 + Math.sin(elapsed * 1.8 + puff.phase * 6) * 0.08,
          puff.baseY + life * 1.45,
          Math.cos(elapsed * 1.4 + puff.phase * 5) * 0.06,
        );
        const s = 0.72 + life * 1.35;
        puff.mesh.scale.setScalar(s);
        puff.mat.opacity = Math.sin(life * Math.PI) * 0.48;
      }
    }

    // Gentle tropical breeze sway on Zanzibar palm crowns
    for (let i = 0; i < this.waterfrontPalmCrowns.length; i++) {
      const pc = this.waterfrontPalmCrowns[i];
      pc.crown.rotation.z = Math.sin(elapsed * 1.35 + pc.phase) * 0.055;
      pc.crown.rotation.x = Math.cos(elapsed * 1.1 + pc.phase) * 0.04;
    }

    // Highlight glowing doorway rings & lanterns (brighter for nearbyBuilding)
    for (let i = 0; i < this.waterfrontBuildings.length; i++) {
      const bv = this.waterfrontBuildings[i];
      const isNear = state.nearbyBuilding === bv.id;
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * (isNear ? 5.2 : 2.1) + i * 0.9);
      const scale = isNear ? 1.15 + 0.14 * pulse : 0.96 + 0.06 * pulse;
      bv.ring.scale.set(scale, 1, scale);
      bv.ringMat.color.setHex(isNear ? 0xffe066 : PALETTE.BRASS_BRIGHT);
      bv.ringMat.opacity = isNear ? 0.78 + 0.22 * pulse : 0.32 + 0.18 * pulse;
      if (bv.lanternMat) {
        bv.lanternMat.emissiveIntensity = isNear ? 1.25 + 0.35 * pulse : 0.5 + 0.15 * pulse;
      }
    }

    // Update player articulated explorer (animate stride on click-to-move OR WASD delta)
    const pYaw = -state.playerHeadingRad;
    const pDelta = Math.hypot(state.playerX - this.waterfrontPlayerLastX, state.playerZ - this.waterfrontPlayerLastZ);
    this.waterfrontPlayerLastX = state.playerX;
    this.waterfrontPlayerLastZ = state.playerZ;
    if (!this.waterfrontPlayerInitialized) {
      this.waterfrontPlayerYaw = pYaw;
      this.waterfrontPlayerInitialized = true;
    } else {
      this.waterfrontPlayerYaw += normalizeAngleDelta(this.waterfrontPlayerYaw, pYaw) * 0.25;
    }
    const pMoving = (state.playerTargetX !== null && state.playerTargetZ !== null) || pDelta > 0.004;
    this.waterfrontPlayer.root.position.set(state.playerX, 0, state.playerZ);
    this.waterfrontPlayer.body.rotation.y = this.waterfrontPlayerYaw;
    animateArticulatedCharacter(this.waterfrontPlayer, pMoving, elapsed, 1.0);
    const pRingScale = 1 + 0.07 * Math.sin(elapsed * 3.0);
    this.waterfrontPlayer.ring.scale.set(pRingScale, 1, pRingScale);

    // Waypoint marker
    if (state.playerTargetX !== null && state.playerTargetZ !== null) {
      this.waterfrontWaypoint.group.visible = true;
      this.waterfrontWaypoint.group.position.set(state.playerTargetX, 0, state.playerTargetZ);
      this.waterfrontWaypoint.pin.position.y = 0.52 + Math.sin(elapsed * 4.5) * 0.12;
      this.waterfrontWaypoint.pin.rotation.y = elapsed * 2.4;
      const wpScale = 0.92 + 0.22 * Math.sin(elapsed * 4.2);
      this.waterfrontWaypoint.ring.scale.set(wpScale, 1, wpScale);
    } else {
      this.waterfrontWaypoint.group.visible = false;
    }
  }

  // =========================================================================
  // SHARED RENDER / PICK / RESIZE / DISPOSE
  // =========================================================================

  pickFloorPoint(
    ndcX: number,
    ndcY: number,
    mode: 'village' | 'europe',
  ): { x: number; z: number } | null {
    this.applyCameraForMode(mode);
    this.pointerNdc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.floorPlane, this.pickHit);
    if (!hit) return null;

    const hw = mode === 'village' ? this.villageHalfW : this.waterfrontHalfW;
    const hd = mode === 'village' ? this.villageHalfD : this.waterfrontHalfD;
    const margin = mode === 'village' ? 3.5 : 2.5;
    if (Math.abs(hit.x) > hw + margin || Math.abs(hit.z) > hd + margin) {
      return null;
    }
    return { x: hit.x, z: hit.z };
  }

  render(renderer: THREE.WebGLRenderer, mode: 'village' | 'europe'): void {
    this.applyCameraForMode(mode);
    renderer.render(mode === 'village' ? this.villageScene : this.waterfrontScene, this.camera);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = Math.max(0.1, aspect);
    this.camera.updateProjectionMatrix();
  }

  dispose(): void {
    this.clearVillageEnvironment();
    this.clearVillageAgents();
    for (const ch of this.villagePlayerMap.values()) ch.dispose();
    this.villagePlayerMap.clear();
    this.villageDynamicRes.dispose();
    this.flashPool = [];

    this.clearWaterfrontEnvironment();
    for (const ch of this.waterfrontPlayerMap.values()) ch.dispose();
    this.waterfrontPlayerMap.clear();
    this.waterfrontDynamicRes.dispose();
  }
}
