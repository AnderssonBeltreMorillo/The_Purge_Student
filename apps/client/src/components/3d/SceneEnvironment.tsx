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
          float h = normalize(vWorldPosition + vec3(0.0, 30.0, 0.0)).y;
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
      <sphereGeometry args={[220, 24, 16]} />
      <primitive object={material} attach="material" />
    </mesh>
  );
}

interface SceneEnvironmentProps {
  /** "campus" gets full sun+shadows; "bus" keeps a softer setup but same sky. */
  readonly mode: "campus" | "bus";
}

export function SceneEnvironment({ mode }: SceneEnvironmentProps): React.JSX.Element {
  const isCampus = mode === "campus";
  // Shadow camera sized to cover ITLA campus area (~ -80..80). 
  // Keep tight for good shadow texel density.
  const shadowExtent = 85;
  return (
    <>
      <SkyDome />
      <Suspense fallback={null}>
        <Environment files="/hdris/campus_day.hdr" environmentIntensity={isCampus ? 0.85 : 0.72} />
      </Suspense>
      <fog attach="fog" args={["#c8dff5", isCampus ? 70 : 34, isCampus ? 195 : 125]} />

      {/* 3-layer lighting */}
      <hemisphereLight args={["#dbeafe", "#6b7280", 0.75]} />

      <directionalLight
        position={[45, 70, 35]}
        intensity={isCampus ? 2.1 : 1.4}
        color="#fff6df"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-shadowExtent}
        shadow-camera-right={shadowExtent}
        shadow-camera-top={shadowExtent}
        shadow-camera-bottom={-shadowExtent}
        shadow-camera-near={5}
        shadow-camera-far={220}
        shadow-bias={-0.0003}
        shadow-normalBias={0.02}
      />

      <directionalLight
        position={[-35, 25, -25]}
        intensity={isCampus ? 0.45 : 0.35}
        color="#cfe3ff"
      />
    </>
  );
}
