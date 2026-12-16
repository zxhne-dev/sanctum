import * as THREE from 'three';

/**
 * Pomija kosztowne obliczenia BRDF dla świateł punktowych, które nie docierają do piksela
 * (wyłączone lub poza zasięgiem). Ich wkład i tak wynosi dokładnie zero.
 */
const chunk = THREE.ShaderChunk.lights_fragment_begin;
const start = chunk.indexOf('getPointLightInfo(');
const call = chunk.indexOf('RE_Direct(', start);
if (start >= 0 && call >= 0) {
  THREE.ShaderChunk.lights_fragment_begin =
    chunk.slice(0, call) + 'if ( directLight.visible ) ' + chunk.slice(call);
}
