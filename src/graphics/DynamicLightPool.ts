import { LIGHT_SCALE } from './effectIntensity';
import * as THREE from 'three';

export interface LightSource {
  position: THREE.Vector3;
  color: number;
  intensity: number;
  distance: number;
}

/**
 * Stała pula świateł dla lecących pocisków. Liczba świateł w scenie się nie zmienia
 * (nieużywane mają intensywność 0), więc shadery nie są przekompilowywane w trakcie gry.
 */
export class DynamicLightPool {
  private readonly lights: THREE.PointLight[] = [];

  constructor(scene: THREE.Scene, size = 8) {
    for (let i = 0; i < size; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 8, 1.75);
      scene.add(light);
      this.lights.push(light);
    }
  }

  /** Przydziela światła źródłom najbliższym graczowi. */
  public update(sources: LightSource[], focusX: number, focusZ: number): void {
    const distSq = (s: LightSource) =>
      (s.position.x - focusX) ** 2 + (s.position.z - focusZ) ** 2;
    sources.sort((a, b) => distSq(a) - distSq(b));

    this.lights.forEach((light, i) => {
      const source = sources[i];
      if (!source) {
        light.intensity = 0;
        return;
      }
      light.position.copy(source.position);
      light.color.setHex(source.color);
      light.intensity = source.intensity * LIGHT_SCALE;
      light.distance = source.distance;
    });
  }
}
