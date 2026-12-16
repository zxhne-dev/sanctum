import { softShader, LIGHT_SCALE } from '../effectIntensity';
import * as THREE from 'three';
import {
  EXPLOSIVE_PALETTES,
  SIMPLEX_NOISE_3D_GLSL,
  type ExplosiveStyle,
} from './explosiveTypes';

const MAX_BLASTS = 24;
const MAX_BLAST_LIGHTS = 8;

interface BlastSlot {
  active: boolean;
  shockwaveOnly: boolean;
  age: number;
  duration: number;
  craterDuration: number;
  maxRadius: number;
  seed: number;
  position: THREE.Vector3;

  // 1. Oślepiający błysk początkowy
  flashMesh: THREE.Mesh;
  flashMat: THREE.ShaderMaterial;

  // 2. Główna kula ognia przechodząca w kłębiasty dym
  fireballMesh: THREE.Mesh;
  fireballMat: THREE.ShaderMaterial;

  // 3. Asymetryczne boczne pióropusze ognia i dymu
  subLobe1: THREE.Mesh;
  subLobe2: THREE.Mesh;
  subDir1: THREE.Vector3;
  subDir2: THREE.Vector3;

  // 4. Naddźwiękowa fala uderzeniowa + przyziemny pierścień pyłu
  shockwaveMesh: THREE.Mesh;
  shockwaveMat: THREE.ShaderMaterial;
  dustWaveMesh: THREE.Mesh;
  dustWaveMat: THREE.ShaderMaterial;

  // 5. Pionowa korona / filar ognia
  pillarMesh: THREE.Mesh;
  pillarMat: THREE.ShaderMaterial;

  // 6. Podwójna flara anamorficzna
  flareMesh: THREE.Mesh;
  flareMat: THREE.ShaderMaterial;

  // 7. Wypalony krater z stygnącymi szczelinami magmy na posadzce
  craterMesh: THREE.Mesh;
  craterMat: THREE.ShaderMaterial;

  light: THREE.PointLight | null;
  baseLightIntensity: number;
}

export class DetonationBlastPool {
  private readonly scene: THREE.Scene;
  private readonly slots: BlastSlot[] = [];
  private readonly lightPool: THREE.PointLight[] = [];

  private readonly sharedSphereGeo: THREE.SphereGeometry;
  private readonly sharedLowSphereGeo: THREE.SphereGeometry;
  private readonly sharedRingGeo: THREE.RingGeometry;
  private readonly sharedDustRingGeo: THREE.RingGeometry;
  private readonly sharedPillarGeo: THREE.CylinderGeometry;
  private readonly sharedQuadGeo: THREE.PlaneGeometry;
  private readonly sharedCraterGeo: THREE.PlaneGeometry;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.sharedSphereGeo = new THREE.SphereGeometry(1, 44, 32);
    this.sharedLowSphereGeo = new THREE.SphereGeometry(1, 28, 20);
    this.sharedRingGeo = new THREE.RingGeometry(0.66, 1.0, 56);
    this.sharedRingGeo.rotateX(-Math.PI / 2);
    this.sharedDustRingGeo = new THREE.RingGeometry(0.42, 1.0, 48);
    this.sharedDustRingGeo.rotateX(-Math.PI / 2);
    this.sharedPillarGeo = new THREE.CylinderGeometry(0.42, 0.92, 1.85, 32, 4, true);
    this.sharedPillarGeo.translate(0, 0.925, 0);
    this.sharedQuadGeo = new THREE.PlaneGeometry(1, 1);
    this.sharedCraterGeo = new THREE.PlaneGeometry(1, 1);
    this.sharedCraterGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < MAX_BLAST_LIGHTS; i++) {
      const light = new THREE.PointLight(0xff8822, 0, 24, 1.7);
      light.userData.busy = false;
      light.intensity = 0;
      this.scene.add(light);
      this.lightPool.push(light);
    }

    for (let i = 0; i < MAX_BLASTS; i++) {
      const flashMat = this.createFlashDomeMaterial();
      const flashMesh = new THREE.Mesh(this.sharedLowSphereGeo, flashMat);
      flashMesh.visible = false;
      this.scene.add(flashMesh);

      const fireballMat = this.createFireballMaterial();
      const fireballMesh = new THREE.Mesh(this.sharedSphereGeo, fireballMat);
      fireballMesh.visible = false;
      this.scene.add(fireballMesh);

      const subLobe1 = new THREE.Mesh(this.sharedLowSphereGeo, fireballMat);
      subLobe1.visible = false;
      this.scene.add(subLobe1);

      const subLobe2 = new THREE.Mesh(this.sharedLowSphereGeo, fireballMat);
      subLobe2.visible = false;
      this.scene.add(subLobe2);

      const shockwaveMat = this.createShockwaveMaterial();
      const shockwaveMesh = new THREE.Mesh(this.sharedRingGeo, shockwaveMat);
      shockwaveMesh.visible = false;
      this.scene.add(shockwaveMesh);

      const dustWaveMat = this.createDustWaveMaterial();
      const dustWaveMesh = new THREE.Mesh(this.sharedDustRingGeo, dustWaveMat);
      dustWaveMesh.visible = false;
      this.scene.add(dustWaveMesh);

      const pillarMat = this.createPillarMaterial();
      const pillarMesh = new THREE.Mesh(this.sharedPillarGeo, pillarMat);
      pillarMesh.visible = false;
      this.scene.add(pillarMesh);

      const flareMat = this.createFlareMaterial();
      const flareMesh = new THREE.Mesh(this.sharedQuadGeo, flareMat);
      flareMesh.visible = false;
      this.scene.add(flareMesh);

      const craterMat = this.createCraterMaterial();
      const craterMesh = new THREE.Mesh(this.sharedCraterGeo, craterMat);
      craterMesh.visible = false;
      this.scene.add(craterMesh);

      this.slots.push({
        active: false,
        shockwaveOnly: false,
        age: 0,
        duration: 1.25,
        craterDuration: 5.2,
        maxRadius: 3.2,
        seed: 0,
        position: new THREE.Vector3(),
        flashMesh,
        flashMat,
        fireballMesh,
        fireballMat,
        subLobe1,
        subLobe2,
        subDir1: new THREE.Vector3(1, 0.5, 0),
        subDir2: new THREE.Vector3(-1, 0.4, 0),
        shockwaveMesh,
        shockwaveMat,
        dustWaveMesh,
        dustWaveMat,
        pillarMesh,
        pillarMat,
        flareMesh,
        flareMat,
        craterMesh,
        craterMat,
        light: null,
        baseLightIntensity: 0,
      });
    }
  }

  private createFlashDomeMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uOpacity: { value: 1 },
        uCoreHdr: { value: new THREE.Color(1, 0.94, 0.75) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: softShader(`
        uniform float uOpacity;
        uniform vec3 uCoreHdr;
        varying vec3 vNormalW;
        varying vec3 vViewDir;

        void main() {
          float ndotv = clamp(dot(normalize(vNormalW), normalize(vViewDir)), 0.0, 1.0);
          float glow = pow(ndotv, 1.35) * uOpacity;
          if (glow < 0.004) discard;
          gl_FragColor = vec4(uCoreHdr * glow * 1.65, glow);
        }
      `),
    });
  }

  private createFireballMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uProgress: { value: 0 },
        uSeed: { value: 0 },
        uCoreHdr: { value: new THREE.Color(1, 0.92, 0.65) },
        uFlameHdr: { value: new THREE.Color(1, 0.42, 0.08) },
        uSmokeColor: { value: new THREE.Color(0.11, 0.1, 0.095) },
      },
      vertexShader: /* glsl */ `
        uniform float uProgress;
        uniform float uSeed;
        varying float vNoise;
        varying float vCrevice;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        ${SIMPLEX_NOISE_3D_GLSL}

        void main() {
          vec3 samplePos = position * 2.1 + vec3(uSeed, -uProgress * 3.1, uSeed * 0.73);
          float b = billowFbm4(samplePos);
          float fine = fbm3(samplePos * 2.4 + vec3(3.1, -uProgress * 4.2, 1.7));
          vNoise = clamp(b * 0.65 + fine * 0.35 + 0.35, 0.0, 1.2);
          vCrevice = clamp(1.0 - b, 0.0, 1.5);

          float dispAmp = mix(0.28, 0.62, pow(uProgress, 0.75));
          vec3 displaced = position + normal * ((b * 0.75 + fine * 0.25) * dispAmp);

          vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - worldPos.xyz);

          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: softShader(`
        uniform float uProgress;
        uniform vec3 uCoreHdr;
        uniform vec3 uFlameHdr;
        uniform vec3 uSmokeColor;
        varying float vNoise;
        varying float vCrevice;
        varying vec3 vNormalW;
        varying vec3 vViewDir;

        void main() {
          float ndotv = clamp(dot(normalize(vNormalW), normalize(vViewDir)), 0.0, 1.0);
          float fresnel = pow(1.0 - ndotv, 1.75);

          // Wewnętrzne szczeliny kłębiastego dymu dłużej zachowują żar
          float emberVeins = smoothstep(0.62, 1.28, vCrevice) * (1.0 - smoothstep(0.45, 0.92, uProgress));
          float heat = clamp(
            (1.0 - pow(uProgress, 0.88) * 1.15) * (0.48 + vNoise * 0.72) + emberVeins * 0.55 - fresnel * 0.28,
            0.0,
            1.0
          );

          vec3 denseSmoke = uSmokeColor * (0.65 + 0.55 * vNoise);
          vec3 col = mix(denseSmoke, uFlameHdr, smoothstep(0.14, 0.56, heat));
          col = mix(col, uCoreHdr, smoothstep(0.56, 0.92, heat));

          // Stopniowa erozja kłębów dymu pod koniec wybuchu
          float dissolveCut = smoothstep(0.56, 1.0, uProgress);
          float mask = smoothstep(dissolveCut * 0.92, dissolveCut * 0.92 + 0.26, vNoise + 0.14);
          float alpha = mask * (1.0 - smoothstep(0.68, 1.0, uProgress)) * (0.72 + 0.28 * ndotv);

          if (alpha < 0.005) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `),
    });
  }

  private createShockwaveMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uOpacity: { value: 1 },
        uColorHdr: { value: new THREE.Color(1, 0.65, 0.24) },
        uCoreHdr: { value: new THREE.Color(1, 0.95, 0.75) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uOpacity;
        uniform vec3 uColorHdr;
        uniform vec3 uCoreHdr;
        varying vec2 vUv;

        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float outerRim = smoothstep(0.76, 0.92, r) * smoothstep(1.0, 0.94, r);
          float innerTrail = smoothstep(0.66, 0.88, r) * (1.0 - smoothstep(0.88, 0.98, r)) * 0.55;
          float intensity = (outerRim + innerTrail) * uOpacity;
          if (intensity < 0.004) discard;
          vec3 col = mix(uColorHdr, uCoreHdr, outerRim * 0.75);
          gl_FragColor = vec4(col * intensity * 1.25, intensity);
        }
      `),
    });
  }

  private createDustWaveMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uOpacity: { value: 1 },
        uSeed: { value: 0 },
        uFlameHdr: { value: new THREE.Color(1, 0.45, 0.1) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uOpacity;
        uniform float uSeed;
        uniform vec3 uFlameHdr;
        varying vec2 vUv;
        ${SIMPLEX_NOISE_3D_GLSL}

        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0 || r < 0.4) discard;

          float ang = atan(p.y, p.x);
          float n = fbm3(vec3(cos(ang) * 3.5, sin(ang) * 3.5, r * 4.0 + uSeed)) * 0.5 + 0.5;
          float band = smoothstep(0.42, 0.78, r) * smoothstep(1.0, 0.78, r);
          float wisps = smoothstep(0.28, 0.82, n);
          float alpha = band * wisps * uOpacity * 0.85;
          if (alpha < 0.004) discard;

          gl_FragColor = vec4(uFlameHdr * (0.55 + 0.75 * wisps), alpha);
        }
      `),
    });
  }

  private createPillarMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uOpacity: { value: 1 },
        uProgress: { value: 0 },
        uSeed: { value: 0 },
        uCoreHdr: { value: new THREE.Color(1, 0.92, 0.65) },
        uFlameHdr: { value: new THREE.Color(1, 0.42, 0.08) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uOpacity;
        uniform float uProgress;
        uniform float uSeed;
        uniform vec3 uCoreHdr;
        uniform vec3 uFlameHdr;
        varying vec2 vUv;
        ${SIMPLEX_NOISE_3D_GLSL}

        void main() {
          float vFade = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.25, vUv.y);
          float streaks = fbm3(vec3(vUv.x * 14.0, vUv.y * 3.2 - uProgress * 6.5, uSeed)) * 0.5 + 0.5;
          float jets = smoothstep(0.35, 0.88, streaks);
          float alpha = vFade * jets * uOpacity;
          if (alpha < 0.004) discard;

          vec3 col = mix(uFlameHdr, uCoreHdr, clamp((1.0 - vUv.y) * jets * 1.1, 0.0, 1.0));
          gl_FragColor = vec4(col * (0.7 + 0.6 * jets), alpha);
        }
      `),
    });
  }

  private createFlareMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uOpacity: { value: 1 },
        uColorHdr: { value: new THREE.Color(1, 0.88, 0.55) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uOpacity;
        uniform vec3 uColorHdr;
        varying vec2 vUv;

        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float core = exp(-dot(p * vec2(1.1, 2.2), p * vec2(1.1, 2.2)) * 5.0);
          float hStreak = exp(-abs(p.y) * 9.5) * exp(-abs(p.x) * 1.85);
          float vStreak = exp(-abs(p.x) * 14.0) * exp(-abs(p.y) * 3.4) * 0.55;
          float intensity = (core + hStreak * 0.85 + vStreak) * uOpacity;
          if (intensity < 0.004) discard;
          gl_FragColor = vec4(uColorHdr * intensity, intensity);
        }
      `),
    });
  }

  private createCraterMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      uniforms: {
        uOpacity: { value: 0.9 },
        uHeat: { value: 1.0 },
        uSeed: { value: 0 },
        uCoreHdr: { value: new THREE.Color(1.0, 0.9, 0.6) },
        uFlameHdr: { value: new THREE.Color(1.0, 0.38, 0.08) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uOpacity;
        uniform float uHeat;
        uniform float uSeed;
        uniform vec3 uCoreHdr;
        uniform vec3 uFlameHdr;
        varying vec2 vUv;
        ${SIMPLEX_NOISE_3D_GLSL}

        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;

          float ang = atan(p.y, p.x);
          float rays = fbm3(vec3(cos(ang) * 4.5, sin(ang) * 4.5, uSeed)) * 0.5 + 0.5;
          float detail = fbm3(vec3(p * 4.8, uSeed * 1.3)) * 0.5 + 0.5;

          float jaggedR = r + (rays - 0.5) * 0.24 + (detail - 0.5) * 0.14;
          float sootMask = smoothstep(0.95, 0.26, jaggedR);
          if (sootMask < 0.005) discard;

          // Żarzące się pęknięcia magmy wewnątrz krateru
          float crackNoise = abs(snoise(vec3(p * 6.5, uSeed * 0.5)));
          float cracks = (1.0 - smoothstep(0.0, 0.14, crackNoise)) * smoothstep(0.75, 0.1, r);
          float hotCore = smoothstep(0.52, 0.0, r) * (0.5 + 0.5 * detail);

          float glowSignal = (cracks * 1.15 + hotCore * 0.75) * uHeat;
          vec3 sootCol = vec3(0.02, 0.018, 0.02);
          vec3 magmaCol = mix(uFlameHdr * 0.85, uCoreHdr, clamp(glowSignal * 0.85, 0.0, 1.0));

          vec3 col = mix(sootCol, magmaCol, clamp(glowSignal, 0.0, 1.0));
          float alpha = sootMask * uOpacity * (0.85 + 0.15 * glowSignal);
          gl_FragColor = vec4(col, alpha);
        }
      `),
    });
  }

  private acquireSlot(): BlastSlot {
    let slot = this.slots.find((s) => !s.active);
    if (!slot) {
      slot = this.slots.reduce((prev, curr) => (curr.age > prev.age ? curr : prev));
      if (slot.light) {
        slot.light.userData.busy = false;
        slot.light.intensity = 0;
        slot.light = null;
      }
    }
    return slot;
  }

  private acquireLight(): THREE.PointLight | null {
    const free = this.lightPool.find((l) => !l.userData.busy);
    if (free) return free;

    let oldest: BlastSlot | null = null;
    for (const s of this.slots) {
      if (s.active && s.light && (!oldest || s.age > oldest.age)) {
        oldest = s;
      }
    }
    if (oldest && oldest.light) {
      const recycled = oldest.light;
      oldest.light = null;
      return recycled;
    }
    return null;
  }

  public spawn(
    position: THREE.Vector3,
    radius = 3.2,
    style: ExplosiveStyle = 'rocket'
  ): void {
    const slot = this.acquireSlot();
    const palette = EXPLOSIVE_PALETTES[style];

    slot.active = true;
    slot.shockwaveOnly = false;
    slot.age = 0;
    slot.duration = THREE.MathUtils.clamp(0.95 + radius * 0.12, 0.95, 1.75);
    slot.craterDuration = 5.4;
    slot.maxRadius = radius;
    slot.seed = Math.random() * 100;
    slot.position.copy(position);

    const groundY = Math.max(0.065, position.y * 0.12);

    // 1. Oślepiający błysk początkowy
    slot.flashMat.uniforms.uOpacity.value = 1.0;
    slot.flashMat.uniforms.uCoreHdr.value.copy(palette.coreHdr);
    slot.flashMesh.position.set(position.x, Math.max(0.35, position.y), position.z);
    slot.flashMesh.scale.setScalar(radius * 0.45);
    slot.flashMesh.visible = true;

    // 2. Główna kula ognia i dymu
    slot.fireballMat.uniforms.uProgress.value = 0;
    slot.fireballMat.uniforms.uSeed.value = slot.seed;
    slot.fireballMat.uniforms.uCoreHdr.value.copy(palette.coreHdr);
    slot.fireballMat.uniforms.uFlameHdr.value.copy(palette.flameHdr);
    slot.fireballMat.uniforms.uSmokeColor.value.copy(palette.smokeColor);
    slot.fireballMesh.position.set(position.x, Math.max(0.3, position.y), position.z);
    slot.fireballMesh.scale.setScalar(0.25);
    slot.fireballMesh.visible = true;

    // 3. Dwa asymetryczne boczne pióropusze
    const a1 = Math.random() * Math.PI * 2;
    const a2 = a1 + Math.PI * (0.75 + Math.random() * 0.5);
    slot.subDir1.set(Math.cos(a1), 0.45 + Math.random() * 0.35, Math.sin(a1)).normalize();
    slot.subDir2.set(Math.cos(a2), 0.4 + Math.random() * 0.35, Math.sin(a2)).normalize();
    slot.subLobe1.position.copy(slot.fireballMesh.position);
    slot.subLobe2.position.copy(slot.fireballMesh.position);
    slot.subLobe1.scale.setScalar(0.18);
    slot.subLobe2.scale.setScalar(0.18);
    slot.subLobe1.visible = true;
    slot.subLobe2.visible = true;

    // 4. Podwójna fala uderzeniowa (naddźwiękowa + przyziemna fala pyłu)
    slot.shockwaveMat.uniforms.uOpacity.value = 1.0;
    slot.shockwaveMat.uniforms.uColorHdr.value.copy(palette.flameHdr);
    slot.shockwaveMat.uniforms.uCoreHdr.value.copy(palette.coreHdr);
    slot.shockwaveMesh.position.set(position.x, groundY + 0.015, position.z);
    slot.shockwaveMesh.scale.setScalar(0.3);
    slot.shockwaveMesh.visible = true;

    slot.dustWaveMat.uniforms.uOpacity.value = 0.95;
    slot.dustWaveMat.uniforms.uSeed.value = slot.seed * 1.3;
    slot.dustWaveMat.uniforms.uFlameHdr.value.copy(palette.flameHdr);
    slot.dustWaveMesh.position.set(position.x, groundY + 0.01, position.z);
    slot.dustWaveMesh.rotation.y = Math.random() * Math.PI * 2;
    slot.dustWaveMesh.scale.setScalar(0.25);
    slot.dustWaveMesh.visible = true;

    // 5. Pionowa korona / filar ognia
    slot.pillarMat.uniforms.uOpacity.value = 0.95;
    slot.pillarMat.uniforms.uProgress.value = 0;
    slot.pillarMat.uniforms.uSeed.value = slot.seed * 0.7;
    slot.pillarMat.uniforms.uCoreHdr.value.copy(palette.coreHdr);
    slot.pillarMat.uniforms.uFlameHdr.value.copy(palette.flameHdr);
    slot.pillarMesh.position.set(position.x, groundY, position.z);
    slot.pillarMesh.scale.set(radius * 0.35, radius * 0.45, radius * 0.35);
    slot.pillarMesh.visible = true;

    // 6. Flara anamorficzna
    slot.flareMat.uniforms.uOpacity.value = 1.15;
    slot.flareMat.uniforms.uColorHdr.value.copy(palette.coreHdr);
    slot.flareMesh.position.set(position.x, Math.max(0.45, position.y + 0.3), position.z);
    slot.flareMesh.visible = true;

    // 7. Wypalony krater na posadzce
    slot.craterMat.uniforms.uOpacity.value = 0.92;
    slot.craterMat.uniforms.uHeat.value = 1.0;
    slot.craterMat.uniforms.uSeed.value = slot.seed;
    slot.craterMat.uniforms.uCoreHdr.value.copy(palette.coreHdr);
    slot.craterMat.uniforms.uFlameHdr.value.copy(palette.flameHdr);
    slot.craterMesh.position.set(position.x, 0.062, position.z);
    slot.craterMesh.rotation.y = Math.random() * Math.PI * 2;
    slot.craterMesh.scale.setScalar(radius * 2.55);
    slot.craterMesh.visible = true;

    // 8. Potężne światło dynamiczne
    const light = this.acquireLight();
    if (light) {
      light.color.copy(palette.lightColor);
      light.distance = radius * 8.5;
      slot.baseLightIntensity = (36 + radius * 11.5) * LIGHT_SCALE;
      light.intensity = slot.baseLightIntensity;
      light.position.set(position.x, Math.max(0.95, position.y + 0.85), position.z);
      light.userData.busy = true;
      slot.light = light;
    }
  }

  public spawnShockwaveRing(
    position: THREE.Vector3,
    radius: number,
    color: THREE.Color
  ): void {
    const slot = this.acquireSlot();
    slot.active = true;
    slot.shockwaveOnly = true;
    slot.age = 0;
    slot.duration = 0.42;
    slot.craterDuration = 0.42;
    slot.maxRadius = radius * 0.65;
    slot.seed = Math.random() * 100;
    slot.position.copy(position);

    slot.flashMesh.visible = false;
    slot.fireballMesh.visible = false;
    slot.subLobe1.visible = false;
    slot.subLobe2.visible = false;
    slot.dustWaveMesh.visible = false;
    slot.pillarMesh.visible = false;
    slot.flareMesh.visible = false;
    slot.craterMesh.visible = false;
    slot.light = null;

    slot.shockwaveMat.uniforms.uOpacity.value = 0.95;
    slot.shockwaveMat.uniforms.uColorHdr.value.copy(color).multiplyScalar(2.6);
    slot.shockwaveMat.uniforms.uCoreHdr.value.copy(color).multiplyScalar(3.4);
    slot.shockwaveMesh.position.set(position.x, Math.max(0.075, position.y), position.z);
    slot.shockwaveMesh.scale.setScalar(0.2);
    slot.shockwaveMesh.visible = true;
  }

  public update(dt: number, elapsed: number, cameraQuaternion: THREE.Quaternion): void {
    for (const slot of this.slots) {
      if (!slot.active) continue;

      slot.age += dt;
      const totalLife = slot.shockwaveOnly ? slot.duration : slot.craterDuration;
      if (slot.age >= totalLife) {
        slot.active = false;
        slot.flashMesh.visible = false;
        slot.fireballMesh.visible = false;
        slot.subLobe1.visible = false;
        slot.subLobe2.visible = false;
        slot.shockwaveMesh.visible = false;
        slot.dustWaveMesh.visible = false;
        slot.pillarMesh.visible = false;
        slot.flareMesh.visible = false;
        slot.craterMesh.visible = false;
        if (slot.light) {
          slot.light.userData.busy = false;
          slot.light.intensity = 0;
          slot.light = null;
        }
        continue;
      }

      if (slot.shockwaveOnly) {
        const t = THREE.MathUtils.clamp(slot.age / slot.duration, 0, 1);
        const swEase = 1 - Math.pow(1 - t, 3);
        slot.shockwaveMesh.scale.setScalar(slot.maxRadius * 1.65 * swEase);
        slot.shockwaveMat.uniforms.uOpacity.value = (1 - t) * (1 - t) * 0.92;
        continue;
      }

      const t = THREE.MathUtils.clamp(slot.age / slot.duration, 0, 1);
      const basePosY = Math.max(0.3, slot.position.y);

      // 1. Oślepiający błysk początkowy (0.0 -> 0.14s)
      const flashT = THREE.MathUtils.clamp(slot.age / 0.14, 0, 1);
      if (flashT < 1) {
        slot.flashMesh.visible = true;
        const flashEase = 1 - Math.pow(1 - flashT, 3);
        slot.flashMesh.scale.setScalar(slot.maxRadius * (0.45 + 1.05 * flashEase));
        slot.flashMat.uniforms.uOpacity.value = Math.pow(1 - flashT, 1.8) * 1.35;
      } else {
        slot.flashMesh.visible = false;
      }

      // 2. Główna kula ognia i unoszący się dym
      if (t < 1) {
        slot.fireballMesh.visible = true;
        slot.subLobe1.visible = true;
        slot.subLobe2.visible = true;

        const easeOut = 1 - Math.pow(1 - t, 3.4);
        const fbScale = slot.maxRadius * (0.28 + 0.88 * easeOut);
        const riseY = basePosY + t * slot.maxRadius * 0.58;
        slot.fireballMesh.scale.set(fbScale, fbScale * (1.02 + t * 0.34), fbScale);
        slot.fireballMesh.position.set(slot.position.x, riseY, slot.position.z);
        slot.fireballMat.uniforms.uProgress.value = t;

        // Asymetryczne boczne pióropusze
        const subOffset1 = slot.maxRadius * (0.18 + 0.52 * easeOut);
        const subScale1 = fbScale * 0.64;
        slot.subLobe1.position.set(
          slot.position.x + slot.subDir1.x * subOffset1,
          riseY + slot.subDir1.y * subOffset1 * 0.65,
          slot.position.z + slot.subDir1.z * subOffset1
        );
        slot.subLobe1.scale.setScalar(subScale1);

        const subOffset2 = slot.maxRadius * (0.16 + 0.48 * easeOut);
        const subScale2 = fbScale * 0.56;
        slot.subLobe2.position.set(
          slot.position.x + slot.subDir2.x * subOffset2,
          riseY + slot.subDir2.y * subOffset2 * 0.65,
          slot.position.z + slot.subDir2.z * subOffset2
        );
        slot.subLobe2.scale.setScalar(subScale2);
      } else {
        slot.fireballMesh.visible = false;
        slot.subLobe1.visible = false;
        slot.subLobe2.visible = false;
      }

      // 3. Naddźwiękowa fala uderzeniowa
      const swT = THREE.MathUtils.clamp(slot.age / (slot.duration * 0.48), 0, 1);
      if (swT < 1) {
        slot.shockwaveMesh.visible = true;
        const swEase = 1 - Math.pow(1 - swT, 4);
        slot.shockwaveMesh.scale.setScalar(slot.maxRadius * 2.35 * swEase);
        slot.shockwaveMat.uniforms.uOpacity.value = Math.pow(1 - swT, 1.85) * 1.1;
      } else {
        slot.shockwaveMesh.visible = false;
      }

      // 4. Przyziemna fala pyłu i iskier
      const dustT = THREE.MathUtils.clamp(slot.age / (slot.duration * 0.72), 0, 1);
      if (dustT < 1) {
        slot.dustWaveMesh.visible = true;
        const dustEase = 1 - Math.pow(1 - dustT, 3);
        slot.dustWaveMesh.scale.setScalar(slot.maxRadius * 1.9 * dustEase);
        slot.dustWaveMat.uniforms.uOpacity.value = Math.pow(1 - dustT, 1.7) * 0.9;
      } else {
        slot.dustWaveMesh.visible = false;
      }

      // 5. Pionowy filar / korona płomieni
      const pillarT = THREE.MathUtils.clamp(slot.age / 0.48, 0, 1);
      if (pillarT < 1) {
        slot.pillarMesh.visible = true;
        const pEase = 1 - Math.pow(1 - pillarT, 3);
        const radScale = slot.maxRadius * (0.45 + 0.42 * pEase);
        const heightScale = slot.maxRadius * (0.35 + 1.15 * pEase);
        slot.pillarMesh.scale.set(radScale, heightScale, radScale);
        slot.pillarMat.uniforms.uProgress.value = pillarT;
        slot.pillarMat.uniforms.uOpacity.value = Math.pow(1 - pillarT, 1.65) * 0.95;
      } else {
        slot.pillarMesh.visible = false;
      }

      // 6. Flara anamorficzna
      const flareT = THREE.MathUtils.clamp(slot.age / 0.28, 0, 1);
      if (flareT < 1) {
        slot.flareMesh.visible = true;
        slot.flareMesh.quaternion.copy(cameraQuaternion);
        const fEnv = Math.sin(flareT * Math.PI);
        slot.flareMesh.scale.set(
          slot.maxRadius * (3.4 + flareT * 2.8),
          slot.maxRadius * (0.85 + fEnv * 0.65),
          1
        );
        slot.flareMat.uniforms.uOpacity.value = (1 - flareT) * 1.3;
      } else {
        slot.flareMesh.visible = false;
      }

      // 7. Krater na posadzce (stygnąca magma -> sadza)
      const craterT = THREE.MathUtils.clamp(slot.age / slot.craterDuration, 0, 1);
      slot.craterMat.uniforms.uHeat.value = Math.pow(Math.max(0, 1 - craterT * 2.2), 2.0);
      const craterFade = craterT > 0.55 ? 1 - (craterT - 0.55) / 0.45 : 1;
      slot.craterMat.uniforms.uOpacity.value = 0.92 * craterFade;

      // 8. Światło dynamiczne wybuchu
      if (slot.light) {
        const flicker = 0.86 + 0.14 * Math.sin(elapsed * 58 + slot.seed);
        const decay = Math.pow(1 - t, 2.1);
        slot.light.intensity = slot.baseLightIntensity * decay * flicker;
        if (t >= 1) {
          slot.light.userData.busy = false;
          slot.light.intensity = 0;
          slot.light = null;
        }
      }
    }
  }

  public clear(): void {
    for (const slot of this.slots) {
      slot.active = false;
      slot.flashMesh.visible = false;
      slot.fireballMesh.visible = false;
      slot.subLobe1.visible = false;
      slot.subLobe2.visible = false;
      slot.shockwaveMesh.visible = false;
      slot.dustWaveMesh.visible = false;
      slot.pillarMesh.visible = false;
      slot.flareMesh.visible = false;
      slot.craterMesh.visible = false;
      if (slot.light) {
        slot.light.userData.busy = false;
        slot.light.intensity = 0;
        slot.light = null;
      }
    }
  }

  public dispose(): void {
    this.clear();
    for (const light of this.lightPool) {
      this.scene.remove(light);
    }
    for (const slot of this.slots) {
      this.scene.remove(slot.flashMesh);
      this.scene.remove(slot.fireballMesh);
      this.scene.remove(slot.subLobe1);
      this.scene.remove(slot.subLobe2);
      this.scene.remove(slot.shockwaveMesh);
      this.scene.remove(slot.dustWaveMesh);
      this.scene.remove(slot.pillarMesh);
      this.scene.remove(slot.flareMesh);
      this.scene.remove(slot.craterMesh);
      slot.flashMat.dispose();
      slot.fireballMat.dispose();
      slot.shockwaveMat.dispose();
      slot.dustWaveMat.dispose();
      slot.pillarMat.dispose();
      slot.flareMat.dispose();
      slot.craterMat.dispose();
    }
    this.sharedSphereGeo.dispose();
    this.sharedLowSphereGeo.dispose();
    this.sharedRingGeo.dispose();
    this.sharedDustRingGeo.dispose();
    this.sharedPillarGeo.dispose();
    this.sharedQuadGeo.dispose();
    this.sharedCraterGeo.dispose();
  }
}
