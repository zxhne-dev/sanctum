import { softShader } from '../graphics/effectIntensity';
import * as THREE from 'three';
import type { LightSource } from '../graphics/DynamicLightPool';

interface OrbEntity {
  root: THREE.Group;
  flameMesh: THREE.Mesh;
  groundGlowMesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  drag2D: THREE.Vector2;
  dragStrength: number;
  xp: number;
  phase: number;
  baseScale: number;
}

/**
 * System punktów doświadczenia (stylizowane płomienie duszy + odbicie światła na posadzce).
 * Płomień w trakcie lotu reaguje na opory powietrza — kładzie się i wydłuża w stronę
 * przeciwną do wektora prędkości lotu kuli.
 */
export class XpOrbSystem {
  private readonly scene: THREE.Scene;
  private readonly orbs: OrbEntity[] = [];

  // Powiększona płaszczyzna billboardu zapobiega obcinaniu płomienia przy silnym odchyleniu aerodynamicznym
  private readonly flameGeo = new THREE.PlaneGeometry(3.8, 3.8);
  private readonly groundGlowGeo = new THREE.PlaneGeometry(2.3, 2.3);
  private readonly timeUniform = { value: 0 };
  private readonly phaseUniform = { value: 0 };
  private readonly dragUniform = { value: new THREE.Vector2(0, 0) };
  private readonly dragStrengthUniform = { value: 0 };

  private readonly flameMat: THREE.ShaderMaterial;
  private readonly groundGlowMat: THREE.ShaderMaterial;

  private readonly camRight = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3();
  private readonly desiredVel = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.flameMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.timeUniform,
        uPhase: this.phaseUniform,
        uDrag: this.dragUniform,
        uDragStrength: this.dragStrengthUniform,
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uTime;
        uniform float uPhase;
        uniform vec2 uDrag;
        uniform float uDragStrength;
        varying vec2 vUv;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }

        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float fbm(vec2 p) {
          float s = 0.0;
          float a = 0.52;
          for (int i = 0; i < 4; i++) {
            s += a * vnoise(p);
            p = p * 2.08 + vec2(7.3, -11.4);
            a *= 0.5;
          }
          return s;
        }

        void main() {
          float t = uTime * 2.5 + uPhase;
          // Przestrzeń wyśrodkowana na rdzeniu kuli XP
          vec2 rawP = (vUv - 0.5) * 7.7;

          // Wyporność termiczna (ku górze) połączona z oporem powietrza uDrag (przeciwnym do lotu)
          float dragMag = clamp(uDragStrength, 0.0, 1.6);
          vec2 buoyancy = vec2(0.0, mix(1.0, 0.24, clamp(dragMag * 0.85, 0.0, 1.0)));
          vec2 flowVec = buoyancy + uDrag;
          float flowLen = length(flowVec);
          vec2 flowUp = flowLen > 0.001 ? (flowVec / flowLen) : vec2(0.0, 1.0);
          vec2 flowRight = vec2(flowUp.y, -flowUp.x);

          // Rzutowanie na lokalny układ strugi powietrza: fy = wzdłuż ogona płomienia, fx = w poprzek
          float fx = dot(rawP, flowRight);
          float fy = dot(rawP, flowUp);

          // Aerodynamiczne wydłużenie ogona w śladzie oraz spłaszczenie czoła od naporu powietrza
          float tailStretch = 1.0 + dragMag * 0.68;
          float noseCompress = 1.0 + dragMag * 0.36;
          if (fy > 0.0) {
            fy /= tailStretch;
            // Zwężenie aerodynamiczne smug w pędzie powietrza
            fx *= 1.0 + dragMag * 0.26 * smoothstep(0.05, 1.15, fy);
          } else {
            fy *= noseCompress;
          }

          vec2 p = vec2(fx, fy);

          float rise = smoothstep(-0.45, 1.15, p.y);
          // Szybsze trzepotanie płomienia w strudze oporu powietrza
          float flutterFreq = 1.45 + dragMag * 3.4;
          float flutterAmp = mix(0.11, 0.075, clamp(dragMag, 0.0, 1.0));
          float sway = sin(t * flutterFreq - p.y * (3.2 + dragMag * 2.2)) * flutterAmp * rise;
          p.x += sway;

          float flowScroll = t * (1.35 + dragMag * 2.1);
          float nBase = fbm(vec2(p.x * 3.2, p.y * 2.8 - flowScroll));
          float nFine = fbm(vec2(p.x * 7.8 + 3.1, p.y * 6.5 - flowScroll * 1.55));

          vec2 swirlDir = normalize(vec2(-p.y - 0.1, p.x) + vec2(0.0, 0.48));
          float hatchCoord = dot(p, swirlDir) * 28.0 + nBase * 5.5;
          float hatchCross = dot(p, vec2(-swirlDir.y, swirlDir.x)) * 7.0 - flowScroll * 1.3;
          float brushHatch = (vnoise(vec2(hatchCoord, hatchCross)) - 0.5) * 0.14;

          vec2 warpP = p + vec2((nBase - 0.5) * 0.34 * (0.35 + rise), (nFine - 0.5) * 0.22 * rise);
          float bowl = length(vec2(warpP.x * 1.04, (warpP.y + 0.04) * 1.12));

          float leftTongueX = warpP.x + 0.24 - smoothstep(0.1, 1.1, warpP.y) * 0.14;
          float leftTongue = length(vec2(leftTongueX * 2.35, (warpP.y - 0.42) * 0.88));

          float rightTongueX = warpP.x - 0.29 + smoothstep(0.0, 0.85, warpP.y) * 0.06;
          float rightTongue = length(vec2(rightTongueX * 2.65, (warpP.y - 0.28) * 1.05));

          float bodyField = min(bowl, min(leftTongue, rightTongue));

          float strandNoise = vnoise(vec2(p.x * 17.0 + sin(t + p.y * 4.0), p.y * 4.2 - flowScroll * 1.75));
          float topWisps = smoothstep(0.25, 1.18, p.y) * (1.0 - smoothstep(1.2, 1.65, p.y)) * (1.0 - smoothstep(0.25, 0.72, abs(p.x)));
          float wispMask = smoothstep(0.62 - dragMag * 0.06, 0.84, strandNoise * topWisps * (1.35 + dragMag * 0.22));

          float silhouetteMask = 1.0 - smoothstep(0.72, 0.86, bodyField + brushHatch * 0.45);
          float alpha = max(silhouetteMask, wispMask * 0.85);
          if (alpha <= 0.01) discard;

          float corePocket = smoothstep(0.06, 0.44, length(vec2(warpP.x * 1.25, (warpP.y - 0.08) * 1.1)));
          float cobaltFill = (1.0 - smoothstep(0.56, 0.74, bodyField)) * (0.42 + 0.58 * corePocket);

          float bottomCrescent = 1.0 - abs(length(vec2(warpP.x * 0.96, (warpP.y + 0.06) * 1.15)) - 0.52) * 3.1;
          float leftStroke = 1.0 - abs(warpP.x + 0.34 - smoothstep(-0.1, 0.85, warpP.y) * 0.16) * 4.6
                           - smoothstep(0.78, 1.02, warpP.y) * 1.4 - smoothstep(-0.35, -0.68, warpP.y) * 1.4;
          float rightStroke = 1.0 - abs(warpP.x - 0.36 + smoothstep(-0.1, 0.65, warpP.y) * 0.08) * 4.8
                            - smoothstep(0.56, 0.82, warpP.y) * 1.5 - smoothstep(-0.32, -0.66, warpP.y) * 1.4;
          float upperLick = 1.0 - length(vec2((warpP.x + 0.14) * 3.1, (warpP.y - 0.72) * 1.65));

          float strokeSignal = max(max(bottomCrescent, leftStroke), max(rightStroke, upperLick));
          strokeSignal += brushHatch * 1.35 + (nFine - 0.5) * 0.24;

          float cyanBand = smoothstep(0.24, 0.31, strokeSignal) * silhouetteMask;
          float whiteBand = smoothstep(0.52, 0.59, strokeSignal) * silhouetteMask;
          float tipStrands = smoothstep(0.76, 0.88, strandNoise * topWisps * (1.32 + dragMag * 0.2));

          vec3 darkFlameCol = vec3(0.015, 0.055, 0.18);
          vec3 cobaltCol = vec3(0.06, 0.36, 0.88);
          vec3 cyanCol = vec3(0.18, 0.86, 0.96);
          vec3 whiteCol = vec3(0.93, 0.97, 0.98);

          vec3 col = mix(darkFlameCol, cobaltCol, cobaltFill);
          col = mix(col, cyanCol, max(cyanBand, tipStrands * 0.7));
          col = mix(col, whiteCol, max(whiteBand, tipStrands * 0.45));

          // Wzmocnione żarzenie rdzenia przy dużej prędkości lotu
          float speedCoreBoost = exp(-dot(warpP, warpP) * 7.5) * dragMag * 0.28;
          col += vec3(0.22, 0.75, 0.95) * speedCoreBoost;

          float outerAura = (1.0 - smoothstep(0.68, 0.96, bodyField)) * (1.0 - silhouetteMask);
          col += vec3(0.05, 0.32, 0.82) * outerAura * 0.65;
          float finalAlpha = clamp(max(alpha, outerAura * 0.55), 0.0, 1.0);

          gl_FragColor = vec4(min(col, vec3(0.98)), finalAlpha);
        }
      `, 1.4),
    });

    this.groundGlowMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.timeUniform,
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          float falloff = exp(-r2 * 5.2) * (1.0 - r2);
          float pulse = 0.9 + 0.1 * sin(uTime * 5.5);
          vec3 bounceCol = mix(vec3(0.04, 0.24, 0.62), vec3(0.14, 0.62, 0.88), exp(-r2 * 9.0));
          gl_FragColor = vec4(bounceCol * falloff * 0.42 * pulse, falloff * 0.5);
        }
      `),
    });
  }

  public spawn(pos: THREE.Vector3, xpAmount: number): void {
    const root = new THREE.Group();
    const baseScale = xpAmount >= 24 ? 1.2 : xpAmount >= 18 ? 1.08 : 1.0;
    const phase = Math.random() * Math.PI * 2;
    const drag2D = new THREE.Vector2(0, 0);

    const orbEntity: OrbEntity = {
      root,
      flameMesh: null!,
      groundGlowMesh: null!,
      pos: root.position,
      vel: new THREE.Vector3(),
      drag2D,
      dragStrength: 0,
      xp: xpAmount,
      phase,
      baseScale,
    };

    // Delikatny rozrzut przy wypadnięciu z pokonanego przeciwnika
    const burstAngle = Math.random() * Math.PI * 2;
    const burstSpeed = 2.6 + Math.random() * 2.2;
    orbEntity.vel.set(
      Math.cos(burstAngle) * burstSpeed,
      0,
      Math.sin(burstAngle) * burstSpeed
    );

    const flameMesh = new THREE.Mesh(this.flameGeo, this.flameMat);
    flameMesh.scale.setScalar(baseScale);
    flameMesh.renderOrder = 6;
    flameMesh.onBeforeRender = () => {
      this.phaseUniform.value = orbEntity.phase;
      this.dragUniform.value.copy(orbEntity.drag2D);
      this.dragStrengthUniform.value = orbEntity.dragStrength;
      this.flameMat.uniformsNeedUpdate = true;
    };
    root.add(flameMesh);
    orbEntity.flameMesh = flameMesh;

    const groundGlowMesh = new THREE.Mesh(this.groundGlowGeo, this.groundGlowMat);
    groundGlowMesh.rotation.x = -Math.PI / 2;
    groundGlowMesh.position.y = -0.565;
    groundGlowMesh.scale.setScalar(baseScale);
    groundGlowMesh.renderOrder = 2;
    root.add(groundGlowMesh);
    orbEntity.groundGlowMesh = groundGlowMesh;

    root.position.set(pos.x, 0.62, pos.z);
    this.scene.add(root);
    this.orbs.push(orbEntity);
  }

  public update(
    dt: number,
    elapsed: number,
    playerX: number,
    playerZ: number,
    pickupRadius: number,
    cameraQuaternion: THREE.Quaternion,
    onCollectXp: (xpAmount: number) => void
  ): void {
    this.timeUniform.value = elapsed;
    this.camRight.set(1, 0, 0).applyQuaternion(cameraQuaternion);
    this.camUp.set(0, 1, 0).applyQuaternion(cameraQuaternion);

    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const o = this.orbs[i];
      const bobY = 0.62 + Math.sin(elapsed * 3.6 + o.phase) * 0.055;
      o.pos.y = bobY;
      o.flameMesh.quaternion.copy(cameraQuaternion);

      const dx = playerX - o.pos.x;
      const dz = playerZ - o.pos.z;
      const dist = Math.hypot(dx, dz);

      if (dist < pickupRadius) {
        const invDist = 1 / (dist || 1);
        const proximity = 1 - THREE.MathUtils.clamp(dist / pickupRadius, 0, 1);
        const targetSpeed = THREE.MathUtils.lerp(10.5, 23.5, proximity * proximity);
        this.desiredVel.set(dx * invDist * targetSpeed, 0, dz * invDist * targetSpeed);
        o.vel.lerp(this.desiredVel, 1 - Math.exp(-13.5 * dt));
      } else {
        o.vel.multiplyScalar(Math.exp(-7.5 * dt));
      }

      o.pos.x += o.vel.x * dt;
      o.pos.z += o.vel.z * dt;

      // Rzutowanie oporu powietrza (-vel) na lokalną oś X/Y billboardu kamery
      const speed = Math.hypot(o.vel.x, o.vel.y, o.vel.z);
      const rawDragX = -(
        o.vel.x * this.camRight.x +
        o.vel.y * this.camRight.y +
        o.vel.z * this.camRight.z
      );
      const rawDragY = -(
        o.vel.x * this.camUp.x +
        o.vel.y * this.camUp.y +
        o.vel.z * this.camUp.z
      );

      let targetDragX = rawDragX / 13.5;
      let targetDragY = rawDragY / 13.5;
      const dragMag = Math.hypot(targetDragX, targetDragY);
      if (dragMag > 1.5) {
        const inv = 1.5 / dragMag;
        targetDragX *= inv;
        targetDragY *= inv;
      }

      const targetStrength = THREE.MathUtils.clamp(speed / 13.0, 0, 1.5);
      const dragLerp = 1 - Math.exp(-18 * dt);
      o.drag2D.x += (targetDragX - o.drag2D.x) * dragLerp;
      o.drag2D.y += (targetDragY - o.drag2D.y) * dragLerp;
      o.dragStrength += (targetStrength - o.dragStrength) * dragLerp;

      // Poświata na podłożu przesuwa się i wydłuża lekko za lecącym płomieniem
      const trailOffsetX = -o.vel.x * 0.024;
      const trailOffsetZ = -o.vel.z * 0.024;
      o.groundGlowMesh.position.set(trailOffsetX, -(bobY - 0.055), trailOffsetZ);
      o.groundGlowMesh.scale.setScalar(
        o.baseScale *
          (0.94 + Math.sin(elapsed * 5.0 + o.phase) * 0.08 + o.dragStrength * 0.14)
      );

      if (dist < 1.1) {
        const collectedXp = o.xp;
        this.scene.remove(o.root);
        this.orbs.splice(i, 1);
        onCollectXp(collectedXp);
      }
    }
  }

  public appendLightSources(lightSources: LightSource[]): void {
    for (const o of this.orbs) {
      lightSources.push({
        position: o.pos,
        color: 0x26b4ff,
        intensity: (6.5 + o.dragStrength * 2.2) * o.baseScale,
        distance: 6.8,
      });
    }
  }

  public dispose(): void {
    for (const o of this.orbs) {
      this.scene.remove(o.root);
    }
    this.orbs.length = 0;
    this.flameGeo.dispose();
    this.groundGlowGeo.dispose();
    this.flameMat.dispose();
    this.groundGlowMat.dispose();
  }
}
