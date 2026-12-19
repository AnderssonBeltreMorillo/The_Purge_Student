import type { ModelBuilder } from "./LowPoly";

export function streetlight(m: ModelBuilder, x: number, z: number, side: number): void {
  m.tube("#405673", [x, 2.35, z], 0.061, 0.111, 4.7, undefined, 6);
  m.box("#405673", [x - side * 0.49, 4.69, z], [1.12, 0.111, 0.13]);
  m.box("#fff3b3", [x - side * 0.85, 4.615, z], [0.46, 0.086, 0.3]);
}

export function bench(m: ModelBuilder, x: number, z: number, yaw: number): void {
  m.at([x, 0, z], yaw, () => {
    for (const s of [-1, 1]) m.box("#213951", [s * 0.77, 0.23, 0], [0.087, 0.46, 0.49]);
    m.box("#bd774a", [0, 0.47, 0], [2, 0.09, 0.51]);
    m.box("#d69154", [0, 0.722, -0.233], [2, 0.46, 0.081], [-0.091, 0, 0]);
  });
}

export function island(m: ModelBuilder, radius: number): void {
  m.tube("#f1ece2", [0, 0.138, 0], radius, radius, 0.27, undefined, 24);
  m.tube("#76ae51", [0, 0.28, 0], radius - 0.2, radius - 0.12, 0.13, undefined, 24);
  m.tube("#1261ab", [0, 0.61, 0], radius * 0.56, radius * 0.61, 0.61, undefined, 16);
  m.tube("#f6f8f5", [0, 0.97, 0], radius * 0.57, radius * 0.57, 0.17, undefined, 16);
}
