import * as THREE from 'three';

const POINTS = 26;
const SEGMENTS = 48;
const SIDES = 6;

/** Bicz energetyczny: falująca, zwężająca się wiązka, która zamiata przez cel. */
export class VorathWhip {
  private readonly layers = ([[0.08, 4, 2.4, 3.4, 1], [0.2, 2.8, 0.1, 1.1, 0.65], [0.48, 1.4, 0.02, 0.9, 0.25]] as const).map(
    ([radius, r, g, b, opacity]) => {
      const mesh = new THREE.Mesh(
        new THREE.BufferGeometry(),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      mesh.visible = false;
      mesh.frustumCulled = false;
      return { mesh, radius };
    }
  );
  private readonly points = Array.from({ length: POINTS }, () => new THREE.Vector3());
  private age = 0;
  private angle = 0;
  private length = 0;
  private side = 1;
  private hit = false;
  public active = false;
  public readonly tip = new THREE.Vector3();

  constructor(private readonly scene: THREE.Scene) {
    scene.add(...this.layers.map((l) => l.mesh));
  }

  public crack(origin: THREE.Vector3, target: THREE.Vector3, side: number): void {
    this.angle = Math.atan2(target.x - origin.x, target.z - origin.z);
    this.length = THREE.MathUtils.clamp(Math.hypot(target.x - origin.x, target.z - origin.z) + 3, 8, 22);
    this.side = side;
    this.age = 0;
    this.hit = false;
    this.active = true;
  }

  /** Zwraca true tylko w klatce, w której bicz po raz pierwszy dosięga gracza. */
  public update(dt: number, origin: THREE.Vector3, player: THREE.Vector3): boolean {
    if (!this.active) return false;
    this.age += dt;
    const p = this.age / 0.7;
    if (p >= 1) {
      this.clear();
      return false;
    }
    const extend = Math.min(1, p * 3.5);
    const swing = p * p * (3 - 2 * p);
    this.points.forEach((point, i) => {
      const s = i / (POINTS - 1);
      // Końcówka spóźnia się za nasadą - stąd kształt bicza.
      const a = this.angle + this.side * (1 - 2 * swing) + this.side * s * s * 0.7 * (1 - p)
        + Math.sin(s * 14 - this.age * 30) * 0.05 * (1 - p);
      const r = s * this.length * extend;
      point.set(
        origin.x + Math.sin(a) * r,
        THREE.MathUtils.lerp(origin.y, 0.9, Math.min(1, s * 2)) + Math.sin(s * 10 - this.age * 24) * 0.4 * s * (1 - p),
        origin.z + Math.cos(a) * r
      );
    });
    this.tip.copy(this.points[POINTS - 1]);
    const curve = new THREE.CatmullRomCurve3(this.points);
    const center = new THREE.Vector3();
    const vertex = new THREE.Vector3();
    for (const { mesh, radius } of this.layers) {
      mesh.geometry.dispose();
      const geometry = new THREE.TubeGeometry(curve, SEGMENTS, radius * (1 - p * 0.5), SIDES, false);
      const position = geometry.getAttribute('position');
      for (let ring = 0; ring <= SEGMENTS; ring++) {
        curve.getPointAt(ring / SEGMENTS, center);
        for (let j = 0; j <= SIDES; j++) {
          const index = ring * (SIDES + 1) + j;
          vertex.fromBufferAttribute(position, index).sub(center).multiplyScalar(1 - 0.75 * (ring / SEGMENTS)).add(center);
          position.setXYZ(index, vertex.x, vertex.y, vertex.z);
        }
      }
      mesh.geometry = geometry;
      mesh.visible = true;
    }
    if (this.hit || p < 0.1 || p > 0.85) return false;
    this.hit = this.points.some((point, i) => i > 1 && Math.hypot(point.x - player.x, point.z - player.z) < 0.75);
    return this.hit;
  }

  public clear(): void {
    this.active = false;
    for (const { mesh } of this.layers) mesh.visible = false;
  }

  public dispose(): void {
    for (const { mesh } of this.layers) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
