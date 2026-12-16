import * as THREE from 'three';

/**
 * Fixed-capacity additive particle emitter used only by the Vorath encounter.
 * Owns its scene object and GPU resources so the boss coordinator does not.
 */
export class VorathBossParticles {
  private static readonly CAPACITY = 64;
  private readonly positions = new Float32Array(VorathBossParticles.CAPACITY * 3);
  private readonly velocities = Array.from({ length: VorathBossParticles.CAPACITY }, () => new THREE.Vector3());
  private readonly ages = new Float32Array(VorathBossParticles.CAPACITY);
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material = new THREE.PointsMaterial({
    color: 0xff2a9b,
    size: 0.19,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  private readonly points = new THREE.Points(this.geometry, this.material);
  private disposed = false;

  constructor(private readonly scene: THREE.Scene) {
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setDrawRange(0, 0);
    this.scene.add(this.points);
  }

  public emit(origin: THREE.Vector3, count: number, speed: number): void {
    if (this.disposed) return;
    const available = Math.min(count, VorathBossParticles.CAPACITY);
    for (let i = 0; i < available; i++) {
      const direction = new THREE.Vector3(
        Math.random() - 0.5,
        Math.random() * 1.1,
        Math.random() - 0.5
      ).normalize();
      this.velocities[i].copy(direction).multiplyScalar(speed * (0.45 + Math.random()));
      this.positions[i * 3] = origin.x;
      this.positions[i * 3 + 1] = origin.y;
      this.positions[i * 3 + 2] = origin.z;
      this.ages[i] = 0.55 + Math.random() * 0.7;
    }
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    this.geometry.setDrawRange(0, available);
  }

  public update(dt: number): void {
    if (this.disposed) return;
    const position = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    let write = 0;
    for (let read = 0; read < VorathBossParticles.CAPACITY; read++) {
      const remaining = this.ages[read] - dt;
      if (remaining <= 0) continue;

      const readOffset = read * 3;
      const writeOffset = write * 3;
      this.positions[writeOffset] = this.positions[readOffset] + this.velocities[read].x * dt;
      this.positions[writeOffset + 1] = this.positions[readOffset + 1] + this.velocities[read].y * dt;
      this.positions[writeOffset + 2] = this.positions[readOffset + 2] + this.velocities[read].z * dt;
      if (write !== read) this.velocities[write].copy(this.velocities[read]);
      this.velocities[write].multiplyScalar(Math.max(0, 1 - dt * 1.8));
      this.ages[write] = remaining;
      write++;
    }
    for (let i = write; i < VorathBossParticles.CAPACITY; i++) this.ages[i] = 0;
    position.needsUpdate = true;
    this.geometry.setDrawRange(0, write);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.points);
    this.geometry.dispose();
    this.material.dispose();
  }
}
