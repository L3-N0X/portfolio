import {
  BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, Float32BufferAttribute, GLSL3, Group, LatheGeometry, Mesh,
  ShaderMaterial, TubeGeometry, Vector2, Vector3, type IUniform,
} from "three";
import { propFrag, propVert } from "./shaders.ts";

export type Shared = Record<string, IUniform>;

export function propMaterial(shared: Shared, color: string, metal: number, rough: number) {
  return new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: propVert,
    fragmentShader: propFrag,
    uniforms: { ...shared, uBase: { value: new Color(color) }, uMetal: { value: metal }, uRough: { value: rough } },
  });
}

/** A cross-section along the arm: position, half width, half height, and how boxy it is (2 = ellipse). */
type Slice = [z: number, y: number, w: number, h: number, box?: number];

/** Skins a smooth body over cross-sections, the way a cartridge shell is actually shaped. */
function loft(slices: Slice[], around = 56, along = 14) {
  const cr = (a: number, b: number, c: number, d: number, t: number) =>
    0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  const full = slices.map((s) => [s[0], s[1], s[2], s[3], s[4] ?? 2] as number[]);
  const rows: number[][] = [];
  for (let i = 0; i < full.length - 1; i++) {
    const [a, b, c, d] = [full[Math.max(0, i - 1)], full[i], full[i + 1], full[Math.min(full.length - 1, i + 2)]];
    for (let k = 0; k < along; k++) rows.push(b.map((_, j) => cr(a[j], b[j], c[j], d[j], k / along)));
  }
  rows.push(full[full.length - 1]);
  // Close both ends
  const [first, end] = [full[0], full[full.length - 1]];
  rows.unshift([first[0], first[1], 0, 0, 2]);
  rows.push([end[0], end[1], 0, 0, 2]);
  const pos: number[] = [], idx: number[] = [];
  for (const [z, y, w, h, n] of rows)
    for (let k = 0; k < around; k++) {
      const t = (k / around) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      pos.push(Math.sign(c) * Math.abs(c) ** (2 / n) * Math.max(w, 1e-6), y + Math.sign(s) * Math.abs(s) ** (2 / n) * Math.max(h, 1e-6), z);
    }
  for (let r = 0; r < rows.length - 1; r++)
    for (let k = 0; k < around; k++) {
      const a = r * around + k, b = r * around + ((k + 1) % around);
      idx.push(a, a + around, b, b, a + around, b + around);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * A DJ cartridge in one slim piece on an S-shaped arm. The origin is the tip of
 * the diamond. Everything runs back along -z, away from the viewer.
 */
export function buildArm(shared: Shared) {
  const arm = new Group();
  const shell = propMaterial(shared, "#f1f1ee", 0, 0.07);
  const black = propMaterial(shared, "#0d0d10", 0, 0.1);
  const chrome = propMaterial(shared, "#d9dde2", 1, 0.09);
  const needle = propMaterial(shared, "#d9dde2", 1, 0.09);
  const accent = propMaterial(shared, "#ff5a00", 0, 0.07);
  const gem = propMaterial(shared, "#ffffff", 1, 0.02);
  /** Everything but the needle sits this much higher, so ridges fit under the cartridge. */
  const RAISE = 0.09;
  const add = (g: BufferGeometry, m: ShaderMaterial, f?: (o: Mesh) => void) => {
    const o = new Mesh(g, m);
    f?.(o);
    if (m !== gem && m !== needle) o.position.y += RAISE;
    arm.add(o);
  };
  const rod = (a: Vector3, b: Vector3, r0: number, r1: number, m: ShaderMaterial) => {
    const d = b.clone().sub(a);
    add(new CylinderGeometry(r1, r0, d.length(), 20), m, (o) => {
      o.position.copy(a).addScaledVector(d, 0.5);
      o.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), d.normalize());
    });
  };

  // Diamond, cantilever
  rod(new Vector3(0, 0, 0), new Vector3(0, 0.05, -0.004), 0.004, 0.017, gem);
  rod(new Vector3(0, 0.046, 0.014), new Vector3(0, 0.15 + RAISE, -0.34), 0.011, 0.018, needle);

  // Stylus unit: the replaceable coloured nose under the shell
  add(loft([[-0.1, 0.262, 0.004, 0.004], [-0.105, 0.262, 0.055, 0.03, 2.6], [-0.16, 0.25, 0.092, 0.058, 3], [-0.34, 0.225, 0.118, 0.088, 3.4], [-0.62, 0.232, 0.122, 0.09, 3.4], [-0.72, 0.25, 0.112, 0.07, 3], [-0.73, 0.25, 0.004, 0.004]]), accent);
  // Shell: narrow at the nose, waisted, round where it meets the arm
  add(loft([[-0.02, 0.345, 0.004, 0.004], [-0.026, 0.345, 0.05, 0.022, 2.4], [-0.09, 0.349, 0.088, 0.044, 2.8], [-0.3, 0.366, 0.126, 0.072, 3], [-0.7, 0.402, 0.142, 0.098, 3], [-1.2, 0.448, 0.134, 0.108, 2.7], [-1.75, 0.496, 0.116, 0.108, 2.2], [-2.1, 0.52, 0.112, 0.112, 2], [-2.12, 0.521, 0.004, 0.004]]), shell);
  // Inlay along the top and a seam where stylus unit and shell meet
  add(loft([[-0.42, 0.447, 0.004, 0.003], [-0.45, 0.45, 0.034, 0.008, 3], [-1.0, 0.532, 0.05, 0.01, 3], [-1.55, 0.588, 0.034, 0.008, 3], [-1.58, 0.589, 0.004, 0.003]]), black);
  add(loft([[-0.12, 0.306, 0.004, 0.004], [-0.13, 0.306, 0.08, 0.012, 3], [-0.36, 0.309, 0.121, 0.013, 3.2], [-0.72, 0.318, 0.123, 0.013, 3.2], [-0.74, 0.32, 0.004, 0.004]]), black);
  // Finger lift
  add(new TubeGeometry(new CatmullRomCurve3([new Vector3(-0.1, 0.44, -1.02), new Vector3(-0.23, 0.452, -0.99), new Vector3(-0.36, 0.476, -0.9), new Vector3(-0.44, 0.53, -0.78)]), 32, 0.0145, 12), chrome);
  // Bayonet collar with a knurled locking ring
  const turned = (z: number, pts: [number, number][], m: ShaderMaterial) =>
    add(new LatheGeometry(pts.map(([r, t]) => new Vector2(r, t)), 64), m, (o) => { o.rotation.x = -Math.PI / 2; o.position.set(0, 0.52, z); });
  turned(-2.08, [[0.1, 0], [0.128, 0.008], [0.132, 0.03], [0.132, 0.26], [0.126, 0.285], [0.09, 0.3]], chrome);
  for (let i = 0; i < 6; i++) turned(-2.13 - i * 0.032, [[0.131, 0], [0.139, 0.004], [0.139, 0.014], [0.131, 0.018]], black);

  // S-shaped tube
  add(new TubeGeometry(new CatmullRomCurve3([
    new Vector3(0, 0.52, -2.3), new Vector3(0, 0.525, -2.9), new Vector3(0.16, 0.56, -3.9), new Vector3(0.7, 0.68, -5.6),
    new Vector3(1.25, 0.84, -7.6), new Vector3(1.5, 1.05, -10.2), new Vector3(1.55, 1.3, -13.4), new Vector3(1.55, 1.7, -18),
  ]), 160, 0.078, 28), chrome);

  const group = new Group();
  group.add(arm);
  return { group, accent: accent.uniforms.uBase.value as Color };
}
