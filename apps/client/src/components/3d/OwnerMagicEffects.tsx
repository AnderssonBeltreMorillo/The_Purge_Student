import type { AttackStyle } from "@purge/shared";
import { createPortal, useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  Group,
  NormalBlending,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  type Object3D,
} from "three";
import { ItemModel } from "./ItemModel";

let sharedSmokeTex: CanvasTexture | null = null;

function getSmokeTexture(): CanvasTexture {
  if (sharedSmokeTex) return sharedSmokeTex;
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.35, "rgba(255,255,255,0.72)");
    grad.addColorStop(0.7, "rgba(255,255,255,0.22)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  sharedSmokeTex = tex;
  return tex;
}

interface PuffSeed {
  readonly phase: number;
  readonly speed: number;
  readonly angle: number;
  readonly radius: number;
  readonly rise: number;
  readonly size: number;
  readonly dark: boolean;
}

const HAND_PUFF_SEEDS: readonly PuffSeed[] = Array.from({ length: 18 }, (_, i) => {
  // 13 partículas verde esmeralda brillante predominantes + 5 de humo negro de contraste alrededor
  const dark = i >= 13;
  return {
    phase: (i * 0.37) % 1,
    speed: dark ? 0.55 + (i % 3) * 0.14 : 0.72 + (i % 5) * 0.16,
    angle: (i * 2.39996) % (Math.PI * 2),
    radius: dark ? 0.085 + (i % 3) * 0.025 : 0.03 + (i % 4) * 0.018,
    rise: dark ? 0.24 : 0.28,
    size: dark ? 0.21 : 0.135 + (i % 3) * 0.03,
    dark,
  };
});

function HandSmokeCluster({
  worldScale,
  flareRef,
}: {
  worldScale: number;
  flareRef: React.RefObject<number>;
}): React.JSX.Element {
  const spritesRef = useRef<Array<Sprite | null>>([]);
  const coreRef = useRef<Sprite>(null);
  const invScale = 1 / Math.max(0.0005, worldScale);

  const materials = useMemo(() => {
    const map = getSmokeTexture();
    const emeraldBright = new SpriteMaterial({
      map,
      color: new Color("#00ff66"),
      transparent: true,
      opacity: 0.72,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const emeraldDeep = new SpriteMaterial({
      map,
      color: new Color("#10b981"),
      transparent: true,
      opacity: 0.62,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const darkMist = new SpriteMaterial({
      map,
      color: new Color("#070a08"),
      transparent: true,
      opacity: 0.26,
      blending: NormalBlending,
      depthWrite: false,
    });
    const core = new SpriteMaterial({
      map,
      color: new Color("#4ade80"),
      transparent: true,
      opacity: 0.78,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    return { emeraldBright, emeraldDeep, darkMist, core };
  }, []);

  useEffect(() => () => {
    materials.emeraldBright.dispose();
    materials.emeraldDeep.dispose();
    materials.darkMist.dispose();
    materials.core.dispose();
  }, [materials]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const flare = flareRef.current ?? 0;
    const boost = 1 + flare * 1.15;

    if (coreRef.current) {
      const pulse = (0.16 + Math.sin(t * 7) * 0.025) * boost * invScale;
      coreRef.current.scale.set(pulse, pulse, 1);
      materials.core.opacity = Math.min(1, 0.72 + flare * 0.28);
    }

    materials.emeraldBright.opacity = Math.min(1, 0.68 + flare * 0.3);
    materials.emeraldDeep.opacity = Math.min(0.95, 0.56 + flare * 0.3);

    for (let i = 0; i < HAND_PUFF_SEEDS.length; i += 1) {
      const sprite = spritesRef.current[i];
      if (!sprite) continue;
      const seed = HAND_PUFF_SEEDS[i];
      const life = (t * seed.speed + seed.phase) % 1;
      const theta = seed.angle + t * (seed.dark ? -1.1 : 1.7);
      const r = (seed.radius + life * 0.04) * invScale;
      // En el hueso de la mano local Y apunta hacia los dedos; la envolvente rodea la palma y sube ligeramente.
      sprite.position.set(
        Math.cos(theta) * r,
        (0.05 + life * seed.rise * 0.45) * invScale,
        (Math.sin(theta) * r) - life * seed.rise * 0.45 * invScale,
      );
      const env = Math.sin(life * Math.PI);
      const s = seed.size * (0.65 + env * 0.75) * (seed.dark ? 1 + flare * 0.25 : boost) * invScale;
      sprite.scale.set(s, s, 1);
    }
  });

  return (
    <group name="OWNER_HAND_SMOKE">
      <sprite ref={coreRef} material={materials.core} position={[0, 0.06 * invScale, 0]} />
      {HAND_PUFF_SEEDS.map((seed, idx) => (
        <sprite
          key={idx}
          ref={(el) => { spritesRef.current[idx] = el; }}
          material={seed.dark ? materials.darkMist : idx % 2 === 0 ? materials.emeraldBright : materials.emeraldDeep}
        />
      ))}
    </group>
  );
}

/**
 * Efecto de humo mágico verde esmeralda predominante con capa leve de humo negro
 * en ambas manos + destello verde lanzado hacia adelante al atacar.
 */
export function OwnerHandMagicEffects({
  leftHand,
  rightHand,
  handWorldScale,
  attackAt,
  attackStyle,
  isDead = false,
}: {
  readonly leftHand: Object3D | null;
  readonly rightHand: Object3D | null;
  readonly handWorldScale: number;
  readonly attackAt?: number;
  readonly attackStyle?: AttackStyle;
  readonly isDead?: boolean;
}): React.JSX.Element | null {
  const flareRef = useRef(0);
  const burstProgressRef = useRef(1);
  const lastAttackAtRef = useRef(attackAt ?? 0);
  const burstGroupRef = useRef<Group>(null);
  const burstCoreRef = useRef<Sprite>(null);
  const burstShadowRef = useRef<Sprite>(null);

  const burstMats = useMemo(() => {
    const map = getSmokeTexture();
    return {
      glow: new SpriteMaterial({
        map,
        color: new Color("#00ff66"),
        transparent: true,
        opacity: 0,
        blending: AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
      shadow: new SpriteMaterial({
        map,
        color: new Color("#070a08"),
        transparent: true,
        opacity: 0,
        blending: NormalBlending,
        depthWrite: false,
      }),
    };
  }, []);

  useEffect(() => () => {
    burstMats.glow.dispose();
    burstMats.shadow.dispose();
  }, [burstMats]);

  useFrame((_, dt) => {
    const nextAttack = attackAt ?? 0;
    if (nextAttack > 0 && nextAttack !== lastAttackAtRef.current) {
      lastAttackAtRef.current = nextAttack;
      flareRef.current = 1;
      burstProgressRef.current = 0;
    }

    if (flareRef.current > 0) {
      flareRef.current = Math.max(0, flareRef.current - dt * 1.9);
    }

    const group = burstGroupRef.current;
    if (group) {
      if (burstProgressRef.current < 1) {
        burstProgressRef.current = Math.min(1, burstProgressRef.current + dt / 0.42);
        const p = burstProgressRef.current;
        const reach = attackStyle === "magic_unarmed" ? 2.45 : 1.75;
        group.visible = true;
        group.position.set(0, 1.32, -0.35 - p * reach);
        const fade = Math.sin(p * Math.PI);
        const scale = (attackStyle === "magic_unarmed" ? 0.58 : 0.42) * (0.7 + p * 0.9);
        if (burstCoreRef.current) burstCoreRef.current.scale.set(scale, scale, 1);
        if (burstShadowRef.current) burstShadowRef.current.scale.set(scale * 1.45, scale * 1.45, 1);
        burstMats.glow.opacity = fade * 0.92;
        burstMats.shadow.opacity = fade * 0.3;
      } else {
        group.visible = false;
        burstMats.glow.opacity = 0;
        burstMats.shadow.opacity = 0;
      }
    }
  });

  if (isDead) return null;

  return (
    <>
      {leftHand && createPortal(
        <HandSmokeCluster worldScale={handWorldScale} flareRef={flareRef} />,
        leftHand,
      )}
      {rightHand && createPortal(
        <HandSmokeCluster worldScale={handWorldScale} flareRef={flareRef} />,
        rightHand,
      )}
      <group ref={burstGroupRef} visible={false} name="OWNER_MAGIC_BURST">
        <sprite ref={burstShadowRef} material={burstMats.shadow} />
        <sprite ref={burstCoreRef} material={burstMats.glow} />
      </group>
    </>
  );
}

/**
 * Telequinesis exclusiva del propietario:
 * El arma levita frente al pecho/mano rodeada de aura verde con toque oscuro y
 * sale lanzada hacia adelante al atacar antes de regresar a levitar.
 */
export function TelekineticWeapon({
  itemId,
  attackAt,
  attackStyle,
}: {
  readonly itemId: string;
  readonly attackAt?: number;
  readonly attackStyle?: AttackStyle;
}): React.JSX.Element {
  const rootRef = useRef<Group>(null);
  const itemWrapRef = useRef<Group>(null);
  const auraSpritesRef = useRef<Array<Sprite | null>>([]);
  const strikeProgressRef = useRef(1);
  const lastAttackAtRef = useRef(attackAt ?? 0);

  const auraMats = useMemo(() => {
    const map = getSmokeTexture();
    return {
      green: new SpriteMaterial({
        map,
        color: new Color("#00ff66"),
        transparent: true,
        opacity: 0.65,
        blending: AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
      emerald: new SpriteMaterial({
        map,
        color: new Color("#10b981"),
        transparent: true,
        opacity: 0.55,
        blending: AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
      dark: new SpriteMaterial({
        map,
        color: new Color("#070a08"),
        transparent: true,
        opacity: 0.28,
        blending: NormalBlending,
        depthWrite: false,
      }),
    };
  }, []);

  useEffect(() => () => {
    auraMats.green.dispose();
    auraMats.emerald.dispose();
    auraMats.dark.dispose();
  }, [auraMats]);

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    const nextAttack = attackAt ?? 0;
    if (nextAttack > 0 && nextAttack !== lastAttackAtRef.current && attackStyle === "telekinesis") {
      lastAttackAtRef.current = nextAttack;
      strikeProgressRef.current = 0;
    }

    let surge = 0;
    if (strikeProgressRef.current < 1) {
      strikeProgressRef.current = Math.min(1, strikeProgressRef.current + dt / 0.56);
      const p = strikeProgressRef.current;
      // 0..0.38: proyecta rápido hacia el frente; 0.38..1: regresa suavemente a levitar.
      surge = p < 0.38 ? Math.sin((p / 0.38) * (Math.PI / 2)) : Math.cos(((p - 0.38) / 0.62) * (Math.PI / 2));
    }

    if (rootRef.current) {
      const bob = Math.sin(t * 3.1) * 0.065;
      rootRef.current.position.set(
        0.30 * (1 - surge * 0.75),
        1.34 + bob * (1 - surge * 0.5),
        -0.66 - surge * 1.75,
      );
    }

    if (itemWrapRef.current) {
      itemWrapRef.current.rotation.set(
        0.25 + surge * 1.15,
        t * 1.45 + surge * Math.PI * 2,
        Math.sin(t * 2.1) * 0.16,
      );
    }

    auraMats.green.opacity = 0.55 + surge * 0.4;
    auraMats.emerald.opacity = 0.48 + surge * 0.35;

    for (let i = 0; i < 8; i += 1) {
      const s = auraSpritesRef.current[i];
      if (!s) continue;
      const isDark = i >= 6;
      const angle = t * (isDark ? -1.5 : 2.3) + (i * Math.PI * 2) / 6;
      const radius = (isDark ? 0.26 : 0.20) + surge * 0.08;
      s.position.set(
        Math.cos(angle) * radius,
        Math.sin(t * 2.6 + i) * 0.09,
        Math.sin(angle) * radius,
      );
      const sz = (isDark ? 0.34 : 0.24) * (1 + surge * 0.5);
      s.scale.set(sz, sz, 1);
    }
  });

  return (
    <group ref={rootRef} position={[0.30, 1.34, -0.66]} name="OWNER_TELEKINETIC_WEAPON">
      <group ref={itemWrapRef} scale={0.9}>
        <ItemModel itemId={itemId} />
      </group>
      {Array.from({ length: 8 }, (_, i) => (
        <sprite
          key={i}
          ref={(el) => { auraSpritesRef.current[i] = el; }}
          material={i >= 6 ? auraMats.dark : i % 2 === 0 ? auraMats.green : auraMats.emerald}
        />
      ))}
    </group>
  );
}
