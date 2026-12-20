import { Environment } from "@react-three/drei";
import { Suspense, useMemo } from "react";
import { BackSide, Color, ShaderMaterial } from "three";

function SkyDome(): React.JSX.Element {
  const material = useMemo(() => {
    return new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new Color("#4a90d9") },
        midColor: { value: new Color("#9fd0ff") },
        horizonColor: { value: new Color("#f4e6cf") },
        bottomColor: { value: new Color("#c8dff5") },
      },
      vertexShader: `
        varying vec3 vWorldPosition;
        void main() {
          vec4 worldPosition = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPosition.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPosition;
        void main() {
          float h = normalize(vWorldPosition + vec3(0.0, 45.0, 0.0)).y;
          vec3 col;
          if (h > 0.25) {
            float t = smoothstep(0.25, 0.9, h);
            col = mix(midColor, topColor, t);
          } else if (h > 0.0) {
            float t = smoothstep(0.0, 0.25, h);
            col = mix(horizonColor, midColor, t);
          } else {
            float t = smoothstep(-0.2, 0.0, h);
            col = mix(bottomColor, horizonColor, t);
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
  }, []);

  return (
    <mesh frustumCulled={false}>
      <sphereGeometry args={[460, 24, 16]} />
      <primitive object={material} attach="material" />
    </mesh>
  );
}

interface SceneEnvironmentProps {
  /** "campus" gets full sun+shadows; "bus" keeps a softer setup over the real ITLA campus. */
  readonly mode: "campus" | "bus";
}

export function SceneEnvironment({ mode }: SceneEnvironmentProps): React.JSX.Element {
  const isCampus = mode === "campus";
  // Cobertura optimizada para el campus real del ITLA (~360x440 m) sin perder nitidez en móvil/web.
  const shadowExtent = isCampus ? 155 : 95;
  return (
    <>
      <SkyDome />
      <Suspense fallback={null}>
        <Environment files="/hdris/campus_day.hdr" environmentIntensity={isCampus ? 0.95 : 0.85} />
      </Suspense>
      <fog attach="fog" args={["#c8dff5", isCampus ? 125 : 90, isCampus ? 340 : 270]} />

      {/* Iluminación ambiental + solar PBR de 3 capas */}
      <hemisphereLight args={["#dbeafe", "#6d746b", 0.72]} />

      <directionalLight
        position={[75, 115, 65]}
        intensity={isCampus ? 2.15 : 1.65}
        color="#fff6e2"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-shadowExtent}
        shadow-camera-right={shadowExtent}
        shadow-camera-top={shadowExtent}
        shadow-camera-bottom={-shadowExtent}
        shadow-camera-near={10}
        shadow-camera-far={340}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
      />

      <directionalLight
        position={[-55, 35, -45]}
        intensity={isCampus ? 0.52 : 0.42}
        color="#cfe3ff"
      />
    </>
  );
}
