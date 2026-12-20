import * as THREE from 'three';

/**
 * 護盾受擊波紋 GLSL ShaderMaterial（對應 GDD 第十六章：菲涅耳邊緣發光 ＋ 受擊點波紋）。
 * - 平常 uIntensity = 0，完全透明不干擾視線。
 * - 受擊時傳入局部空間命中點 uHitLocal 與 uAge (0 → 1)，從受擊點往外展開一圈青藍能量波紋與細微網格。
 */
export function createShieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    uniforms: {
      uColor: { value: new THREE.Color(0x3ce8ff) },
      uHitLocal: { value: new THREE.Vector3(0, 0, -1) },
      uProgress: { value: 1.0 }, // 0 = 剛命中，1 = 結束
      uIntensity: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vLocalPos = position;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uHitLocal;
      uniform float uProgress;
      uniform float uIntensity;

      varying vec3 vLocalPos;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        if (uIntensity <= 0.001) discard;

        // 菲涅耳邊緣發光
        float fresnel = pow(1.0 - abs(dot(normalize(vNormalView), normalize(vViewDir))), 2.4);

        // 命中點擴散波紋（歸一化到球面距離）
        float dist = distance(normalize(vLocalPos), normalize(uHitLocal));
        float waveRadius = uProgress * 2.1;
        float ring = exp(-pow((dist - waveRadius) * 7.5, 2.0));
        float impactFlash = exp(-dist * 4.0) * (1.0 - uProgress);

        // 細微能量網格紋理
        float grid = 0.65 + 0.35 * sin(vLocalPos.x * 22.0) * sin(vLocalPos.y * 22.0) * sin(vLocalPos.z * 22.0);

        float alpha = (fresnel * 0.45 + ring * 1.15 + impactFlash * 0.9) * grid * uIntensity;
        vec3 col = uColor * (1.0 + ring * 0.9 + impactFlash * 0.8);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
      }
    `,
  });
}
