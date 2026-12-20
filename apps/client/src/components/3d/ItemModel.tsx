import { memo, Suspense, useLayoutEffect, useMemo } from "react";
import { Mesh, MeshStandardMaterial, type Material } from "three";
import {
  ITEM_IDS,
  ITEM_MODEL_URLS,
  isItemId,
  type ItemId,
} from "@purge/shared";
import { registerEnvMaterial } from "../../utils/envBinding";
import { preloadDracoGLTF, useDracoGLTF } from "../../utils/gltfLoader";

export type ItemModelVariant = "world" | "hand" | "back" | "telekinesis";

interface ItemVisualConfig {
  /** Desplazamiento vertical mínimo del `.glb` en Y para apoyarlo limpio sobre el suelo. */
  readonly bottomY: number;
  /** Escala sobre el suelo del campus. */
  readonly worldScale: number;
  /** Escala al sujetarlo en la mano derecha del avatar. */
  readonly handScale: number;
  /** Desplazamiento local de agarre en la mano derecha. */
  readonly handOffset: readonly [number, number, number];
  /** Rotación local de agarre en la mano derecha (radianes). */
  readonly handRotation: readonly [number, number, number];
  /** Escala al levitar por telequinesis. */
  readonly telekinesisScale: number;
  /** Desplazamiento de pivote opcional al levitar por telequinesis. */
  readonly telekinesisOffset?: readonly [number, number, number];
  /** Rotación inicial opcional al levitar por telequinesis. */
  readonly telekinesisRotation?: readonly [number, number, number];
}

/**
 * Calibración exacta derivada de los bounding boxes reales de los 15 `.glb` en `public/models/props/`.
 */
const ITEM_VISUALS: Readonly<Record<ItemId, ItemVisualConfig>> = {
  STONE: {
    bottomY: -0.075,
    worldScale: 1.15,
    handScale: 0.95,
    handOffset: [0, 0.02, 0.02],
    handRotation: [0, 0, 0],
    telekinesisScale: 1.2,
  },
  ETHERNET_CABLE: {
    bottomY: -0.133,
    worldScale: 1.1,
    handScale: 0.92,
    handOffset: [0, 0.04, 0],
    handRotation: [0, 0, 0],
    telekinesisScale: 1.05,
  },
  BOOK: {
    bottomY: -0.175,
    worldScale: 1.08,
    handScale: 0.95,
    handOffset: [0, 0.03, 0.02],
    handRotation: [0, Math.PI / 2, 0],
    telekinesisScale: 1.05,
  },
  KEYBOARD: {
    bottomY: -0.076,
    worldScale: 1.05,
    handScale: 0.95,
    handOffset: [0.02, 0.04, 0],
    handRotation: [0, 0, Math.PI / 2],
    telekinesisScale: 1.0,
  },
  PHOTO_CAMERA: {
    bottomY: -0.059,
    worldScale: 1.25,
    handScale: 1.05,
    handOffset: [0, 0.03, 0.02],
    handRotation: [0, Math.PI / 2, 0],
    telekinesisScale: 1.15,
  },
  MECHATRONICS_TOOLS: {
    bottomY: -0.16,
    worldScale: 1.15,
    handScale: 0.95,
    handOffset: [0, 0.015, 0.01],
    handRotation: [0, Math.PI / 2, 0],
    telekinesisScale: 1.05,
    telekinesisOffset: [0, -0.029, 0],
    telekinesisRotation: [0.35, 0, 0.25],
  },
  MEDKIT: {
    bottomY: -0.123,
    worldScale: 1.1,
    handScale: 0.85,
    handOffset: [0, 0.02, 0.03],
    handRotation: [0, 0, 0],
    telekinesisScale: 1.0,
  },
  BACKPACK: {
    bottomY: -0.213,
    worldScale: 1.15,
    handScale: 0.85,
    handOffset: [0, -0.04, 0.04],
    handRotation: [0, Math.PI, 0],
    telekinesisScale: 0.95,
  },
  BROOM: {
    bottomY: -0.635,
    worldScale: 0.72,
    handScale: 0.9,
    handOffset: [0, 0.14, 0],
    handRotation: [0, 0, 0],
    telekinesisScale: 0.85,
  },
  MOP: {
    bottomY: -0.65,
    worldScale: 0.72,
    handScale: 0.9,
    handOffset: [0, 0.14, 0],
    handRotation: [0, 0, 0],
    telekinesisScale: 0.85,
  },
  SMALL_TRASH_CAN: {
    bottomY: -0.19,
    worldScale: 1.0,
    handScale: 0.82,
    handOffset: [0, 0.04, 0.06],
    handRotation: [0.25, 0, 0],
    telekinesisScale: 0.95,
  },
  LAPTOP: {
    bottomY: -0.103,
    worldScale: 1.05,
    handScale: 0.95,
    handOffset: [0, 0.04, 0.04],
    handRotation: [0.2, Math.PI / 2, 0],
    telekinesisScale: 1.0,
  },
  ROBOT_ARM: {
    bottomY: -0.297,
    worldScale: 0.92,
    handScale: 0.88,
    handOffset: [0, 0.08, 0.02],
    handRotation: [0, 0, 0],
    telekinesisScale: 0.9,
  },
  MONITOR: {
    bottomY: -0.195,
    worldScale: 0.95,
    handScale: 0.82,
    handOffset: [0, 0.06, 0.06],
    handRotation: [0.15, Math.PI / 2, 0],
    telekinesisScale: 0.9,
  },
  CHAIR: {
    bottomY: -0.004,
    worldScale: 0.78,
    handScale: 0.72,
    handOffset: [0.02, 0.06, -0.08],
    handRotation: [-0.25, 0, 0],
    telekinesisScale: 0.78,
    telekinesisOffset: [0, -0.42, 0],
  },
};

export function getItemBottomOffset(id: ItemId): number {
  const cfg = ITEM_VISUALS[id];
  return cfg.bottomY * cfg.worldScale;
}

export function highlightColor(id: string): string {
  return id === "BACKPACK" ? "#ffcc43" : id === "MEDKIT" ? "#ff6385" : "#74f8ff";
}

export function preloadAllItemModels(): void {
  for (const id of ITEM_IDS) {
    preloadDracoGLTF(ITEM_MODEL_URLS[id]);
  }
}

const PropGlbMesh = memo(function PropGlbMesh({
  itemId,
  variant,
  outline,
}: {
  readonly itemId: ItemId;
  readonly variant: ItemModelVariant;
  readonly outline: boolean;
}) {
  const url = ITEM_MODEL_URLS[itemId];
  const gltf = useDracoGLTF(url);
  const cfg = ITEM_VISUALS[itemId];

  const cloned = useMemo(() => gltf.scene.clone(true), [gltf.scene]);

  useLayoutEffect(() => {
    const tint = outline ? highlightColor(itemId) : null;
    cloned.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      node.castShadow = true;
      node.receiveShadow = true;
      if (node.material) {
        const bindEnv = (mat: Material) => {
          if (mat instanceof MeshStandardMaterial) registerEnvMaterial(mat, 0.95);
        };
        if (Array.isArray(node.material)) node.material.forEach(bindEnv);
        else bindEnv(node.material);
      }
      if (tint && node.material) {
        const applyEmissive = (mat: Material) => {
          if (mat instanceof MeshStandardMaterial) registerEnvMaterial(mat, 0.95);
          const m = mat as Material & { emissive?: { set: (c: string) => void }; emissiveIntensity?: number };
          if (m.emissive) {
            m.emissive.set(tint);
            m.emissiveIntensity = 0.14;
          }
        };
        if (Array.isArray(node.material)) {
          node.material = node.material.map((mat) => {
            const copy = mat.clone();
            applyEmissive(copy);
            return copy;
          });
        } else {
          const copy = node.material.clone();
          applyEmissive(copy);
          node.material = copy;
        }
      }
    });
  }, [cloned, itemId, outline, variant]);

  if (variant === "hand") {
    return (
      <group
        position={cfg.handOffset as [number, number, number]}
        rotation={cfg.handRotation as [number, number, number]}
        scale={cfg.handScale}
      >
        <primitive object={cloned} dispose={null} />
      </group>
    );
  }

  if (variant === "back") {
    return (
      <group position={[0, -0.02, 0.04]} rotation={[0, 0, 0]} scale={0.95}>
        <primitive object={cloned} dispose={null} />
      </group>
    );
  }

  if (variant === "telekinesis") {
    return (
      <group
        position={(cfg.telekinesisOffset ?? [0, 0, 0]) as [number, number, number]}
        rotation={(cfg.telekinesisRotation ?? [0, 0, 0]) as [number, number, number]}
        scale={cfg.telekinesisScale}
      >
        <primitive object={cloned} dispose={null} />
      </group>
    );
  }

  return (
    <group scale={cfg.worldScale}>
      <primitive object={cloned} dispose={null} />
    </group>
  );
});

export const ItemModel = memo(function ItemModel({
  itemId,
  outline = false,
  variant = "world",
}: {
  readonly itemId: string;
  readonly outline?: boolean;
  readonly variant?: ItemModelVariant;
}) {
  if (!isItemId(itemId)) return null;
  return (
    <Suspense fallback={null}>
      <PropGlbMesh itemId={itemId} variant={variant} outline={outline} />
    </Suspense>
  );
});
