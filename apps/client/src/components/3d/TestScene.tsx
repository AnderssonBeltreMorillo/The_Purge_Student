import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import type { Mesh } from "three";

/**
 * Escena 3D de prueba de la Fase 0.
 * No contiene mapa, bus ni combate: solo valida que el pipeline R3F funciona.
 */
export function TestScene(): React.JSX.Element {
  const meshRef = useRef<Mesh>(null);

  useFrame((_state, delta) => {
    if (meshRef.current) {
      meshRef.current.rotation.y += delta * 0.35;
    }
  });

  return (
    <>
      <ambientLight intensity={0.7} />
      <directionalLight position={[4, 6, 3]} intensity={1.4} />
      <gridHelper args={[20, 20, "#1e293b", "#0f172a"]} position={[0, -1.5, 0]} />
      <mesh ref={meshRef} rotation={[0.4, 0.8, 0]}>
        <boxGeometry args={[1.6, 1.6, 1.6]} />
        <meshStandardMaterial color="#38bdf8" wireframe />
      </mesh>
    </>
  );
}
