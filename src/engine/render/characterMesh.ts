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
