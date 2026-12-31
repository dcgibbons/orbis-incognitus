import * as THREE from 'three';

export type CharacterEra = 'columbus' | 'livingstone' | 'before-the-ice';

export function normalizeCharacterEra(episodeId: string): CharacterEra {
  if (episodeId === 'livingstone') return 'livingstone';
  if (episodeId === 'before-the-ice') return 'before-the-ice';
  return 'columbus';
}

/**
 * Builds a smoothly curved lofted ship hull in XZ with +X forward (bow) and +Y up.
 * Uses a tapered plan-view Shape with rounded stern and flared pointed bow + bevelled sheer.
 */
export function createLoftedHullGeometry(opts: {
  length: number;
  beam: number;
  depth: number;
  sternWidth: number;
  bowSharpness: number;
  bevelThickness?: number;
  bevelSize?: number;
}): THREE.BufferGeometry {
  const halfL = opts.length * 0.5;
  const halfB = opts.beam * 0.5;
  const halfStern = halfB * opts.sternWidth;
  const shape = new THREE.Shape();

  shape.moveTo(-halfL, -halfStern * 0.85);
  shape.quadraticCurveTo(-halfL * 1.04, 0, -halfL, halfStern * 0.85);
  shape.bezierCurveTo(
    -halfL * 0.45, halfB * 1.08,
    halfL * 0.25, halfB * 1.04,
    halfL * (1.0 - opts.bowSharpness * 0.15), halfB * 0.34,
  );
  shape.quadraticCurveTo(halfL * 1.04, halfB * 0.08, halfL * 1.08, 0);
  shape.quadraticCurveTo(
    halfL * 1.04, -halfB * 0.08,
    halfL * (1.0 - opts.bowSharpness * 0.15), -halfB * 0.34,
  );
  shape.bezierCurveTo(
    halfL * 0.25, -halfB * 1.04,
    -halfL * 0.45, -halfB * 1.08,
    -halfL, -halfStern * 0.85,
  );

  const bt = opts.bevelThickness ?? opts.depth * 0.28;
  const bs = opts.bevelSize ?? opts.beam * 0.08;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, opts.depth - bt),
    bevelEnabled: true,
    bevelThickness: bt,
    bevelSize: bs,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/** Creates a gently billowing curved square sail with outward camber along +X. */
export function createBillowingSailGeometry(
  width: number,
  height: number,
  camber: number,
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, height, 6, 6);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const nx = x / (width * 0.5);
    const ny = y / (height * 0.5);
    const bulge = Math.cos(nx * Math.PI * 0.46) * Math.cos(ny * Math.PI * 0.48) * camber;
    pos.setZ(i, bulge);
  }
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(12, 14, 18, 0.52)');
    g.addColorStop(0.55, 'rgba(12, 14, 18, 0.22)');
    g.addColorStop(1, 'rgba(12, 14, 18, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface ArticulatedCharacter {
  root: THREE.Group;
  body: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  pennant: THREE.Mesh | null;
  shadow: THREE.Mesh;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  dispose: () => void;
}

/**
 * Builds a modern articulated 3D explorer character (zero chess-piece disc or cone skirt).
 * Forward direction is local +X, standing feet at y = 0.
 */
export function buildArticulatedExplorer(
  era: CharacterEra,
  opts?: { showOverworldPennant?: boolean; scale?: number; isCompanion?: boolean },
): ArticulatedCharacter {
  const showPennant = Boolean(opts?.showOverworldPennant);
  const scale = opts?.scale ?? 1.0;
  const isCompanion = Boolean(opts?.isCompanion);

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };

  const root = new THREE.Group();
  const body = new THREE.Group();
  body.scale.setScalar(scale);
  root.add(body);

  // Era-specific material palettes
  const jacketColor = isCompanion
    ? 0x6f5841
    : era === 'columbus'
      ? 0x8f2422
      : era === 'livingstone'
        ? 0xb69c6d
        : 0x2c4052;
  const pantsColor = isCompanion
    ? 0x4b4238
    : era === 'columbus'
      ? 0x3b2c25
      : era === 'livingstone'
        ? 0x5c5c3e
        : 0x2d333b;
  const bootColor = era === 'columbus' ? 0x3e2414 : 0x35251a;
  const collarColor = era === 'before-the-ice' ? 0xe6dfd0 : era === 'columbus' ? 0xefe7d6 : 0x9e8458;

  const skinMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe3b891, roughness: 0.78 }));
  const hairMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x3f2a1d, roughness: 0.86 }));
  const jacketMat = trackMat(new THREE.MeshStandardMaterial({ color: jacketColor, roughness: 0.72 }));
  const pantsMat = trackMat(new THREE.MeshStandardMaterial({ color: pantsColor, roughness: 0.82 }));
  const bootMat = trackMat(new THREE.MeshStandardMaterial({ color: bootColor, roughness: 0.56 }));
  const collarMat = trackMat(new THREE.MeshStandardMaterial({ color: collarColor, roughness: 0.75 }));
  const leatherMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x5d3921, roughness: 0.65 }));
  const steelMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x98a2ab, roughness: 0.30, metalness: 0.82 }));
  const brassMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xdba848, roughness: 0.25, metalness: 0.88 }));
  const lanternGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe8a0,
      emissive: 0xffb336,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    }),
  );

  // Two articulated legs with boots (pivoted at hip y = 0.42)
  const buildLeg = (side: number): THREE.Group => {
    const legPivot = new THREE.Group();
    legPivot.position.set(0, 0.42, side * 0.11);
    const thigh = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.068, 0.16, 4, 8)), pantsMat);
    thigh.position.set(0, -0.14, 0);
    thigh.castShadow = true;
    const boot = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.062, 0.072, 0.16, 8)), bootMat);
    boot.position.set(0, -0.32, 0);
    boot.castShadow = true;
    const foot = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.075, 0.11)), bootMat);
    foot.position.set(0.04, -0.38, 0);
    foot.castShadow = true;
    legPivot.add(thigh, boot, foot);
    return legPivot;
  };
  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);
  body.add(leftLeg, rightLeg);

  // Pelvis / belt & sculpted tapered torso jacket
  const pelvis = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.22, 0.12, 0.30)), pantsMat);
  pelvis.position.set(0, 0.45, 0);
  const belt = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.25, 0.055, 0.33)), leatherMat);
  belt.position.set(0, 0.49, 0);
  const buckle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.04, 0.062, 0.08)), brassMat);
  buckle.position.set(0.125, 0.49, 0);
  body.add(pelvis, belt, buckle);

  // Slightly flared coat skirt hem for trenchcoat/doublet silhouette (still clearly over 2 legs)
  if (!isCompanion && (era === 'before-the-ice' || era === 'columbus')) {
    const hem = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.15, 0.19, 0.14, 10)), jacketMat);
    hem.scale.set(0.76, 1, 1.05);
    hem.position.set(0, 0.42, 0);
    hem.castShadow = true;
    body.add(hem);
  }

  const torso = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.18, 0.14, 0.38, 12)), jacketMat);
  torso.scale.set(0.76, 1, 1.08);
  torso.position.set(0, 0.69, 0);
  torso.castShadow = true;
  body.add(torso);

  // Collar / shearling trim / Renaissance breastplate
  const collar = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.11, 0.032, 6, 12)), collarMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, 0.87, 0);
  body.add(collar);

  if (!isCompanion && era === 'columbus') {
    const cuirass = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.16, 0.135, 0.24, 10)), steelMat);
    cuirass.scale.set(0.82, 1, 1.06);
    cuirass.position.set(0.015, 0.72, 0);
    body.add(cuirass);
  } else if (!isCompanion && era === 'livingstone') {
    const sash = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.34, 0.06)), leatherMat);
    sash.rotation.x = 0.56;
    sash.position.set(0.02, 0.68, 0);
    body.add(sash);
  }

  // Backpack / field satchel / wooden crate on porter
  if (isCompanion) {
    const crate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.20, 0.22, 0.26)), leatherMat);
    crate.position.set(-0.18, 0.72, 0);
    crate.castShadow = true;
    const strap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.22, 0.04, 0.28)), brassMat);
    strap.position.set(-0.18, 0.72, 0);
    body.add(crate, strap);
  } else {
    const pack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.24, 0.24)), leatherMat);
    pack.position.set(-0.16, 0.68, 0);
    pack.castShadow = true;
    const bedroll = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 0.28, 8)), collarMat);
    bedroll.rotation.x = Math.PI / 2;
    bedroll.position.set(-0.16, 0.83, 0);
    bedroll.castShadow = true;
    body.add(pack, bedroll);
  }

  // Two articulated arms (pivoted at shoulders y = 0.82)
  const buildArm = (side: number): THREE.Group => {
    const armPivot = new THREE.Group();
    armPivot.position.set(0, 0.82, side * 0.22);
    const pauldron = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.068, 8, 6)),
      !isCompanion && era === 'columbus' ? steelMat : jacketMat,
    );
    const sleeve = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.052, 0.20, 4, 8)), jacketMat);
    sleeve.position.set(0, -0.15, 0);
    sleeve.castShadow = true;
    const hand = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.048, 8, 6)), skinMat);
    hand.position.set(0, -0.29, 0);
    armPivot.add(pauldron, sleeve, hand);
    return armPivot;
  };
  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);
  body.add(leftArm, rightArm);

  // Hand-held prop on right arm for strong modern adventure silhouette
  if (!isCompanion) {
    if (era === 'before-the-ice') {
      const handle = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.012, 0.012, 0.08, 6)), brassMat);
      handle.position.set(0.06, -0.30, 0);
      const bulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.048, 8, 6)), lanternGlowMat);
      bulb.position.set(0.08, -0.35, 0);
      rightArm.add(handle, bulb);
    } else if (era === 'livingstone') {
      const cane = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.015, 0.013, 0.56, 6)), leatherMat);
      cane.position.set(0.07, -0.40, 0);
      cane.rotation.z = -0.14;
      const knob = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.025, 6, 6)), brassMat);
      knob.position.set(0.03, -0.12, 0);
      rightArm.add(cane, knob);
    } else if (era === 'columbus') {
      const hilt = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.025, 0.03, 0.10)), brassMat);
      hilt.position.set(0.06, -0.29, 0);
      const blade = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.022, 0.018)), steelMat);
      blade.position.set(0.20, -0.29, 0);
      rightArm.add(hilt, blade);
    }
  }

  // Neck, sculpted head & hair
  const neck = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.055, 0.065, 0.09, 8)), skinMat);
  neck.position.set(0, 0.91, 0);
  const head = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.125, 14, 12)), skinMat);
  head.position.set(0, 1.03, 0);
  head.castShadow = true;
  const hair = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.128, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55)),
    hairMat,
  );
  hair.rotation.z = 0.25;
  hair.position.set(-0.01, 1.04, 0);
  body.add(neck, head, hair);

  // Era-specific iconic headgear
  if (!isCompanion) {
    if (era === 'columbus') {
      const brim = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.175, 0.185, 0.03, 12)), steelMat);
      brim.scale.set(1.22, 1, 0.92);
      brim.position.set(0, 1.11, 0);
      const helm = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(0.132, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56)),
        steelMat,
      );
      helm.position.set(0, 1.11, 0);
      const crest = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.20, 0.085, 0.032)), steelMat);
      crest.position.set(0, 1.22, 0);
      body.add(brim, helm, crest);
    } else if (era === 'livingstone') {
      const pithMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe6d9b8, roughness: 0.78 }));
      const brim = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.185, 0.21, 0.036, 14)), pithMat);
      brim.scale.set(1.16, 1, 1.0);
      brim.position.set(0, 1.11, 0);
      const dome = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(0.138, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58)),
        pithMat,
      );
      dome.position.set(0, 1.12, 0);
      const band = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.139, 0.142, 0.036, 12)), leatherMat);
      band.position.set(0, 1.135, 0);
      body.add(brim, dome, band);
    } else {
      const hatMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x3b352f, roughness: 0.76 }));
      const brim = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.185, 0.19, 0.025, 14)), hatMat);
      brim.scale.set(1.14, 1, 0.98);
      brim.position.set(0, 1.11, 0);
      const crown = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.11, 0.13, 0.11, 12)), hatMat);
      crown.position.set(0, 1.16, 0);
      const band = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.129, 0.131, 0.028, 12)), brassMat);
      band.position.set(0, 1.13, 0);
      // Brass aviator goggles perched on brim
      for (const gz of [-0.045, 0.045]) {
        const gog = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.03, 10)), brassMat);
        gog.rotation.z = Math.PI / 2;
        gog.position.set(0.12, 1.14, gz);
        body.add(gog);
      }
      body.add(brim, crown, band);
    }
  } else {
    const cap = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.11, 0.125, 0.07, 10)), collarMat);
    cap.position.set(0, 1.12, 0);
    body.add(cap);
  }

  // Optional slender overworld expedition pennant lance for map legibility
  let pennant: THREE.Mesh | null = null;
  if (showPennant) {
    const flagColor = era === 'before-the-ice' ? 0x2d8a8a : era === 'livingstone' ? 0xd99b26 : 0xb83c2f;
    const flagMat = trackMat(
      new THREE.MeshStandardMaterial({ color: flagColor, roughness: 0.65, side: THREE.DoubleSide }),
    );
    const pole = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.018, 0.022, 1.48, 6)), leatherMat);
    pole.position.set(-0.22, 0.86, -0.22);
    pole.castShadow = true;
    const finial = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.045, 0)), brassMat);
    finial.position.set(-0.22, 1.62, -0.22);
    const penGeo = trackGeo(new THREE.PlaneGeometry(0.42, 0.19, 3, 1));
    penGeo.translate(-0.21, 0, 0);
    pennant = new THREE.Mesh(penGeo, flagMat);
    pennant.position.set(-0.22, 1.45, -0.22);
    body.add(pole, finial, pennant);
  }

  // Soft ground contact shadow decal (no solid brass chess coaster)
  const shadowTex = createContactShadowTexture();
  texs.push(shadowTex);
  const shadowGeo = trackGeo(new THREE.PlaneGeometry(0.95 * scale, 0.95 * scale));
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }),
  );
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.position.y = 0.015;
  shadow.renderOrder = 3;
  root.add(shadow);

  // Delicate translucent selection ring
  const ringGeo = trackGeo(new THREE.RingGeometry(0.40 * scale, 0.48 * scale, 32));
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xe6be63,
      transparent: true,
      opacity: isCompanion ? 0.0 : 0.56,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.025;
  ring.renderOrder = 4;
  root.add(ring);

  return {
    root,
    body,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    pennant,
    shadow,
    ring,
    ringMat,
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      for (const t of texs) t.dispose();
    },
  };
}

/** Smooth alternating walking stride & subtle idle breathing for articulated characters. */
export function animateArticulatedCharacter(
  char: Pick<ArticulatedCharacter, 'body' | 'leftLeg' | 'rightLeg' | 'leftArm' | 'rightArm' | 'pennant'>,
  isMoving: boolean,
  elapsed: number,
  speedMult = 1.0,
): void {
  if (isMoving) {
    const phase = elapsed * 9.2 * speedMult;
    const stride = Math.sin(phase) * 0.56;
    char.leftLeg.rotation.z = stride;
    char.rightLeg.rotation.z = -stride;
    char.leftArm.rotation.z = -stride * 0.72;
    char.rightArm.rotation.z = stride * 0.58;
    char.body.position.y = Math.abs(Math.sin(phase)) * 0.055;
  } else {
    const breathe = Math.sin(elapsed * 2.4) * 0.015;
    char.leftLeg.rotation.z *= 0.78;
    char.rightLeg.rotation.z *= 0.78;
    char.leftArm.rotation.z = -0.05 + breathe;
    char.rightArm.rotation.z = 0.05 - breathe;
    char.body.position.y = breathe * 0.6;
  }
  if (char.pennant) {
    char.pennant.rotation.y = Math.sin(elapsed * (isMoving ? 6.8 : 4.2)) * 0.22;
  }
}

export interface ArticulatedVillager {
  group: THREE.Group;
  body: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  spear: THREE.Object3D | null;
}

/**
 * Builds an articulated village NPC (villager / warrior / chief) with two striding legs,
 * sculpted tunic/mantle, and two arms — zero chess-piece cones.
 */
export function buildArticulatedVillager(
  kind: 'villager' | 'warrior' | 'chief',
  cultureColorHex: number,
  skinMat: THREE.MeshStandardMaterial,
): ArticulatedVillager {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const isChief = kind === 'chief';
  const isWarrior = kind === 'warrior';
  const scale = isChief ? 1.18 : isWarrior ? 1.03 : 0.94;
  body.scale.setScalar(scale);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: isChief ? 0xf2c54b : isWarrior ? 0x9b452d : cultureColorHex,
    roughness: isChief ? 0.42 : 0.76,
    metalness: isChief ? 0.35 : 0.06,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: isChief ? 0xd93f2b : isWarrior ? 0xede0be : 0xd9c298,
    roughness: 0.72,
  });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x5c3e26, roughness: 0.85 });

  const makeLeg = (side: number): THREE.Group => {
    const p = new THREE.Group();
    p.position.set(0, 0.38, side * 0.095);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.22, 4, 8), skinMat);
    leg.position.y = -0.17;
    leg.castShadow = true;
    const sandal = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.05, 0.095), woodMat);
    sandal.position.set(0.03, -0.35, 0);
    p.add(leg, sandal);
    return p;
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);
  body.add(leftLeg, rightLeg);

  const waist = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.14, 0.28), accentMat);
  waist.position.y = 0.44;
  waist.castShadow = true;
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.13, 0.35, 10), bodyMat);
  torso.scale.set(0.75, 1, 1.08);
  torso.position.y = 0.66;
  torso.castShadow = true;
  body.add(waist, torso);

  const makeArm = (side: number): THREE.Group => {
    const p = new THREE.Group();
    p.position.set(0, 0.78, side * 0.20);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.20, 4, 8), skinMat);
    arm.position.y = -0.14;
    arm.castShadow = true;
    p.add(arm);
    return p;
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);
  body.add(leftArm, rightArm);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.125, 12, 10), skinMat);
  head.position.y = 0.99;
  head.castShadow = true;
  body.add(head);

  let spear: THREE.Object3D | null = null;
  if (isChief) {
    const mantle = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.045, 6, 12), accentMat);
    mantle.rotation.x = Math.PI / 2;
    mantle.position.y = 0.82;
    body.add(mantle);

    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.13, 0.10, 10), bodyMat);
    crown.position.y = 1.11;
    body.add(crown);
    for (let i = -2; i <= 2; i++) {
      const feather = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.30, 0.024), accentMat);
      feather.position.set(i * 0.06, 1.24, -0.04);
      feather.rotation.z = -i * 0.22;
      body.add(feather);
    }
    const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 1.18, 6), bodyMat);
    staff.position.set(0.06, -0.08, 0.04);
    rightArm.add(staff);
  } else if (isWarrior) {
    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.18, 0.20), accentMat);
    crest.position.y = 1.13;
    body.add(crest);

    const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.036, 12), accentMat);
    shield.rotation.z = Math.PI / 2;
    shield.position.set(0.04, -0.18, -0.08);
    leftArm.add(shield);

    const spearGroup = new THREE.Group();
    spearGroup.position.set(0.04, -0.16, 0.04);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.020, 1.12, 6), woodMat);
    shaft.position.y = 0.20;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.16, 4), bodyMat);
    tip.position.y = 0.82;
    spearGroup.add(shaft, tip);
    spearGroup.rotation.x = 0.18;
    rightArm.add(spearGroup);
    spear = spearGroup;
  } else {
    const headband = new THREE.Mesh(new THREE.CylinderGeometry(0.128, 0.128, 0.038, 12), accentMat);
    headband.position.y = 1.07;
    body.add(headband);
  }

  const ringGeo = new THREE.RingGeometry(0.32, 0.42, 24);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: isChief ? 0xf5cb5c : cultureColorHex,
    transparent: true,
    opacity: isChief ? 0.72 : 0.34,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.022;
  group.add(ring);

  return { group, body, leftLeg, rightLeg, leftArm, rightArm, bodyMat, accentMat, ring, ringMat, spear };
}
