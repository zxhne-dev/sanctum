import * as THREE from 'three';

/**
 * Jasność efektów - jedno miejsce do strojenia.
 * HIGHLIGHT_COMPRESSION: im większa wartość, tym słabsze przepalenia (0 = dawny wygląd).
 * LIGHT_SCALE: siła świateł rzucanych na otoczenie (1 = dawny wygląd).
 */
export const HIGHLIGHT_COMPRESSION = 0.45;
export const LIGHT_SCALE = 0.55;

/** Ściska najjaśniejsze wartości, zachowując odcień i ciemne partie (np. dym). */
export function softColor(color: THREE.Color): THREE.Color {
  return color.multiplyScalar(
    1 / (1 + HIGHLIGHT_COMPRESSION * Math.max(color.r, color.g, color.b))
  );
}

/** To samo dla własnych shaderów: dopisuje kompresję po każdym zapisie gl_FragColor. */
export function softShader(fragment: string, strength = HIGHLIGHT_COMPRESSION): string {
  return fragment.replace(
    /gl_FragColor = [^;]+;/g,
    (line) => `{ ${line}
      gl_FragColor.rgb /= 1.0 + ${strength.toFixed(3)} * max(max(gl_FragColor.r, gl_FragColor.g), gl_FragColor.b); }`
  );
}
