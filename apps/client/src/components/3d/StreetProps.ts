import type { ModelBuilder } from "./LowPoly";

export function palm(m: ModelBuilder, x: number, z: number, height: number, y = 0): void {
  m.tube("#936340", [x, y + height / 2, z], 0.138, 0.225, height, undefined, 6);
  for (let i = 0; i < 7; i++) {
    m.at([x, y + height, z], i * Math.PI * 2 / 7, () => {
      const tilt = i % 2 ? 0.21 : -0.27;
      m.orb(i % 2 ? "#45a850" : "#92c84b", [1.06, tilt, 0], [2.91, 0.45, 0.95], [0, 0, tilt]);
    });
  }
}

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
  palm(m, 0, 0, 4.45, 1.03);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    const color = i % 3 === 0 ? "#ed8977" : i % 2 ? "#558f38" : "#96bd46";
    m.orb(color, [Math.sin(a) * radius * 0.72, 0.586, Math.cos(a) * radius * 0.72], [1.36, 0.97, 1.23]);
  }
}
