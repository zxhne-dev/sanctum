import { LIGHT_SCALE } from './effectIntensity';
import * as THREE from 'three';

export class ChiaroscuroLighting {
  public readonly keyLight: THREE.DirectionalLight;
  public readonly rimLight: THREE.DirectionalLight;
  public readonly shadowFillLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly muzzleLight: THREE.PointLight;

  private readonly torchLights: THREE.PointLight[] = [];
  private readonly keyOffset = new THREE.Vector3(22, 34, 16);
  private readonly rimOffset = new THREE.Vector3(-21, 13, -21);
  private readonly shadowFillOffset = new THREE.Vector3(-18, 16, 18);

  // Baza kamery cienia (prostopadła do kierunku światła) do poprawnego przyciągania do tekseli
  private readonly shadowRight = new THREE.Vector3();
  private readonly shadowUp = new THREE.Vector3();
  private readonly shadowFocus = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const lightDir = this.keyOffset.clone().normalize();
    this.shadowRight.set(0, 1, 0).cross(lightDir).normalize();
    this.shadowUp.copy(lightDir).cross(this.shadowRight).normalize();

    // Deep dark fantasy / Belle Époque atmospheric backdrop
    scene.background = new THREE.Color(0x07080e);
    scene.fog = new THREE.FogExp2(0x090b14, 0.0125);

    // 1. Cool Indigo / Royal Violet Hemisphere for rich shadow-side color
    this.hemiLight = new THREE.HemisphereLight(0x2d3d7a, 0x171029, 0.65);
    this.hemiLight.position.set(0, 30, 0);
    scene.add(this.hemiLight);

    // 2. Subtle Cool Shadow-Side Directional Fill (sculpts normal maps in deep shadow)
    this.shadowFillLight = new THREE.DirectionalLight(0x364a96, 0.55);
    this.shadowFillLight.position.copy(this.shadowFillOffset);
    scene.add(this.shadowFillLight);
    scene.add(this.shadowFillLight.target);

    // 3. Dramatic Golden-Amber Key Light with Crisp Soft-Edged Shadows
    this.keyLight = new THREE.DirectionalLight(0xffbe6b, 3.0);
    this.keyLight.position.copy(this.keyOffset);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 6;
    this.keyLight.shadow.camera.far = 92;

    const frustumHalf = 28;
    this.keyLight.shadow.camera.left = -frustumHalf;
    this.keyLight.shadow.camera.right = frustumHalf;
    this.keyLight.shadow.camera.top = frustumHalf;
    this.keyLight.shadow.camera.bottom = -frustumHalf;
    this.keyLight.shadow.bias = -0.00035;
    this.keyLight.shadow.normalBias = 0.025;
    this.keyLight.shadow.radius = 2.5;
    scene.add(this.keyLight);
    scene.add(this.keyLight.target);

    // 4. Cool Sapphire-Violet Rim Light (carves character silhouettes out of dark floor)
    this.rimLight = new THREE.DirectionalLight(0x7394ff, 1.6);
    this.rimLight.position.copy(this.rimOffset);
    scene.add(this.rimLight);
    scene.add(this.rimLight.target);

    // 5. Dynamic Muzzle / Explosion Flash Light
    this.muzzleLight = new THREE.PointLight(0xffb347, 0, 14, 1.8);
    scene.add(this.muzzleLight);
  }

  public registerTorchLight(light: THREE.PointLight): void {
    this.torchLights.push(light);
  }

  public triggerFlash(position: THREE.Vector3, intensity: number, colorHex?: number): void {
    this.muzzleLight.position.copy(position);
    this.muzzleLight.intensity = Math.max(this.muzzleLight.intensity, intensity * 0.3 * LIGHT_SCALE);
    if (colorHex !== undefined) {
      this.muzzleLight.color.setHex(colorHex);
    } else {
      this.muzzleLight.color.setHex(0xffb347);
    }
  }

  public update(focusX: number, focusZ: number, dt: number, elapsedMs: number): void {
    // POPRAWKA MIGOTANIA: przyciąganie do siatki tekseli musi się odbywać w osiach
    // kamery cienia, a nie w osiach świata (światło pada ukośnie).
    const texelSize = (28 * 2) / 2048;
    const focus = this.shadowFocus.set(focusX, 0, focusZ);
    const u = focus.dot(this.shadowRight);
    const v = focus.dot(this.shadowUp);
    focus
      .addScaledVector(this.shadowRight, Math.round(u / texelSize) * texelSize - u)
      .addScaledVector(this.shadowUp, Math.round(v / texelSize) * texelSize - v);

    this.keyLight.position.copy(focus).add(this.keyOffset);
    this.keyLight.target.position.copy(focus);

    this.rimLight.position.set(
      focusX + this.rimOffset.x,
      this.rimOffset.y,
      focusZ + this.rimOffset.z
    );
    this.rimLight.target.position.set(focusX, 0.9, focusZ);

    this.shadowFillLight.position.set(
      focusX + this.shadowFillOffset.x,
      this.shadowFillOffset.y,
      focusZ + this.shadowFillOffset.z
    );
    this.shadowFillLight.target.position.set(focusX, 0.5, focusZ);

    if (this.muzzleLight.intensity > 0) {
      this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 105);
    }

    // Multi-harmonic flame flicker for brazier torches
    for (let i = 0; i < this.torchLights.length; i++) {
      const phase = i * 2.17;
      const flicker =
        Math.sin(elapsedMs * 0.011 + phase) * 0.85 +
        Math.sin(elapsedMs * 0.027 + phase * 1.7) * 0.35;
      this.torchLights[i].intensity = 3.6 + flicker * 0.22;
    }
  }
}
