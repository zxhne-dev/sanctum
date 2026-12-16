import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const CinematicLensShader = {
  uniforms: {
    tDiffuse: { value: null },
    uChromaticOffset: { value: new THREE.Vector2(0.0005, 0.0005) },
    uChromaticDir: { value: new THREE.Vector2(1.0, 0.0) },
    uRadialChromatic: { value: 0.0012 },
    uShockwaveCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uShockwaveParams: { value: new THREE.Vector3(0.0, 0.0, 1.0) },
    uVignetteDarkness: { value: 0.56 },
    uVignetteOffset: { value: 0.32 },
    uVignetteTint: { value: new THREE.Color(0.05, 0.06, 0.13) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uChromaticOffset;
    uniform vec2 uChromaticDir;
    uniform float uRadialChromatic;
    uniform vec2 uShockwaveCenter;
    uniform vec3 uShockwaveParams;
    uniform float uVignetteDarkness;
    uniform float uVignetteOffset;
    uniform vec3 uVignetteTint;

    varying vec2 vUv;

    void main() {
      vec2 centered = vUv - 0.5;
      float distSq = dot(centered, centered);
      float dist = sqrt(distSq);

      // Załamanie / zniekształcenie obrazu od rozszerzającej się fali uderzeniowej
      vec2 swOffset = vec2(0.0);
      if (uShockwaveParams.y > 0.0001) {
        vec2 swDelta = vUv - uShockwaveCenter;
        swDelta.x *= uShockwaveParams.z;
        float swDist = length(swDelta);
        float swRadius = uShockwaveParams.x;
        float swBand = exp(-pow((swDist - swRadius) / 0.055, 2.0) * 3.0);
        vec2 swDir = swDist > 1e-4 ? (swDelta / swDist) : vec2(0.0);
        swDir.x /= max(0.1, uShockwaveParams.z);
        swOffset = swDir * (swBand * uShockwaveParams.y * 0.4);
      }

      // Dyspersja soczewki + impuls aberracji chromatycznej + rozszczepienie na czole fali uderzeniowej
      vec2 radialShift = centered * (distSq * uRadialChromatic);
      vec2 impulseShift = uChromaticDir * uChromaticOffset;
      vec2 totalShift = radialShift + impulseShift + swOffset * 0.45;
      vec2 baseUv = vUv - swOffset;

      float r = texture2D(tDiffuse, clamp(baseUv + totalShift, 0.001, 0.999)).r;
      float g = texture2D(tDiffuse, clamp(baseUv, 0.001, 0.999)).g;
      float b = texture2D(tDiffuse, clamp(baseUv - totalShift, 0.001, 0.999)).b;
      float a = texture2D(tDiffuse, vUv).a;

      vec3 color = vec3(r, g, b);

      // Kinowa winieta zanurzająca narożniki w chłodnym cieniu chiaroscuro
      float vig = smoothstep(uVignetteOffset, uVignetteOffset + 0.64, dist * 1.4142);
      color = mix(color, color * uVignetteTint, vig * uVignetteDarkness);

      gl_FragColor = vec4(color, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
};

/**
 * Scena (MSAA) -> bloom -> jeden końcowy shader (soczewka + tone mapping + sRGB) prosto na ekran.
 * Ten sam obraz co z EffectComposer, ale bez drugiego bufora MSAA i jednego pełnoekranowego przebiegu.
 */
export class PostProcessingPipeline {
  private readonly bloomPass: UnrealBloomPass;
  private readonly lensPass: ShaderPass;
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    this.renderTarget = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
    });

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.22, // siła bloomu
      0.35, // promień
      1.8 // próg: świecą tylko najjaśniejsze elementy
    );
    this.lensPass = new ShaderPass(CinematicLensShader);
    this.lensPass.renderToScreen = true;

    this.resize(width, height, renderer.getPixelRatio());
  }

  public setChromaticAberration(
    impulseOffset: number,
    direction: THREE.Vector2,
    radialBoost = 0
  ): void {
    const offsetUniform = this.lensPass.uniforms.uChromaticOffset.value as THREE.Vector2;
    const dirUniform = this.lensPass.uniforms.uChromaticDir.value as THREE.Vector2;
    offsetUniform.set(impulseOffset * 0.3, impulseOffset * 0.3);
    dirUniform.copy(direction);
    this.lensPass.uniforms.uRadialChromatic.value = 0.0012 + radialBoost * 0.3;
  }

  public setShockwave(centerUv: THREE.Vector2, params: THREE.Vector3): void {
    (this.lensPass.uniforms.uShockwaveCenter.value as THREE.Vector2).copy(centerUv);
    (this.lensPass.uniforms.uShockwaveParams.value as THREE.Vector3).copy(params);
  }

  public resize(width: number, height: number, pixelRatio: number): void {
    const w = Math.max(1, Math.floor(width * pixelRatio));
    const h = Math.max(1, Math.floor(height * pixelRatio));
    this.renderTarget.setSize(w, h);
    this.bloomPass.setSize(w, h);
  }

  public render(dt: number): void {
    const { renderer, renderTarget } = this;
    renderer.setRenderTarget(renderTarget);
    renderer.render(this.scene, this.camera);
    this.bloomPass.render(renderer, renderTarget, renderTarget, dt, false);
    this.lensPass.render(renderer, renderTarget, renderTarget, dt, false);
  }

  public dispose(): void {
    this.bloomPass.dispose();
    this.lensPass.dispose();
    this.renderTarget.dispose();
  }
}
