import * as THREE from 'three';

const SPARKS = 900;
const SHARDS = 90;

interface Transient { mesh: THREE.Mesh; age: number; life: number; delay: number; apply: (t: number) => void; }
interface Body { p: THREE.Vector3; v: THREE.Vector3; age: number; life: number; gravity: number; color: THREE.Color; }

const makeBody = (): Body => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), age: 1, life: 0, gravity: 0, color: new THREE.Color() });

/** Efekty ataków Voratha: fale, słupy energii, pęknięcia, iskry i odłamki (HDR pod bloom). */
export class VorathAttackVFX {
  private readonly ringGeo = new THREE.RingGeometry(0.82, 1, 64).rotateX(-Math.PI / 2);
  private readonly pillarGeo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true).translate(0, 0.5, 0);
  private readonly boxGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
  private readonly transients: Transient[] = [];
  private readonly timers: { left: number; run: () => void }[] = [];
  private readonly sparks = Array.from({ length: SPARKS }, makeBody);
  private readonly shards = Array.from({ length: SHARDS }, makeBody);
  private readonly sparkGeo = new THREE.BufferGeometry();
  private readonly sparkMat = new THREE.PointsMaterial({ size: 0.24, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  private readonly points = new THREE.Points(this.sparkGeo, this.sparkMat);
  private readonly shardMesh = new THREE.InstancedMesh(
    new THREE.TetrahedronGeometry(0.24),
    new THREE.MeshStandardMaterial({ color: 0x1b0a16, emissive: 0xd01868, emissiveIntensity: 1.6, roughness: 0.5 }),
    SHARDS
  );
  private readonly dummy = new THREE.Object3D();
  private nextSpark = 0;
  private nextShard = 0;

  constructor(private readonly scene: THREE.Scene) {
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
    this.sparkGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
    this.points.frustumCulled = false;
    this.shardMesh.frustumCulled = false;
    scene.add(this.points, this.shardMesh);
    this.update(0);
  }

  private transient(geo: THREE.BufferGeometry, color: THREE.Color, life: number, delay: number, apply: (mesh: THREE.Mesh, t: number) => void, opacity = 0.9): void {
    const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, material);
    mesh.visible = false;
    this.scene.add(mesh);
    this.transients.push({ mesh, age: 0, life, delay, apply: (t) => { material.opacity = opacity * (1 - t) * (1 - t * 0.4); apply(mesh, t); } });
  }

  private shockwave(at: THREE.Vector3, radius: number, delay = 0, color = new THREE.Color(3.2, 0.12, 0.8)): void {
    this.transient(this.ringGeo, color, 0.55, delay, (m, t) => {
      m.position.set(at.x, 0.14, at.z);
      m.scale.setScalar(0.2 + radius * (1 - Math.pow(1 - t, 3)));
    });
  }

  private pillar(at: THREE.Vector3, radius: number, height: number, life = 0.6): void {
    // Biało-różowy rdzeń i szersza poświata.
    for (const [width, color, opacity] of [[0.35, new THREE.Color(4, 1.6, 2.8), 0.85], [1, new THREE.Color(2.2, 0.03, 0.6), 0.4]] as const) {
      this.transient(this.pillarGeo, color, life, 0, (m, t) => {
        m.position.copy(at);
        m.scale.set(radius * width * (1 - t * 0.7), height * Math.min(1, t * 6), radius * width * (1 - t * 0.7));
      }, opacity);
    }
  }

  private cracks(at: THREE.Vector3, radius: number): void {
    for (let i = 0; i < 11; i++) {
      const angle = (i / 11) * Math.PI * 2 + Math.random() * 0.4;
      const length = radius * (0.6 + Math.random() * 0.6);
      this.transient(this.boxGeo, new THREE.Color(2.6, 0.1, 0.5), 1.5, 0, (m, t) => {
        m.position.set(at.x, 0.1, at.z);
        m.rotation.y = angle;
        m.scale.set(0.13 * (1 - t), 0.03, length * Math.min(1, t * 9));
      });
    }
  }

  private spark(p: THREE.Vector3, v: THREE.Vector3, life: number, gravity: number): void {
    const s = this.sparks[this.nextSpark++ % SPARKS];
    s.p.copy(p); s.v.copy(v); s.age = 0; s.life = life; s.gravity = gravity;
    s.color.setRGB(3, 0.15 + Math.random() * 0.9, 0.7 + Math.random());
  }

  private burst(at: THREE.Vector3, count: number, speed: number, shards = 0): void {
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.randomDirection();
      v.y = Math.abs(v.y) * 1.3;
      this.spark(at, v.multiplyScalar(speed * (0.3 + Math.random())), 0.4 + Math.random() * 0.7, 9);
    }
    for (let i = 0; i < shards; i++) {
      const s = this.shards[this.nextShard++ % SHARDS];
      const angle = Math.random() * Math.PI * 2;
      s.p.copy(at); s.age = 0; s.life = 0.9 + Math.random() * 0.6; s.gravity = 18;
      s.v.set(Math.cos(angle) * speed * 0.5 * Math.random(), 4 + Math.random() * 6, Math.sin(angle) * speed * 0.5 * Math.random());
    }
  }

  /** Iskry zasysane do punktu przez cały czas przygotowania ataku. */
  public charge(at: THREE.Vector3, radius: number, duration: number): void {
    const target = at.clone();
    for (let i = 0; i < 90; i++) {
      const offset = new THREE.Vector3().randomDirection().multiplyScalar(radius * (0.6 + Math.random() * 0.4));
      offset.y = Math.abs(offset.y);
      const life = duration * (0.5 + Math.random() * 0.5);
      this.spark(target.clone().add(offset), offset.multiplyScalar(-1 / life), life, 0);
    }
    this.transient(this.ringGeo, new THREE.Color(2.5, 0.2, 1.1), duration, 0, (m, t) => {
      m.position.copy(target);
      m.rotation.y = t * 5;
      m.scale.setScalar(radius * (1 - t) + 0.15);
    });
  }

  public slam(at: THREE.Vector3, radius: number): void {
    this.pillar(at, radius * 0.55, 11);
    this.cracks(at, radius * 1.25);
    this.shockwave(at, radius * 1.5);
    this.shockwave(at, radius * 2.1, 0.12, new THREE.Color(1.4, 0.05, 1.8));
    this.burst(at, 130, 11, 24);
  }

  public muzzle(at: THREE.Vector3, power: number): void {
    this.pillar(at, 0.5 * power, 6 * power, 0.35);
    this.shockwave(new THREE.Vector3(at.x, 0, at.z), 3.5 * power);
    this.burst(at, Math.round(35 * power), 7 * power);
  }

  public sparkle(at: THREE.Vector3, count: number): void {
    this.burst(at, count, 3);
  }

  /** Zapowiada efekt trafienia pocisku po czasie lotu. */
  public meteor(at: THREE.Vector3, flight: number): void {
    const target = at.clone().setY(0.1);
    this.timers.push({ left: flight, run: () => this.slam(target, 3.4) });
  }

  public eruption(at: THREE.Vector3): void {
    this.pillar(at, 0.9, 7, 0.45);
    this.shockwave(at, 2.2);
    this.burst(at, 30, 7, 6);
  }

  /** Powidok ostrza i iskry wzdłuż obu torów zamiatania. */
  public slash(center: THREE.Vector3, angle: number): void {
    const side = new THREE.Vector3(Math.cos(angle), 0, -Math.sin(angle));
    const forward = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle));
    for (const offset of [-1.15, 1.15]) {
      const start = center.clone().addScaledVector(side, offset);
      this.transient(this.boxGeo, new THREE.Color(2.4, 0.04, 0.7), 0.28, 0, (m, t) => {
        m.position.set(start.x, 1.12, start.z);
        m.rotation.y = angle;
        m.scale.set(0.3 * (1 - t), 1.1 * (1 - t), 12 + 11);
      }, 0.3);
      for (let i = 0; i < 3; i++) {
        const p = start.clone().addScaledVector(forward, 1 + Math.random() * 22);
        this.spark(p.setY(1.1), new THREE.Vector3(Math.random() - 0.5, 2 + Math.random() * 3, Math.random() - 0.5), 0.5, 9);
      }
    }
  }

  public nova(at: THREE.Vector3): void {
    const ground = at.clone().setY(0.1);
    this.pillar(ground, 3.2, 22, 1.3);
    this.cracks(ground, 11);
    for (let i = 0; i < 4; i++) this.shockwave(ground, 9 + i * 4, i * 0.16);
    this.burst(ground.clone().setY(2.5), 320, 16, 50);
  }

  public update(dt: number): void {
    for (let i = this.timers.length - 1; i >= 0; i--) {
      if ((this.timers[i].left -= dt) <= 0) this.timers.splice(i, 1)[0].run();
    }
    for (let i = this.transients.length - 1; i >= 0; i--) {
      const e = this.transients[i];
      if (e.delay > 0) { e.delay -= dt; continue; }
      e.age += dt;
      if (e.age >= e.life) { this.remove(e); this.transients.splice(i, 1); continue; }
      e.mesh.visible = true;
      e.apply(e.age / e.life);
    }
    const position = this.sparkGeo.getAttribute('position') as THREE.BufferAttribute;
    const color = this.sparkGeo.getAttribute('color') as THREE.BufferAttribute;
    this.sparks.forEach((s, i) => {
      s.age += dt;
      const fade = s.age < s.life ? 1 - s.age / s.life : 0;
      s.v.y -= s.gravity * dt;
      s.p.addScaledVector(s.v, dt);
      position.setXYZ(i, s.p.x, fade > 0 ? s.p.y : -50, s.p.z);
      // Przy zasysaniu (bez grawitacji) iskra jaśnieje, zbliżając się do celu.
      const glow = fade > 0 && s.gravity === 0 ? 1.1 - fade : fade;
      color.setXYZ(i, s.color.r * glow, s.color.g * glow, s.color.b * glow);
    });
    position.needsUpdate = color.needsUpdate = true;
    this.shards.forEach((s, i) => {
      s.age += dt;
      s.v.y -= s.gravity * dt;
      s.p.addScaledVector(s.v, dt);
      if (s.p.y < 0.1) { s.p.y = 0.1; s.v.multiplyScalar(0.6); s.v.y = Math.abs(s.v.y) * 0.5; }
      this.dummy.position.copy(s.p);
      this.dummy.rotation.set(s.age * 9 + i, s.age * 7, i);
      this.dummy.scale.setScalar(s.age < s.life ? 1 - s.age / s.life : 0);
      this.dummy.updateMatrix();
      this.shardMesh.setMatrixAt(i, this.dummy.matrix);
    });
    this.shardMesh.instanceMatrix.needsUpdate = true;
  }

  private remove(e: Transient): void {
    this.scene.remove(e.mesh);
    (e.mesh.material as THREE.Material).dispose();
  }

  public dispose(): void {
    this.transients.forEach((e) => this.remove(e));
    this.transients.length = this.timers.length = 0;
    this.scene.remove(this.points, this.shardMesh);
    this.ringGeo.dispose(); this.pillarGeo.dispose(); this.boxGeo.dispose();
    this.sparkGeo.dispose(); this.sparkMat.dispose();
    this.shardMesh.geometry.dispose(); (this.shardMesh.material as THREE.Material).dispose(); this.shardMesh.dispose();
  }
}
