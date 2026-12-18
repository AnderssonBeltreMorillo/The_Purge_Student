import { memo, useEffect, useMemo } from "react";
import {
  BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, Euler,
  Float32BufferAttribute, IcosahedronGeometry, Matrix4, MeshStandardMaterial,
  Quaternion, SRGBColorSpace, Vector3,
} from "three";

type Triple = [number, number, number];
const cube = new BoxGeometry();
const gem = new IcosahedronGeometry(0.5);
const paint = new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.86 });

/**
 * Bake all rigid parts into a single vertex-coloured draw. The same material
 * serves the bus, architecture, props and each individual animation bone.
 */
export class ModelBuilder {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private frame = new Matrix4();

  at(position: Triple, yaw: number, draw: () => void): void {
    const parent = this.frame;
    this.frame = parent.clone().multiply(new Matrix4().makeRotationY(yaw).setPosition(...position));
    draw();
    this.frame = parent;
  }

  shape(geometry: BufferGeometry, color: string, position: Triple, size: Triple, rotation: Triple = [0, 0, 0]): void {
    const local = new Matrix4().compose(
      new Vector3(...position), new Quaternion().setFromEuler(new Euler(...rotation)), new Vector3(...size),
    ).premultiply(this.frame);
    const vertices = geometry.getAttribute("position");
    const indices = geometry.index;
    const point = new Vector3();
    const { r, g, b } = new Color(color);
    for (let i = 0; i < (indices?.count ?? vertices.count); i++) {
      point.fromBufferAttribute(vertices, indices ? indices.getX(i) : i).applyMatrix4(local);
      this.positions.push(point.x, point.y, point.z);
      this.colors.push(r, g, b);
    }
  }

  box(color: string, position: Triple, size: Triple, rotation?: Triple): void {
    this.shape(cube, color, position, size, rotation);
  }

  orb(color: string, position: Triple, size: Triple, rotation?: Triple): void {
    this.shape(gem, color, position, size, rotation);
  }

  tube(color: string, position: Triple, top: number, bottom: number, height: number, rotation?: Triple, sides = 8): void {
    this.shape(new CylinderGeometry(top, bottom, height, sides), color, position, [1, 1, 1], rotation);
  }

  /** Closed elliptical lathe, bottom-up: height, lateral radius, depth radius. */
  contour(color: string, profile: Triple[], sides = 8): void {
    const vertices: number[] = [];
    const indices: number[] = [];
    profile.forEach(([y, width, depth], row) => {
      for (let i = 0; i < sides; i++) {
        const a = ((i + 0.5) * Math.PI * 2) / sides;
        vertices.push(width * Math.sin(a), y, depth * Math.cos(a));
        const p = row * sides + i;
        const q = row * sides + ((i + 1) % sides);
        if (row) indices.push(p - sides, q - sides, p, q - sides, q, p);
        if (i > 0 && i < sides - 1) {
          if (row === 0) indices.push(0, q, p);
          if (row === profile.length - 1) indices.push(row * sides, p, q);
        }
      }
    });
    const geo = new BufferGeometry();
    geo.setAttribute("position", new Float32BufferAttribute(vertices, 3));
    geo.setIndex(indices);
    this.shape(geo, color, [0, 0, 0], [1, 1, 1]);
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(this.colors, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

export function bake(draw: (model: ModelBuilder) => void): BufferGeometry {
  const model = new ModelBuilder();
  draw(model);
  return model.build();
}

export const PaintedMesh = memo(function PaintedMesh({ geometry, cast = true }: {
  geometry: BufferGeometry;
  cast?: boolean;
}) {
  // Geometry can be shared across seats, players, or drops; the owner disposes it.
  return <mesh geometry={geometry} material={paint} castShadow={cast} receiveShadow dispose={null} />;
});

export function useOwnedGeometry(geometry: BufferGeometry): BufferGeometry {
  useEffect(() => () => geometry.dispose(), [geometry]);
  return geometry;
}

export const Sign = memo(function Sign({
  text, position, yaw = 0, width = 3, height = 0.6,
  color = "#0d3888", ink = "#ffffff",
}: {
  text: string;
  position: Triple;
  yaw?: number;
  width?: number;
  height?: number;
  color?: string;
  ink?: string;
}) {
  const map = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = Math.round(512 * height / width);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 ${Math.round(canvas.height * 0.65)}px Arial, sans-serif`;
      ctx.fillText(text, 256, canvas.height * 0.53, 470);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  }, [text, width, height, color, ink]);
  useEffect(() => () => map.dispose(), [map]);
  return (
    <mesh position={position} rotation={[0, yaw, 0]}>
      <planeGeometry args={[width, height]} />
      <meshBasicMaterial map={map} toneMapped={false} />
    </mesh>
  );
});
