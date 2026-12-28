import { CanvasTexture, LinearMipmapLinearFilter, RepeatWrapping } from "three";
import { PERSON } from "../content.ts";

const DISPLAY = (px: number, width: string) => `900 ${px}px/1 "Anybody Variable", sans-serif;${width}`;

function setFont(c: CanvasRenderingContext2D, px: number, stretch: CanvasFontStretch) {
  c.font = DISPLAY(px, "").replace(";", "");
  c.fontStretch = stretch;
}

function arcText(c: CanvasRenderingContext2D, text: string, radius: number, center: number, track = 0) {
  const widths = [...text].map((ch) => c.measureText(ch).width + track);
  let a = center - widths.reduce((s, w) => s + w, 0) / radius / 2;
  [...text].forEach((ch, i) => {
    const mid = a + widths[i] / radius / 2;
    c.save();
    c.rotate(mid);
    c.fillText(ch, 0, -radius);
    c.restore();
    a += widths[i] / radius;
  });
}

/** The paper label, as an ink mask. The paper colour follows the track. */
export function printLabel(side: "A" | "B", tracks: string[]) {
  const S = 2048, cv = document.createElement("canvas");
  cv.width = cv.height = S;
  const c = cv.getContext("2d")!;
  c.fillStyle = "#000";
  c.fillRect(0, 0, S, S);
  c.fillStyle = c.strokeStyle = "#fff";
  c.textAlign = "center";
  c.textBaseline = "alphabetic";
  c.translate(S / 2, S / 2);

  // Lower half is solid ink, name reversed out of it.
  c.beginPath();
  c.arc(0, 0, S * 0.468, 0.06, Math.PI - 0.06);
  c.closePath();
  c.fill();

  setFont(c, 330, "expanded");
  const name = c.measureText("LEON GÖTT").width;
  c.save();
  c.scale(Math.min(1, (S * 0.79) / name), 1);
  c.fillText("LEON GÖTT", 0, -112);
  c.restore();

  c.fillStyle = "#000";
  setFont(c, 300, "ultra-expanded");
  c.fillText(side, -S * 0.27, 350);
  setFont(c, 300, "ultra-condensed");
  c.fillText("33⅓", S * 0.27, 350);

  c.font = '600 46px "Schibsted Grotesk Variable", sans-serif';
  tracks.forEach((t, i) => {
    const y = 500 + i * 54;
    if (y < 900) c.fillText(t, 0, y);
  });

  c.fillStyle = "#fff";
  c.font = '700 44px "Schibsted Grotesk Variable", sans-serif';
  arcText(c, "MÜNCHEN AND DEGGENDORF, GERMANY", S * 0.425, 0, 9);

  const t = new CanvasTexture(cv);
  t.anisotropy = 8;
  t.minFilter = LinearMipmapLinearFilter;
  return t;
}

/** Hand-etched run-out message between the last track and the label. */
export function etchRunout() {
  const W = 4096, H = 256, cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const c = cv.getContext("2d")!;
  c.fillStyle = "#000";
  c.fillRect(0, 0, W, H);
  c.fillStyle = "#fff";
  c.textBaseline = "middle";
  c.font = '600 74px "Schibsted Grotesk Variable", sans-serif';
  c.letterSpacing = "6px";
  const parts = [`${PERSON.handle} 001`, PERSON.mail, "Mastered on a laptop", PERSON.mail];
  parts.forEach((p, i) => c.fillText(p, 40 + (i * W) / parts.length, H * 0.5));
  const t = new CanvasTexture(cv);
  t.wrapS = RepeatWrapping;
  t.anisotropy = 8;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = false;
  return t;
}
