import {
  CircleGeometry, ClampToEdgeWrapping, Color, DataTexture, DataUtils, DoubleSide, GLSL3, Group, HalfFloatType,
  LatheGeometry, LinearFilter, LinearMipmapLinearFilter, MathUtils, Matrix3, Matrix4, Mesh, NoBlending, OrthographicCamera, PerspectiveCamera, Plane, PlaneGeometry,
  Quaternion, Raycaster, RepeatWrapping, RGBAFormat, Scene, ShaderMaterial, Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget, type Texture,
} from "three";
import { bakeRelief, bakeSide, R, sampleHeight, TEX_H, TEX_W, type Side } from "./bake.ts";
import { buildArm, propMaterial } from "./arm.ts";
import { discFrag, discVert, labelFrag, labelVert, shrinkFrag, shrinkVert } from "./shaders.ts";
import { etchRunout, printLabel } from "./print.ts";
import { SIDE_A, SIDE_B } from "../content.ts";

const TAU = Math.PI * 2;
const { lerp, clamp } = MathUtils;
const UP = new Vector3(0, 1, 0);
const DARK = new Color("#101013");
/** The arm always reaches in from the back right of the picture, in every shot. */
const ARM_YAW = -0.98;
/** How steeply it comes down. Low enough to pass under the titles; the relief makes room for it (`clear` in the shaders). */
const ARM_TILT = 0.06;
/** The picture is drawn this much larger and then shrunk, or reflections finer than a pixel turn into jagged specks. */
const FINE = 2;
/** The most pixels to draw per frame, before anything has proven slow. */
const BUDGET = 9e6;

type Rect = { l: number; t: number; r: number; b: number };
/** Where the page has room for the record, in pixels. Null means the shot is free to fill the screen. */
export type Room = (kind: string, index: number) => Rect | null;

/** A camera position on the way through the record. Everything between two shots is interpolated. */
type Shot = {
  rad: number; ang: number; y: number;
  quat: Quaternion; fov: number;
  shift: [number, number];
  focusR: number; focusW: number;
  amp: number; glow: number; key: number; ambient: number;
  fog: [number, number];
  /** Where the bottom shading starts (0 to 1 from the bottom) and how strong it is. */
  shade: [number, number];
  active: [number, number, number];
  arm: { r: number; ang: number; lift: number; scale: number; dark: number };
  side: 0 | 1;
};
type Setup = { pos: Vector3; look: Vector3; up?: Vector3 } & Omit<Shot, "rad" | "ang" | "y" | "quat">;

const cyl = (r: number, a: number, y: number) => new Vector3(Math.cos(a) * r, y, Math.sin(a) * r);

function shot({ pos, look, up = UP, ...rest }: Setup): Shot {
  const m = new Matrix4().lookAt(pos, look, up);
  return { rad: Math.hypot(pos.x, pos.z), ang: Math.atan2(pos.z, pos.x), y: pos.y, quat: new Quaternion().setFromRotationMatrix(m), ...rest };
}

/** Seconds the needle takes from hovering to touching the record. */
export const NEEDLE_DROP = 0.45;

export class Stage {
  readonly renderer: WebGLRenderer;
  readonly sides: Side[];
  readonly camera = new PerspectiveCamera(35, 1, 0.01, 80);
  rot = 0;
  /** Angle of the needle around the record, and its radius. */
  needle = { ang: -0.2, r: 5 };
  /** What the camera is focused on right now; lets drags feel one to one. */
  focus = { r: 4, w: 4 };
  private scene = new Scene();
  private record = new Group();
  private disc: Mesh<PlaneGeometry, ShaderMaterial>;
  private label: Mesh<CircleGeometry, ShaderMaterial>;
  private arm: ReturnType<typeof buildArm>;
  private maps: Texture[];
  private labels: Texture[];
  private shots: Shot[] = [];
  private bob = 0;
  private aspect = 1;
  private height = 1;
  private pointer = new Vector2();
  private parallax = new Vector2();
  private highlight = 0;
  private highlightTo = 0;
  private rise = 0;
  /** 1 while the needle is down in the sections before the first track, 0 while it hovers. */
  private down = 0;
  private dpr: number;
  private picture = new WebGLRenderTarget(1, 1, { samples: 2, minFilter: LinearFilter, magFilter: LinearFilter });
  private shrink: Mesh<PlaneGeometry, ShaderMaterial>;
  private flat = new OrthographicCamera();
  /** Drawing resolution, 1 is full. `pace` collects frame times to find out whether it is affordable. */
  private quality = 1;
  private pace = { sum: 0, n: 0, first: 0, done: false };
  private inverse = new Matrix4();
  private forward = new Vector3();

  constructor(canvas: HTMLCanvasElement, private stops: { kind: string; index: number }[], private room: Room) {
    const small = Math.min(innerWidth, innerHeight) < 600;
    this.dpr = Math.min(devicePixelRatio || 1, small ? 2 : 1.5);
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: "high-performance" });
    this.renderer.setClearColor(0, 0);
    this.sides = [bakeSide(SIDE_A.map((t) => t.id)), bakeSide(SIDE_B.map((t) => t.id))];

    this.maps = this.sides.map(({ heights }) => {
      const t = new DataTexture(bakeRelief(heights, DataUtils.toHalfFloat), TEX_W, TEX_H, RGBAFormat, HalfFloatType);
      t.wrapS = RepeatWrapping;
      t.wrapT = ClampToEdgeWrapping;
      t.minFilter = LinearMipmapLinearFilter;
      t.magFilter = LinearFilter;
      t.generateMipmaps = true;
      t.needsUpdate = true;
      this.renderer.initTexture(t); // upload now, not in the middle of the flip
      return t;
    });
    this.labels = [printLabel("A", SIDE_A.map((t) => t.title)), printLabel("B", SIDE_B.map((t) => t.title))];
    this.labels.forEach((t) => this.renderer.initTexture(t));

    this.shrink = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
      glslVersion: GLSL3, blending: NoBlending, depthTest: false, depthWrite: false, vertexShader: shrinkVert, fragmentShader: shrinkFrag,
      uniforms: { uPicture: { value: this.picture.texture }, uScreen: { value: new Vector2() } },
    }));
    this.shrink.frustumCulled = false;

    const shared = {
      uSky: { value: new Color() },
      uCam: { value: new Vector3() },
      uFog: { value: new Vector2(50, 80) },
      uKey: { value: 1 },
      uShade: { value: new Vector3(1, 0.5, 0) },
    };
    this.disc = new Mesh(
      new PlaneGeometry(1, 1, small ? 560 : 960, small ? 240 : 360),
      new ShaderMaterial({
        glslVersion: GLSL3, side: DoubleSide, blending: NoBlending,
        vertexShader: discVert(TEX_W, TEX_H), fragmentShader: discFrag(TEX_W, TEX_H),
        uniforms: {
          ...shared,
          uHeights: { value: this.maps[0] }, uEtch: { value: etchRunout() },
          uAmp: { value: 0 }, uActive: { value: new Vector3(0, 9, 1) }, uRot: { value: 0 },
          uR: { value: new Vector4(R.inner, R.outer, R.edge, R.label) },
          uFocus: { value: new Vector2(4, 6) }, uGlow: { value: 0 }, uAmbient: { value: 0.5 },
          uCamL: { value: new Vector3() }, uM: { value: new Matrix3() },
          uBand: { value: new Vector3() }, uBandColor: { value: new Color() },
          uNeedle: { value: new Vector4(0, 0, 1, 0) }, uNeedleSize: { value: 1 }, uNeedleLift: { value: 1 },
          uNeedleY: { value: 0 }, uNeedleTilt: { value: 0 }, uFine: { value: 1 }, uRows: { value: small ? 240 : 360 },
        },
      }),
    );
    this.disc.frustumCulled = false;
    this.label = new Mesh(
      new CircleGeometry(R.label + 0.02, 160).rotateX(-Math.PI / 2),
      new ShaderMaterial({
        glslVersion: GLSL3, blending: NoBlending, vertexShader: labelVert, fragmentShader: labelFrag,
        uniforms: { ...shared, uMap: { value: this.labels[0] }, uPaper: { value: new Color("#ff5a00") } },
      }),
    );
    this.label.position.y = 0.012;
    // Spindle: short, with a rounded tip
    const pin = [[0.074, 0], [0.074, 0.13], [0.07, 0.16], [0.056, 0.187], [0.033, 0.203], [0, 0.209]].map(([r, y]) => new Vector2(r, y));
    const spindle = new Mesh(new LatheGeometry(pin, 48), propMaterial(shared, "#dfe3e8", 1, 0.08));
    this.arm = buildArm(shared);
    this.record.add(this.disc, this.label, spindle);
    this.scene.add(this.record, this.arm.group);
    this.resize();
  }

  band = (i: number, side = 0) => this.sides[side].bands[i];

  resize() {
    const w = innerWidth;
    this.height = this.renderer.domElement.clientHeight || innerHeight;
    this.aspect = w / this.height;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, this.height, false);
    this.sharpen();
    this.shots = this.stops.map((s) => {
      const shot = this.frame(s.kind, s.index);
      return this.aspect < 0.85 && ["place", "sideb", "contact"].includes(s.kind) ? this.behindText(shot, s.kind, s.index) : shot;
    });
  }

  /** Sizes the picture everything is drawn into. */
  private sharpen() {
    const { width, height } = this.renderer.domElement;
    const fine = Math.min(FINE, Math.max(1, Math.sqrt(BUDGET / (width * height)))) * this.quality;
    this.picture.setSize(Math.round(width * fine), Math.round(height * fine));
    this.disc.material.uniforms.uFine.value = fine;
    this.shrink.material.uniforms.uScreen.value.set(width, height);
  }

  /** The shot list. */
  private frame(kind: string, i: number): Shot {
    const tall = this.aspect < 0.85;
    const base = { shift: [0, 0] as [number, number], fog: [60, 80] as [number, number], active: [0, 9, 1] as [number, number, number], key: 1, side: 0 as const };
    const parked = { r: 5.4, ang: 0.05, lift: 4, scale: 0.8, dark: 0 };

    if (kind === "track") {
      const b = this.band(i), w = b.width;
      const d = (tall ? 3.3 : 3) * w;
      return shot({
        ...base,
        // Well above the highest ridge (0.4 w), so nothing can ever block the view.
        pos: new Vector3(b.mid - w * (tall ? 0.1 : i ? 0.32 : 0.46), w * 0.74, 0),
        look: cyl(b.mid - w * (tall ? 0.15 : i ? 0.8 : 1.12), (-3.4 * w) / b.mid, w * (tall ? 0.3 : 0.4)),
        fov: tall ? 62 : 46, shift: tall ? [0, -0.27] : [0, 0],
        focusR: b.mid, focusW: w * 1.5, amp: i < 2 ? 0.5 : 0.55, glow: 0.55, key: 0.42, ambient: 0.3,
        fog: [w * 3 + 1, w * 7 + 6.5], shade: [tall ? 0.62 : 0.56, 0.82],
        active: [b.r0, b.r1, 0.55],
        arm: { r: b.mid + w / 14, ang: -d / b.mid, lift: 0, scale: w * 0.62, dark: 1 },
      });
    }
    if (kind === "place") {
      // Hovers over the record until there is sound. Upright screens have room for it on the far side only.
      const riding = (r: number, ang: number, rTall: number, angTall: number) =>
        ({ r: tall ? rTall : r, ang: tall ? angTall : ang, lift: 0.3, scale: 0.8, dark: 0 });
      const views: Partial<Setup>[] = [
        // BMW: low over the whole record
        { pos: cyl(tall ? 9.4 : 8.6, 0.62, tall ? 2.5 : 1.75), look: new Vector3(0, tall ? 0.5 : 0.35, 0), fov: tall ? 52 : 38, shift: tall ? [0, -0.36] : [0, -0.1], arm: riding(5.05, 0.36, 3, -2.32) },
        // THD: close to the label
        { pos: cyl(tall ? 5.6 : 4.9, 1.9, tall ? 1.9 : 1.5), look: cyl(1.1, -1.0, 0.25), fov: tall ? 60 : 44, shift: tall ? [0, -0.32] : [-0.42, 0.02], arm: riding(3.8, -0.62, 3, -0.97) },
        // JustNele: from above, close to the needle
        { pos: cyl(tall ? 9.2 : 8.2, 0.34, tall ? 4.2 : 2.5), look: cyl(tall ? 3.4 : 2.6, -0.2, 0), fov: tall ? 52 : 40, shift: tall ? [0, -0.3] : [-0.16, 0.34], arm: riding(5.2, -0.27, 4.3, -1.9) },
      ];
      return shot({ ...base, focusR: 4.6, focusW: 3, amp: 0.95, glow: 0.5, ambient: 0.4, shade: [tall ? 0.6 : 0.5, 0.8], ...views[i] } as Setup);
    }
    if (kind === "pressing") {
      const room = this.room(kind, i), H = this.height, W = H * this.aspect;
      const box = room ?? { l: 0, t: 0, r: W, b: H };
      const px = Math.max(40, Math.min(box.r - box.l, box.b - box.t) / 2);
      const fov = 42;
      const y = ((R.edge + 0.05) * (H / 2)) / (Math.tan((fov * Math.PI) / 360) * px);
      return shot({
        ...base, pos: new Vector3(0, y, 0.02), look: new Vector3(), up: new Vector3(0, 0, -1), fov,
        shift: [-((box.l + box.r) / W - 1), (box.t + box.b) / H - 1],
        focusR: 4.2, focusW: 5, amp: 0.7, glow: 0.25, ambient: 0.2, shade: [0.5, 0], arm: { ...parked },
      });
    }
    if (kind === "sideb")
      return shot({
        ...base, pos: cyl(tall ? 8.6 : 8.4, 2.1, tall ? 2.1 : 2.3), look: new Vector3(0, tall ? 0.3 : 0.25, 0),
        fov: tall ? 54 : 40, shift: tall ? [0, -0.4] : [0, 0], focusR: 5, focusW: 3, amp: 0.8, glow: 0.45, ambient: 0.38,
        shade: [tall ? 0.72 : 0.56, 0.84], arm: { ...parked }, side: 1,
      });
    if (kind === "contact")
      return shot({
        ...base, pos: cyl(4.5, 1.35, 1.35), look: cyl(0.6, 1.5, 0.3), fov: tall ? 66 : 46, shift: tall ? [0, -0.3] : [-0.62, 0.02],
        focusR: 2.6, focusW: 1.2, amp: 0.6, glow: 0.4, key: 0.6, ambient: 0.3, shade: [0.5, 0.72], arm: { ...parked }, side: 1,
      });

    // Hero. On phones the record has to fit between the name and the text.
    const hero = (far: number) => shot({
      ...base, pos: cyl(tall ? 14 * far : 10.6, 1.18, tall ? 10.5 * far : 7.2), look: new Vector3(), fov: tall ? 44 : 38,
      shift: tall ? [0, 0] : [-0.4, 0.3], focusR: 4, focusW: 5, amp: 0.4, glow: 0.12, ambient: 0.16, shade: [0.5, 0],
      arm: { r: 5.35, ang: -1.5, lift: 0.35, scale: tall ? 0.95 : 0.86, dark: 0 },
    });
    const room = this.room(kind, i);
    if (!tall || !room) return hero(1);
    for (let far = 0.95; ; far *= 1.04) {
      const s = hero(far), e = this.extent(s), need = room.b - room.t;
      if (e.b - e.t > need && far < 2.4) continue;
      s.shift = [0, (2 * (room.b - e.b)) / this.height];
      return s;
    }
  }

  /**
   * On upright screens white text sits on the record, so the record has to be there:
   * its far edge goes right below the title, and the camera moves in until vinyl
   * covers the whole width from the first line of text to the bottom.
   */
  private behindText(s: Shot, kind: string, index: number): Shot {
    const room = this.room(kind, index);
    if (!room) return s;
    const cam = new PerspectiveCamera(s.fov, this.aspect, 0.01, 100), ray = new Raycaster(), hit = new Vector3(), floor = new Plane(UP, 0);
    for (let k = 0; k < 40; k++) {
      s.shift = [0, (2 * (room.t - this.extent(s).t)) / this.height];
      cam.position.copy(cyl(s.rad, s.ang, s.y));
      cam.quaternion.copy(s.quat);
      cam.updateMatrixWorld();
      const covered = [room.b - 24, (room.b + this.height) / 2, this.height].every((y) => [-1, 1].every((x) => {
        ray.setFromCamera(new Vector2(x, 1 - (2 * y) / this.height + s.shift[1]), cam);
        return ray.ray.intersectPlane(floor, hit) && Math.hypot(hit.x, hit.z) < R.edge - 0.1;
      }));
      if (covered) break;
      s.rad *= 0.95;
      s.y *= 0.98;
    }
    return s;
  }

  /** Where the needle will be once a section has settled. */
  needleAt = (stop: number) => this.shots[stop].arm.ang;

  /** Top and bottom edge of the record on screen for an unshifted shot, in pixels. */
  private extent(s: Shot) {
    const cam = new PerspectiveCamera(s.fov, this.aspect, 0.01, 100);
    cam.position.copy(cyl(s.rad, s.ang, s.y));
    cam.quaternion.copy(s.quat);
    cam.updateMatrixWorld();
    let t = Infinity, b = -Infinity;
    for (let i = 0; i < 64; i++) {
      const at = cyl(R.edge, (i / 64) * TAU, 0);
      if (at.clone().applyMatrix4(cam.matrixWorldInverse).z > -0.1) continue; // behind the camera
      const y = (1 - at.project(cam).y) * 0.5 * this.height;
      t = Math.min(t, y);
      b = Math.max(b, y);
    }
    return { t, b };
  }

  /** Opening move: the record comes up from below, in front of the name. */
  enter() { this.rise = 1; }

  setPointer(x: number, y: number) { this.pointer.set(x, y); }

  setHighlight(i: number | null, color?: string) {
    this.highlightTo = i === null ? 0 : 1;
    if (i === null) return;
    const u = this.disc.material.uniforms;
    const b = this.band(i, u.uHeights.value === this.maps[1] ? 1 : 0);
    u.uBand.value.x = b.r0;
    u.uBand.value.y = b.r1;
    u.uBandColor.value.set(color!);
  }

  /** Which track is under the pointer, or null. */
  pick(x: number, y: number): number | null {
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(x, y), this.camera);
    const hit = ray.ray.intersectPlane(new Plane(UP, 0), new Vector3());
    if (!hit) return null;
    const r = Math.hypot(hit.x, hit.z);
    const i = this.sides[0].bands.findIndex((b) => r >= b.r0 && r <= b.r1);
    return i < 0 ? null : i;
  }

  /**
   * How far the record turns when a hand on it moves between two points on the screen, in radians.
   * It follows the vinyl under the pointer, so the far side turns the other way than the near side.
   */
  twist(x0: number, y0: number, x1: number, y1: number) {
    const ray = new Raycaster(), floor = new Plane(UP, 0), hit = new Vector3();
    const at = (x: number, y: number) => {
      // Above the horizon there is no record, so reach for its far edge instead.
      for (let v = 1 - (y / this.height) * 2; v > -1.1; v -= 0.02) {
        ray.setFromCamera(new Vector2((x / innerWidth) * 2 - 1, v), this.camera);
        if (ray.ray.intersectPlane(floor, hit) && Math.hypot(hit.x, hit.z) < R.edge * 2) return { ang: Math.atan2(hit.z, hit.x), r: Math.hypot(hit.x, hit.z) };
      }
      return null;
    };
    const a = at(x0, y0), b = at(x1, y1);
    if (!a || !b) return 0;
    let d = b.ang - a.ang;
    d -= Math.round(d / TAU) * TAU;
    // Tiny moves next to the spindle would whirl the record around.
    return clamp(d * Math.min(1, Math.min(a.r, b.r) / R.label), -0.5, 0.5);
  }

  render(p: number, dt: number, sky: Color, accent: Color, still: boolean, down: boolean) {
    const n = this.shots.length;
    const i = clamp(Math.floor(p), 0, n - 1), j = Math.min(i + 1, n - 1);
    const a = this.shots[i], b = this.shots[j];
    const f = clamp(p - i, 0, 1), t = f * f * (3 - 2 * f);
    const mix = (k: "fov" | "amp" | "glow" | "key" | "ambient" | "focusR") => lerp(a[k], b[k], t);
    const hop = Math.sin(Math.PI * t);
    const u = this.disc.material.uniforms;
    const tracks = this.stops[i].kind === "track" && this.stops[j].kind === "track";
    this.rise = this.rise < 0.0005 ? 0 : this.rise * Math.exp(-Math.min(dt, 0.04) * 3.2);

    // Camera
    const fw = Math.exp(lerp(Math.log(a.focusW), Math.log(b.focusW), t)) * (1 + (tracks ? hop * 1.6 : 0));
    const jump = tracks ? hop * (0.25 + (a.focusW + b.focusW) * 0.35) : 0;
    let da = b.ang - a.ang;
    da -= Math.round(da / TAU) * TAU;
    const ang = a.ang + da * t, rad = lerp(a.rad, b.rad, t);
    this.camera.position.set(Math.cos(ang) * rad, lerp(a.y, b.y, t) + jump, Math.sin(ang) * rad);
    this.camera.quaternion.slerpQuaternions(a.quat, b.quat, t);
    if (tracks) this.camera.rotateX(-hop * 0.28);
    this.camera.getWorldDirection(this.forward);
    const yaw = Math.atan2(-this.forward.x, -this.forward.z);
    this.parallax.lerp(this.pointer, still ? 0 : 1 - Math.exp(-dt * 3));
    this.camera.translateX(this.parallax.x * fw * 0.06);
    this.camera.translateY(Math.max(-0.4, this.parallax.y) * fw * 0.03);
    this.camera.rotateY(-this.parallax.x * 0.015);
    this.camera.fov = mix("fov");
    this.camera.aspect = this.aspect;
    this.camera.near = Math.max(0.004, fw * 0.03);
    const W = 1000, H = W / this.aspect;
    this.camera.setViewOffset(W, H, lerp(a.shift[0], b.shift[0], t) * W * 0.5, -(lerp(a.shift[1], b.shift[1], t) + this.rise * 1.9 * Math.max(0, 1 - p)) * H * 0.5, W, H);
    this.camera.updateMatrixWorld();

    // Turning the record over: swap the pressing while it is edge-on.
    let flip = 0, side = a.side;
    if (a.side !== b.side) {
      side = t < 0.5 ? a.side : b.side;
      flip = t < 0.5 ? t * Math.PI : (t - 1) * Math.PI;
    }
    u.uHeights.value = this.maps[side];
    this.label.material.uniforms.uMap.value = this.labels[side];
    this.record.rotation.set(flip, 0, 0);
    this.record.position.y = a.side !== b.side ? hop * 1.5 : 0;
    this.record.updateMatrixWorld(true);

    // Record
    const amp = mix("amp");
    this.focus.r = mix("focusR");
    this.focus.w = fw;
    u.uFocus.value.set(this.focus.r, fw);
    u.uAmp.value = amp;
    const act = t < 0.5 ? a.active : b.active;
    u.uActive.value.set(act[0], act[1], lerp(a.active[2], b.active[2], t));
    u.uGlow.value = mix("glow");
    u.uAmbient.value = mix("ambient");
    u.uKey.value = mix("key");
    u.uRot.value = this.rot % (TAU * 64);
    u.uFog.value.set(lerp(a.fog[0], b.fog[0], t), lerp(a.fog[1], b.fog[1], t));
    u.uShade.value.set(this.picture.height, lerp(a.shade[0], b.shade[0], t), lerp(a.shade[1], b.shade[1], t));
    this.label.rotation.y = -this.rot;
    this.highlight += (this.highlightTo - this.highlight) * (1 - Math.exp(-dt * 10));
    u.uBand.value.z = this.highlight < 0.002 ? 0 : this.highlight;

    // Needle: it follows the real relief.
    const A = a.arm, B = b.arm;
    const na = lerp(A.ang, B.ang, t), nr = lerp(A.r, B.r, t), ns = lerp(A.scale, B.scale, t);
    this.down = still ? Number(down) : clamp(this.down + (down ? dt : -dt) / NEEDLE_DROP, 0, 1);
    const land = 1 - this.down * this.down * (3 - 2 * this.down);
    const early = (k: number) => ["hero", "place"].includes(this.stops[k].kind);
    const hover = (k: number, arm: Shot["arm"]) => arm.lift * (early(k) ? land : 1);
    // On the way to the next section it is lifted over whatever is in between.
    const lift = lerp(hover(i, A), hover(j, B), t) + hop * (tracks ? 0.1 + fw * 0.25 : early(i) ? 0.4 : 0);
    this.needle.ang = na;
    this.needle.r = nr;
    const ground = sampleHeight(this.sides[side].heights, (this.rot - na) / TAU, nr) * amp;
    this.bob += (ground - this.bob) * (1 - Math.exp(-dt * 18));
    this.arm.group.position.copy(cyl(nr, na, Math.max(this.bob, ground * 0.96) + lift));
    const tilt = ARM_TILT + (tracks ? hop * 0.1 : 0);
    this.arm.group.rotation.set(tilt, yaw + ARM_YAW, 0, "YXZ");
    this.arm.group.scale.setScalar(ns);
    this.arm.group.visible = lift < 3.2; // parked out of frame otherwise
    this.arm.accent.copy(accent).lerp(DARK, lerp(A.dark, B.dark, t));
    const dir = yaw + ARM_YAW;
    u.uNeedle.value.set(Math.cos(na) * nr, Math.sin(na) * nr, -Math.sin(dir), -Math.cos(dir));
    u.uNeedleSize.value = ns;
    u.uNeedleLift.value = lift / ns;
    u.uNeedleY.value = this.arm.group.position.y;
    u.uNeedleTilt.value = Math.tan(tilt);

    // Colour
    u.uSky.value.copy(sky);
    this.label.material.uniforms.uPaper.value.copy(accent);
    u.uCam.value.copy(this.camera.position);
    u.uCamL.value.copy(this.camera.position).applyMatrix4(this.inverse.copy(this.record.matrixWorld).invert());
    u.uM.value.setFromMatrix4(this.record.matrixWorld);

    this.renderer.setRenderTarget(this.picture);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.shrink, this.flat);
    this.adapt(dt);
  }

  /**
   * Draws fewer pixels on machines that cannot keep up. If even the lowest resolution is no
   * faster, something else sets the pace, like a power saver, and the full picture comes back.
   */
  private adapt(dt: number) {
    const p = this.pace;
    if (p.done || dt >= 0.1) return;
    p.sum += dt;
    if (++p.n < 45) return;
    const mean = p.sum / p.n;
    p.sum = p.n = 0;
    if (mean < 0.022) return;
    if (this.quality > 0.4) {
      p.first ||= mean;
      this.quality *= 0.75;
    } else {
      p.done = true;
      if (mean > p.first * 0.85) this.quality = 1;
    }
    this.sharpen();
  }
}
