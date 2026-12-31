import * as THREE from 'three';

export interface TerrainUniforms {
  uTime: { value: number };
  uFogEnabled: { value: number };
  uBathymetryMode: { value: number };
  uFogTex: { value: THREE.Texture | null };
  uWorldSize: { value: THREE.Vector2 };
  uWrapX: { value: number };
  uMeadowTex: { value: THREE.Texture | null };
  uCliffTex: { value: THREE.Texture | null };
  uSandTex: { value: THREE.Texture | null };
  uParchmentTex: { value: THREE.Texture | null };
  uHasTextures: { value: number };
}

/**
 * High-res painterly PBR terrain material enhanced via onBeforeCompile with:
 * - World-space dual-scale anti-tiling meadow, stratified cliff, and rippled sand albedo textures
 * - Seasonal vertex color tinting preserving latitude & seasonal shifts
 * - Delicate cartographic elevation ink contour lines (Civ VI × Pentiment style)
 * - Wet glossy coastal sand shoreline & alpine snow caps
 * - Glacial -120m bathymetry contour glow on submerged shelves
 * - Seamless antique vellum parchment Fog-of-War using real painted parchment texture
 */
export function createTerrainMaterial(
  bumpTex: THREE.Texture,
  fogTex: THREE.Texture | null = null,
): THREE.MeshStandardMaterial {
  const uniforms: TerrainUniforms = {
    uTime: { value: 0 },
    uFogEnabled: { value: 1 },
    uBathymetryMode: { value: 0 },
    uFogTex: { value: fogTex },
    uWorldSize: { value: new THREE.Vector2(256, 256) },
    uWrapX: { value: 1 },
    uMeadowTex: { value: null },
    uCliffTex: { value: null },
    uSandTex: { value: null },
    uParchmentTex: { value: null },
    uHasTextures: { value: 0 },
  };

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: false,
    roughness: 0.88,
    metalness: 0.03,
    bumpMap: bumpTex,
    bumpScale: 0.055,
  });

  mat.userData.terrainUniforms = uniforms;
  mat.customProgramCacheKey = () => 'orbis-terrain-pbr-v3';

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;
        `,
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uTime;
        uniform float uFogEnabled;
        uniform float uBathymetryMode;
        uniform sampler2D uFogTex;
        uniform vec2 uWorldSize;
        uniform float uWrapX;
        uniform sampler2D uMeadowTex;
        uniform sampler2D uCliffTex;
        uniform sampler2D uSandTex;
        uniform sampler2D uParchmentTex;
        uniform float uHasTextures;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;

        float trHash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.53);
          return fract(p.x * p.y);
        }

        float trNoise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = trHash21(i);
          float b = trHash21(i + vec2(1.0, 0.0));
          float c = trHash21(i + vec2(0.0, 1.0));
          float d = trHash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        float trFbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 3; i++) {
            v += a * trNoise2(p);
            p *= 2.03;
            a *= 0.5;
          }
          return v;
        }

        // Dual-scale anti-tiling sample so painterly textures never show grid repetition
        vec3 sampleAntiTile(sampler2D tex, vec2 uv) {
          vec3 a = texture2D(tex, uv).rgb;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          vec3 b = texture2D(tex, (rot * uv) * 0.43 + vec2(0.37, 0.19)).rgb;
          return mix(a, b, 0.36);
        }
        `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        vec2 tWP = vTerrainWorldPos.xz;
        float tY = vTerrainWorldPos.y;
        float tSlope = 1.0 - clamp(vTerrainWorldNormal.y, 0.0, 1.0);
        float tGrain = trFbm(tWP * 0.65);

        // Apply crisp painted meadow PBR texture modulated by seasonal biome vertex color
        vec3 baseTint = diffuseColor.rgb;
        if (uHasTextures > 0.5) {
          vec3 meadowSample = sampleAntiTile(uMeadowTex, tWP * 0.18);
          float meadowLuma = dot(meadowSample, vec3(0.299, 0.587, 0.114));
          // Blend rich painted texture micro-detail while keeping seasonal biome hues faithful
          vec3 paintedLand = mix(baseTint * (0.62 + meadowSample * 0.95), baseTint * (0.72 + meadowLuma * 0.72), 0.25);
          diffuseColor.rgb = paintedLand;
        } else {
          diffuseColor.rgb *= (0.90 + tGrain * 0.20);
        }

        // Coastal wet seabed sand & warm dry beach rim with painted sand texture
        float drySand = (1.0 - smoothstep(0.04, 0.25, tY)) * smoothstep(-0.35, 0.02, tY) * (1.0 - smoothstep(0.18, 0.44, tSlope));
        float wetSand = (1.0 - smoothstep(-0.08, 0.08, tY)) * smoothstep(-0.52, -0.05, tY);
        vec3 drySandCol = uHasTextures > 0.5
          ? sampleAntiTile(uSandTex, tWP * 0.24) * vec3(0.95, 0.88, 0.72)
          : vec3(0.46, 0.34, 0.17);
        vec3 wetSandCol = drySandCol * vec3(0.42, 0.38, 0.32);
        diffuseColor.rgb = mix(diffuseColor.rgb, drySandCol, drySand * 0.78);
        diffuseColor.rgb = mix(diffuseColor.rgb, wetSandCol, wetSand * 0.62);

        // Stratified alpine rock cliffs on steep slopes (triplanar-style wall blend)
        float cliffMask = smoothstep(0.16, 0.42, tSlope) * smoothstep(0.04, 0.32, tY);
        if (cliffMask > 0.01) {
          vec3 rockCol;
          if (uHasTextures > 0.5) {
            vec2 sideUv = vec2(tWP.x * 0.18 + tWP.y * 0.18, tY * 0.55);
            vec3 cTop = sampleAntiTile(uCliffTex, tWP * 0.22);
            vec3 cSide = sampleAntiTile(uCliffTex, sideUv);
            rockCol = mix(cTop, cSide, 0.58) * 0.82;
          } else {
            float strata = sin(tY * 14.5 + tGrain * 3.6) * 0.5 + 0.5;
            rockCol = mix(vec3(0.08, 0.065, 0.055), vec3(0.22, 0.16, 0.10), strata * 0.72);
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, rockCol, cliffMask * 0.90);
        }

        // Alpine snow caps favoring high ridges & flatter slopes
        float snowLine = 1.62 + (tGrain - 0.5) * 0.32 + tSlope * 0.72;
        float snowMask = smoothstep(snowLine - 0.20, snowLine + 0.24, tY) * (1.0 - smoothstep(0.44, 0.70, tSlope));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.75, 0.80), snowMask * 0.92);

        // Crisp delicate cartographic elevation ink contour lines (Civ VI × Pentiment style)
        if (tY > 0.18 && uBathymetryMode < 0.5) {
          float contourDist = abs(fract(tY * 3.5) - 0.5);
          float fw = max(fwidth(tY * 3.5), 0.012);
          float contourInk = 1.0 - smoothstep(0.44 - fw, 0.495, contourDist);
          float inkFade = smoothstep(0.22, 0.55, tY) * (1.0 - snowMask * 0.65);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.52, contourInk * 0.32 * inkFade);
        }

        // Glacial -120m bathymetry shelf accent
        if (uBathymetryMode > 0.01 && tY < 0.32) {
          float shelfMask = smoothstep(0.32, 0.14, tY) * uBathymetryMode;
          float iso = smoothstep(0.42, 0.49, abs(fract(tY * 9.0) - 0.5));
          vec3 shelfCol = mix(vec3(0.08, 0.38, 0.44), vec3(0.28, 0.78, 0.80), iso * 0.65 + 0.2);
          diffuseColor.rgb = mix(diffuseColor.rgb, shelfCol, shelfMask * 0.82);
        }
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        #include <roughnessmap_fragment>
        float wetGloss = (1.0 - smoothstep(-0.08, 0.10, vTerrainWorldPos.y)) * smoothstep(-0.45, -0.02, vTerrainWorldPos.y);
        roughnessFactor = mix(roughnessFactor, 0.30, wetGloss * 0.75);
        `,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        if (uFogEnabled > 0.5) {
          vec2 fogUv = vTerrainWorldPos.xz / uWorldSize;
          fogUv.x = uWrapX > 0.5 ? fract(fogUv.x) : clamp(fogUv.x, 0.0, 1.0);
          fogUv.y = clamp(fogUv.y, 0.0, 1.0);
          float vis = texture2D(uFogTex, fogUv).r;
          float cloudN = trFbm(vTerrainWorldPos.xz * 0.22 + vec2(uTime * 0.008, -uTime * 0.005));
          float warpedVis = vis + (cloudN - 0.5) * 0.20;
          float rumorMask = smoothstep(0.08, 0.44, warpedVis) * (1.0 - smoothstep(0.60, 0.90, warpedVis));
          float unchartedMask = 1.0 - smoothstep(0.08, 0.54, warpedVis);

          vec3 fogCol;
          if (uHasTextures > 0.5) {
            fogCol = texture2D(uParchmentTex, vTerrainWorldPos.xz * 0.045).rgb * 0.88;
          } else {
            vec3 parchBase = vec3(0.36, 0.25, 0.12);
            vec3 parchCloud = vec3(0.50, 0.38, 0.20);
            fogCol = mix(parchBase, parchCloud, smoothstep(0.28, 0.80, cloudN));
          }

          // Subtle hand-inked watercolor frontier ring where explored map meets uncharted vellum
          float edgeBand = smoothstep(0.18, 0.42, warpedVis) * (1.0 - smoothstep(0.42, 0.66, warpedVis));
          outgoingLight = mix(outgoingLight, outgoingLight * vec3(0.75, 0.66, 0.50) + vec3(0.04, 0.03, 0.015), rumorMask * 0.58);
          outgoingLight = mix(outgoingLight, vec3(0.20, 0.14, 0.08), edgeBand * 0.30);
          outgoingLight = mix(outgoingLight, fogCol, unchartedMask);
        }
        #include <opaque_fragment>
        `,
      );
  };

  return mat;
}

export function updateTerrainUniforms(
  mat: THREE.MeshStandardMaterial,
  params: {
    time?: number;
    fogEnabled?: boolean;
    bathymetryMode?: number;
    fogTex?: THREE.Texture | null;
    worldWidth?: number;
    worldHeight?: number;
    wrapX?: boolean;
    meadowTex?: THREE.Texture | null;
    cliffTex?: THREE.Texture | null;
    sandTex?: THREE.Texture | null;
    parchmentTex?: THREE.Texture | null;
    hasTextures?: boolean;
  },
): void {
  const u = mat.userData.terrainUniforms as TerrainUniforms | undefined;
  if (!u) return;
  if (params.time !== undefined) u.uTime.value = params.time;
  if (params.fogEnabled !== undefined) u.uFogEnabled.value = params.fogEnabled ? 1 : 0;
  if (params.bathymetryMode !== undefined) u.uBathymetryMode.value = params.bathymetryMode;
  if (params.fogTex !== undefined) u.uFogTex.value = params.fogTex;
  if (params.worldWidth !== undefined && params.worldHeight !== undefined) {
    u.uWorldSize.value.set(params.worldWidth, params.worldHeight);
  }
  if (params.wrapX !== undefined) u.uWrapX.value = params.wrapX ? 1 : 0;
  if (params.meadowTex !== undefined) u.uMeadowTex.value = params.meadowTex;
  if (params.cliffTex !== undefined) u.uCliffTex.value = params.cliffTex;
  if (params.sandTex !== undefined) u.uSandTex.value = params.sandTex;
  if (params.parchmentTex !== undefined) u.uParchmentTex.value = params.parchmentTex;
  if (params.hasTextures !== undefined) u.uHasTextures.value = params.hasTextures ? 1 : 0;
}
