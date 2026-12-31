import * as THREE from 'three';
import { HEIGHT_PACK_MAX, HEIGHT_PACK_MIN } from './chunkMesh.ts';

export interface OceanTheme {
  deep: number;
  mid: number;
  shallow: number;
  foam: number;
  skyTint: number;
}

export function getOceanThemeForEpisode(episodeId: string): OceanTheme {
  if (episodeId === 'before-the-ice') {
    return {
      deep: 0x0b2538,
      mid: 0x164961,
      shallow: 0x3ea2aa,
      foam: 0xedf8f9,
      skyTint: 0xc2dce6,
    };
  }
  if (episodeId === 'livingstone') {
    return {
      deep: 0x0e2f42,
      mid: 0x1b566a,
      shallow: 0x4caea6,
      foam: 0xf7f1e0,
      skyTint: 0xf0e0bc,
    };
  }
  return {
    deep: 0x0b2c44,
    mid: 0x165a74,
    shallow: 0x40b9b8,
    foam: 0xf9f4e7,
    skyTint: 0xf2e2be,
  };
}

const OCEAN_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uBathymetryMode;
  uniform sampler2D uHeightTex;
  uniform vec2 uWorldSize;
  uniform float uWrapX;
  uniform float uHeightMin;
  uniform float uHeightMax;

  varying vec3 vWorldPos;
  varying float vWaveHeight;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec2 uv = wp.xz / uWorldSize;
    uv.x = uWrapX > 0.5 ? fract(uv.x) : clamp(uv.x, 0.0, 1.0);
    uv.y = clamp(uv.y, 0.0, 1.0);
    float seabedY = mix(uHeightMin, uHeightMax, texture2D(uHeightTex, uv).r);
    float depth = max(0.0, -seabedY);
    float ampScale = smoothstep(0.0, 0.45, depth) * mix(1.0, 0.35, uBathymetryMode);

    float w1 = sin(wp.x * 0.24 + wp.z * 0.11 + uTime * 1.15);
    float w2 = sin(wp.x * -0.16 + wp.z * 0.31 - uTime * 0.92) * 0.65;
    float w3 = cos(wp.x * 0.54 - wp.z * 0.42 + uTime * 1.65) * 0.32;
    float wave = (w1 + w2 + w3) * 0.024 * ampScale;

    wp.y += wave;
    vWorldPos = wp.xyz;
    vWaveHeight = wave;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uBathymetryMode;
  uniform float uFogEnabled;
  uniform sampler2D uHeightTex;
  uniform sampler2D uFogTex;
  uniform sampler2D uParchmentTex;
  uniform float uHasParchment;
  uniform vec2 uWorldSize;
  uniform float uWrapX;
  uniform float uHeightMin;
  uniform float uHeightMax;
  uniform vec3 uDeepColor;
  uniform vec3 uMidColor;
  uniform vec3 uShallowColor;
  uniform vec3 uFoamColor;
  uniform vec3 uSkyTint;
  uniform vec3 uSunDir;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;

  varying vec3 vWorldPos;
  varying float vWaveHeight;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * noise2(p);
      p *= 2.04;
      a *= 0.5;
    }
    return v;
  }

  float caustics(vec2 p, float t) {
    vec2 a = p * 1.9 + vec2(t * 0.28, -t * 0.19);
    vec2 b = p * 2.4 + vec2(-t * 0.23, t * 0.31);
    float c1 = abs(sin(a.x + noise2(a) * 2.8) * cos(a.y + noise2(a + 7.1) * 2.8));
    float c2 = abs(sin(b.x + noise2(b) * 2.6) * cos(b.y + noise2(b + 3.7) * 2.6));
    return pow(clamp(1.0 - min(c1, c2), 0.0, 1.0), 3.0);
  }

  vec2 worldToTexUv(vec2 xz) {
    vec2 uv = xz / uWorldSize;
    uv.x = uWrapX > 0.5 ? fract(uv.x) : clamp(uv.x, 0.0, 1.0);
    uv.y = clamp(uv.y, 0.0, 1.0);
    return uv;
  }

  void main() {
    vec2 p = vWorldPos.xz;
    vec2 uv = worldToTexUv(p);

    float seabedY = mix(uHeightMin, uHeightMax, texture2D(uHeightTex, uv).r);
    float waterDepth = 0.0 - seabedY;
    if (waterDepth < -0.14) {
      discard;
    }

    float depth = max(0.0, waterDepth);

    // Crisp high-frequency multi-octave wavelet normals so water sparkles up close
    float n1 = noise2(p * 0.95 + vec2(uTime * 0.22, -uTime * 0.14));
    float n2 = noise2(p * 2.25 + vec2(-uTime * 0.32, uTime * 0.21));
    float n3 = noise2(p * 4.40 + vec2(uTime * 0.44, uTime * 0.34));

    float eps = 0.12;
    float dHx1 = noise2((p + vec2(eps, 0.0)) * 0.95 + vec2(uTime * 0.22, -uTime * 0.14)) - n1;
    float dHz1 = noise2((p + vec2(0.0, eps)) * 0.95 + vec2(uTime * 0.22, -uTime * 0.14)) - n1;
    float dHx2 = noise2((p + vec2(eps, 0.0)) * 2.25 + vec2(-uTime * 0.32, uTime * 0.21)) - n2;
    float dHz2 = noise2((p + vec2(0.0, eps)) * 2.25 + vec2(-uTime * 0.32, uTime * 0.21)) - n2;
    float dHx3 = noise2((p + vec2(eps * 0.6, 0.0)) * 4.40 + vec2(uTime * 0.44, uTime * 0.34)) - n3;
    float dHz3 = noise2((p + vec2(0.0, eps * 0.6)) * 4.40 + vec2(uTime * 0.44, uTime * 0.34)) - n3;
    vec3 N = normalize(vec3(
      -(dHx1 * 1.0 + dHx2 * 0.65 + dHx3 * 0.35) * 0.85,
      1.0,
      -(dHz1 * 1.0 + dHz2 * 0.65 + dHz3 * 0.35) * 0.85
    ));

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);

    float shallowT = smoothstep(0.0, 0.42, depth);
    float deepT = smoothstep(0.28, 1.12, depth);
    float broad = fbm3(p * 0.05 + vec2(uTime * 0.014, -uTime * 0.008));

    vec3 col = mix(uShallowColor, uMidColor, shallowT);
    col = mix(col, uDeepColor, clamp(deepT * 0.88 + (0.5 - broad) * 0.18, 0.0, 1.0));

    // Faint cartographic ripple bands across open water
    float waveBand = sin(p.y * 0.62 + p.x * 0.19 + n1 * 4.2 - uTime * 0.72) * 0.5 + 0.5;
    col = mix(col, uShallowColor, waveBand * 0.095 * deepT);

    // Subtle dancing underwater caustics strictly in shallow turquoise shallows
    float causticMask = smoothstep(0.01, 0.10, depth) * (1.0 - smoothstep(0.24, 0.48, depth));
    if (causticMask > 0.005) {
      float c = caustics(p * 0.85, uTime);
      col += vec3(0.45, 0.88, 0.84) * c * causticMask * 0.18;
    }

    // Crisp lacy shoreline surf foam crest lines hugging true coastlines
    float surfNoise = fbm3(p * 2.15 - vec2(uTime * 0.14, uTime * 0.10));
    float shorelineEdge = (1.0 - smoothstep(0.0, 0.065, depth)) * smoothstep(-0.025, 0.01, depth);
    float waveRingPhase = sin(depth * 40.0 - uTime * 2.4 + surfNoise * 4.8);
    float surfRings = smoothstep(0.68, 0.94, waveRingPhase) * (1.0 - smoothstep(0.04, 0.16, depth)) * smoothstep(0.005, 0.028, depth);
    float lace = smoothstep(0.36, 0.78, surfNoise);
    float foamAmount = clamp(shorelineEdge * (0.58 + lace * 0.32) + surfRings * 0.44 * (0.5 + lace * 0.45), 0.0, 1.0);

    // Subtle open-ocean whitecap sparkles
    float whitecap = smoothstep(0.89, 0.98, n3 * 0.65 + waveBand * 0.35) * deepT * 0.10;
    foamAmount = clamp(foamAmount + whitecap, 0.0, 1.0);

    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);
    col = mix(col, uSkyTint, fresnel * 0.26);

    float diff = max(dot(N, L), 0.0) * 0.34 + 0.66;
    col *= diff;

    // Crisp sun specular sparkle on wavelet facets
    float spec = pow(max(dot(N, H), 0.0), 86.0);
    col += vec3(1.22, 1.16, 1.00) * spec * 1.18;

    float broadSpec = pow(max(dot(N, H), 0.0), 16.0);
    col += uSkyTint * broadSpec * 0.06;

    col = mix(col, uFoamColor, foamAmount * 0.88);

    float alpha = mix(0.26, 0.95, smoothstep(0.0, 0.68, depth));
    alpha = clamp(max(alpha, foamAmount * 0.94), 0.0, 1.0);
    alpha *= smoothstep(-0.04, 0.02, depth);

    // Glacial -120m Bathymetry Lens mode
    if (uBathymetryMode > 0.01) {
      vec3 abyss = mix(vec3(0.02, 0.09, 0.16), vec3(0.05, 0.26, 0.34), 1.0 - clamp(depth / 1.4, 0.0, 1.0));
      vec2 grid = abs(fract(p / 16.0 - 0.5) - 0.5) / max(fwidth(p / 16.0), vec2(0.001));
      float gLine = 1.0 - min(min(grid.x, grid.y), 1.0);
      float iso = smoothstep(0.41, 0.485, abs(fract(seabedY * 6.5 - uTime * 0.04) - 0.5));
      vec3 bathyCol = abyss;
      bathyCol += vec3(0.10, 0.76, 0.84) * gLine * 0.26;
      bathyCol += vec3(0.26, 0.98, 0.96) * iso * 0.42;
      bathyCol += vec3(0.9, 1.0, 1.0) * spec * 0.28;
      col = mix(col, bathyCol, uBathymetryMode);
      alpha = mix(alpha, max(alpha, 0.88), uBathymetryMode);
    }

    float dist = length(cameraPosition - vWorldPos);
    float distFog = smoothstep(uFogNear, uFogFar, dist);
    col = mix(col, uFogColor, distFog);

    // Seamless antique nautical vellum Fog-of-War identical to terrainShader.ts
    if (uFogEnabled > 0.5) {
      float vis = texture2D(uFogTex, uv).r;
      float cloudN = fbm3(p * 0.22 + vec2(uTime * 0.008, -uTime * 0.005));
      float warpedVis = vis + (cloudN - 0.5) * 0.20;
      float rumorMask = smoothstep(0.08, 0.44, warpedVis) * (1.0 - smoothstep(0.60, 0.90, warpedVis));
      float unchartedMask = 1.0 - smoothstep(0.08, 0.54, warpedVis);

      vec3 fogParch;
      if (uHasParchment > 0.5) {
        fogParch = texture2D(uParchmentTex, p * 0.045).rgb * 0.88;
      } else {
        vec3 parchBase = vec3(0.36, 0.25, 0.12);
        vec3 parchCloud = vec3(0.50, 0.38, 0.20);
        fogParch = mix(parchBase, parchCloud, smoothstep(0.28, 0.80, cloudN));
      }
      fogParch = mix(fogParch, uFogColor, distFog);

      float edgeBand = smoothstep(0.18, 0.42, warpedVis) * (1.0 - smoothstep(0.42, 0.66, warpedVis));
      col = mix(col, col * vec3(0.75, 0.66, 0.50) + vec3(0.04, 0.03, 0.015), rumorMask * 0.58);
      col = mix(col, vec3(0.20, 0.14, 0.08), edgeBand * 0.30);
      col = mix(col, fogParch, unchartedMask);
      alpha = mix(alpha, 1.0, unchartedMask);
    }

    gl_FragColor = vec4(col, alpha);
  }
`;

export function createOceanShaderMaterial(
  theme: OceanTheme,
  fogColor: number,
  fogNear: number,
  fogFar: number,
  heightTex: THREE.Texture | null = null,
  fogTex: THREE.Texture | null = null,
  worldWidth = 256,
  worldHeight = 256,
  wrapX = true,
  parchmentTex: THREE.Texture | null = null,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: OCEAN_VERTEX_SHADER,
    fragmentShader: OCEAN_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uBathymetryMode: { value: 0 },
      uFogEnabled: { value: 1 },
      uHeightTex: { value: heightTex },
      uFogTex: { value: fogTex },
      uParchmentTex: { value: parchmentTex },
      uHasParchment: { value: parchmentTex ? 1 : 0 },
      uWorldSize: { value: new THREE.Vector2(worldWidth, worldHeight) },
      uWrapX: { value: wrapX ? 1 : 0 },
      uHeightMin: { value: HEIGHT_PACK_MIN },
      uHeightMax: { value: HEIGHT_PACK_MAX },
      uDeepColor: { value: new THREE.Color(theme.deep) },
      uMidColor: { value: new THREE.Color(theme.mid) },
      uShallowColor: { value: new THREE.Color(theme.shallow) },
      uFoamColor: { value: new THREE.Color(theme.foam) },
      uSkyTint: { value: new THREE.Color(theme.skyTint) },
      uSunDir: { value: new THREE.Vector3(0.52, 0.74, 0.42).normalize() },
      uFogColor: { value: new THREE.Color(fogColor) },
      uFogNear: { value: fogNear },
      uFogFar: { value: fogFar },
    },
  });
}

export function updateOceanUniforms(
  mat: THREE.ShaderMaterial,
  params: {
    time: number;
    dt: number;
    bathymetryTarget: number;
    fogEnabled?: boolean;
    parchmentTex?: THREE.Texture | null;
    fogColor: THREE.Color;
    fogNear: number;
    fogFar: number;
  },
): void {
  mat.uniforms.uTime.value = params.time;
  const cur = mat.uniforms.uBathymetryMode.value as number;
  const k = 1 - Math.exp(-5.5 * params.dt);
  mat.uniforms.uBathymetryMode.value = cur + (params.bathymetryTarget - cur) * k;
  if (params.fogEnabled !== undefined) {
    mat.uniforms.uFogEnabled.value = params.fogEnabled ? 1 : 0;
  }
  if (params.parchmentTex !== undefined) {
    mat.uniforms.uParchmentTex.value = params.parchmentTex;
    mat.uniforms.uHasParchment.value = params.parchmentTex ? 1 : 0;
  }
  (mat.uniforms.uFogColor.value as THREE.Color).copy(params.fogColor);
  mat.uniforms.uFogNear.value = params.fogNear;
  mat.uniforms.uFogFar.value = params.fogFar;
}
