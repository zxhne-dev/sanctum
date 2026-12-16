import * as THREE from 'three';

export class EnvironmentBuilder {
  /**
   * Generates a procedural HDR chiaroscuro environment map using PMREMGenerator.
   * Dark indigo-violet sky dome contrasted with high-intensity warm amber/gold
   * reflection panels so metallic PBR surfaces catch dramatic specular highlights.
   */
  public static buildChiaroscuroEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();

    const envScene = new THREE.Scene();

    // 1. Dark Chiaroscuro Sky Dome (vertical gradient from obsidian-violet floor to deep navy zenith)
    const domeGeo = new THREE.SphereGeometry(40, 32, 24);
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenithColor: { value: new THREE.Color(0.06, 0.08, 0.22) },
        uHorizonColor: { value: new THREE.Color(0.14, 0.09, 0.24) },
        uGroundColor: { value: new THREE.Color(0.03, 0.025, 0.05) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = normalize(wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenithColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uGroundColor;
        varying vec3 vWorldPos;
        void main() {
          float h = vWorldPos.y;
          vec3 col = mix(uHorizonColor, uZenithColor, smoothstep(0.0, 0.85, max(h, 0.0)));
          col = mix(col, uGroundColor, smoothstep(0.0, 0.55, max(-h, 0.0)));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const domeMesh = new THREE.Mesh(domeGeo, domeMat);
    envScene.add(domeMesh);

    const disposableGeos: THREE.BufferGeometry[] = [domeGeo];
    const disposableMats: THREE.Material[] = [domeMat];

    const addReflectorPanel = (
      pos: THREE.Vector3,
      size: [number, number],
      hdrColor: THREE.Color
    ) => {
      const geo = new THREE.PlaneGeometry(size[0], size[1]);
      const mat = new THREE.MeshBasicMaterial({
        color: hdrColor,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      mesh.lookAt(0, 0, 0);
      envScene.add(mesh);
      disposableGeos.push(geo);
      disposableMats.push(mat);
    };

    // 2. Primary Warm Golden Key Reflection Arch (matches key directional light angle)
    addReflectorPanel(
      new THREE.Vector3(16, 22, 12),
      [14, 14],
      new THREE.Color(7.5, 4.6, 1.45)
    );
    addReflectorPanel(
      new THREE.Vector3(24, 9, 14),
      [10, 7],
      new THREE.Color(4.8, 2.7, 0.75)
    );

    // 3. Belle Époque Warm Amber Side Gallery Windows (grazing specular highlights on bronze/iron)
    addReflectorPanel(
      new THREE.Vector3(26, 5, -10),
      [8, 12],
      new THREE.Color(3.6, 2.0, 0.6)
    );
    addReflectorPanel(
      new THREE.Vector3(-12, 18, 22),
      [9, 6],
      new THREE.Color(2.9, 1.7, 0.55)
    );

    // 4. Cool Sapphire-Violet Rim Reflection Strips (separates dark silhouettes on shadow side)
    addReflectorPanel(
      new THREE.Vector3(-22, 11, -20),
      [16, 9],
      new THREE.Color(0.55, 0.95, 2.6)
    );
    addReflectorPanel(
      new THREE.Vector3(-26, 4, 8),
      [10, 6],
      new THREE.Color(0.35, 0.55, 1.65)
    );

    const renderTarget = pmremGenerator.fromScene(envScene, 0.035);
    const envMap = renderTarget.texture;

    for (const geo of disposableGeos) geo.dispose();
    for (const mat of disposableMats) mat.dispose();
    pmremGenerator.dispose();

    return envMap;
  }
}
