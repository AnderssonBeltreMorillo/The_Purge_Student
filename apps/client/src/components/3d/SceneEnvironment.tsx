import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import {
  BackSide,
  Color,
  PMREMGenerator,
  ShaderMaterial,
  type DirectionalLight,
  type WebGLRenderTarget,
} from "three";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { setSharedEnvironment } from "../../utils/envBinding";
import { getShadowTargetXZ } from "./campusPhysics";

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

function CampusHdrEnvironment({ intensity }: { readonly intensity: number }): null {
  const { gl, scene } = useThree();

  useEffect(() => {
    let cancelled = false;
    let renderTarget: WebGLRenderTarget | null = null;
    const pmrem = new PMREMGenerator(gl);
    pmrem.compileEquirectangularShader();

    const loader = new HDRLoader();
    loader.load(
      "/hdris/campus_day.hdr",
      (hdrTexture) => {
        if (cancelled) {
          hdrTexture.dispose();
          pmrem.dispose();
          return;
        }
        renderTarget = pmrem.fromEquirectangular(hdrTexture);
        hdrTexture.dispose();
        pmrem.dispose();
        const envTex = renderTarget.texture;
        scene.environment = envTex;
        scene.environmentIntensity = intensity;
        setSharedEnvironment(envTex);
      },
      undefined,
      () => {
        pmrem.dispose();
      },
    );

    return () => {
      cancelled = true;
      setSharedEnvironment(null);
      if (renderTarget) {
        if (scene.environment === renderTarget.texture) {
          scene.environment = null;
        }
        renderTarget.dispose();
        renderTarget = null;
      }
      pmrem.dispose();
    };
  }, [gl, scene, intensity]);

  return null;
}

const SHADOW_HALF_EXTENT = 42;
const SHADOW_FRUSTUM_SPAN = SHADOW_HALF_EXTENT * 2;
const SUN_OFFSET_X = 36;
const SUN_OFFSET_Y = 56;
const SUN_OFFSET_Z = 28;

function PlayerFollowingSunLight({
  intensity,
  mapSize,
}: {
  readonly intensity: number;
  readonly mapSize: number;
}): React.JSX.Element {
  const sunRef = useRef<DirectionalLight>(null);
  const texelStep = SHADOW_FRUSTUM_SPAN / mapSize;

  useFrame(() => {
    const sun = sunRef.current;
    if (!sun) return;
    const { x, z } = getShadowTargetXZ();
    // Redondeo por texel para eliminar parpadeo de bordes en la cámara de sombras al caminar.
    const snappedX = Math.round(x / texelStep) * texelStep;
    const snappedZ = Math.round(z / texelStep) * texelStep;
    sun.target.position.set(snappedX, 0, snappedZ);
    sun.target.updateMatrixWorld();
    sun.position.set(snappedX + SUN_OFFSET_X, SUN_OFFSET_Y, snappedZ + SUN_OFFSET_Z);
  });

  return (
    <directionalLight
      ref={sunRef}
      position={[SUN_OFFSET_X, SUN_OFFSET_Y, SUN_OFFSET_Z]}
      intensity={intensity}
      color="#fff6e2"
      castShadow
      shadow-mapSize={[mapSize, mapSize]}
      shadow-camera-left={-SHADOW_HALF_EXTENT}
      shadow-camera-right={SHADOW_HALF_EXTENT}
      shadow-camera-top={SHADOW_HALF_EXTENT}
      shadow-camera-bottom={-SHADOW_HALF_EXTENT}
      shadow-camera-near={1}
      shadow-camera-far={140}
      shadow-bias={-0.0004}
      shadow-normalBias={0.035}
    />
  );
}

interface SceneEnvironmentProps {
  /** "campus" gets full sun+shadows; "bus" keeps a softer setup over the real ITLA campus. */
  readonly mode: "campus" | "bus";
}

export function SceneEnvironment({ mode }: SceneEnvironmentProps): React.JSX.Element {
  const isCampus = mode === "campus";
  const shadowMapSize = useMemo(() => {
    if (typeof window === "undefined") return 2048;
    const narrow = window.innerWidth < 768 || (navigator.maxTouchPoints > 0 && window.innerWidth < 1024);
    return narrow ? 1024 : 2048;
  }, []);

  return (
    <>
      <SkyDome />
      <CampusHdrEnvironment intensity={isCampus ? 0.95 : 0.88} />
      <fog attach="fog" args={["#c8dff5", isCampus ? 125 : 90, isCampus ? 340 : 270]} />

      {/* Iluminación ambiental + solar PBR de 3 capas (cielo azul + rebote cálido terrestre) */}
      <hemisphereLight args={["#dbeafe", "#8d7b68", 0.72]} />

      <PlayerFollowingSunLight intensity={isCampus ? 2.15 : 1.7} mapSize={shadowMapSize} />

      <directionalLight
        position={[-55, 35, -45]}
        intensity={isCampus ? 0.52 : 0.42}
        color="#cfe3ff"
      />
    </>
  );
}
