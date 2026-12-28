import "./style.css";
import { Color } from "three";
import { Deck } from "./audio/deck.ts";
import { COMMITS, SIDE_A } from "./content.ts";
import { dayAt, lapFromTime } from "./record/bake.ts";
import { NEEDLE_DROP, Stage } from "./record/stage.ts";

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const TAU = Math.PI * 2;
/** Seconds one lap of a track takes, the same for every project however old it is. */
const LAP = 90;
const still = matchMedia("(prefers-reduced-motion: reduce)");
const root = document.documentElement;
const canvas = $<HTMLCanvasElement>("#stage");

const stops = [...document.querySelectorAll<HTMLElement>("section[data-stop]")].map((el) => ({
  el,
  kind: el.dataset.stop!,
  index: Number(el.dataset.index ?? 0),
  sky: new Color(el.dataset.sky!),
  title: el.querySelector<HTMLElement>(":scope > .title"),
  front: el.querySelector<HTMLElement>(":scope > .front")!,
  /** Resting transform of the title, then the last vertical offset that was applied. */
  fit: "",
  sink: 0,
  /** Where its letters stand, in pixels from the top. */
  horizon: 0,
  offset: NaN,
}));
const indexOf = (id: string) => stops.findIndex((s) => s.el.id === id);

/* ---------- Titles: stretch the type until every name fills the screen ---------- */

function fitTitles() {
  const room = innerWidth - 2 * $(".bar .me").getBoundingClientRect().left;
  for (const s of stops) {
    const el = s.title;
    if (!el) continue;
    el.style.fontSize = "";
    const full = parseFloat(getComputedStyle(el).fontSize);
    const at = (w: number) => ((el.style.fontStretch = `${w}%`), el.offsetWidth);
    let lo = 60, hi = 150, size = full;
    if (at(hi) < room) size = Math.min(full * 1.15, full * (room / at(hi)));
    else if (at(lo) > room) size = full * (room / at(lo));
    else {
      for (let i = 0; i < 9; i++) {
        const mid = (lo + hi) / 2;
        if (at(mid) > room) hi = mid;
        else lo = mid;
      }
      at(lo);
    }
    el.style.fontSize = `${size}px`;
    // Long names would end up short, so they are drawn taller, like on a poster.
    const tall = size < full ? Math.min(1.75, full / size) : 1;
    // Everyone stands on the same horizon, whatever their height.
    s.sink = Math.max(0, full - size * tall) * 0.74;
    s.fit = `scaleY(${tall})`;
    s.horizon = el.offsetTop + full * 0.74;
    s.offset = NaN;
  }
}

/* ---------- Scrolling only decides which section is up ---------- */

let tops: number[] = [];
function measure() {
  tops = stops.map((s) => s.el.offsetTop);
  fitTitles();
}
function sectionAt(y: number) {
  const eye = y + canvas.clientHeight * 0.4;
  let i = tops.length - 1;
  while (i > 0 && eye < tops[i]) i--;
  return i;
}

async function start() {
  await Promise.all([
    document.fonts.load('900 40px "Anybody Variable"', "LEON GÖTT"),
    document.fonts.load('600 40px "Schibsted Grotesk Variable"'),
  ]).catch(() => {});
  measure();

  let stage: Stage;
  try {
    stage = new Stage(canvas, stops, (kind, index) => {
      const W = innerWidth, H = canvas.clientHeight;
      const nav = $(".bar").getBoundingClientRect().bottom;
      if (kind === "pressing") {
        const s = $(".sheet").getBoundingClientRect();
        const beside = s.right < W * 0.65;
        return beside
          ? { l: s.right + W * 0.03, t: nav, r: W - W * 0.03, b: H - H * 0.04 }
          : { l: W * 0.05, t: nav + 4, r: W * 0.95, b: s.top - 16 };
      }
      if (kind === "hero") {
        const title = stops[0].title!.getBoundingClientRect();
        return { l: 0, t: title.top + title.height * 0.8, r: W, b: $(".intro").getBoundingClientRect().top - 20 };
      }
      const s = stops.find((s) => s.kind === kind && s.index === index);
      if (s?.title) return { l: 0, t: s.horizon, r: W, b: s.front.firstElementChild!.getBoundingClientRect().top };
      return null;
    });
  } catch (e) {
    console.warn("No WebGL, showing the plain page.", e);
    root.classList.remove("live");
    for (const s of stops) s.el.style.background = s.el.dataset.sky!;
    fitTitles();
    for (const s of stops) if (s.title) s.title.style.transform = s.fit;
    return;
  }

  // Phones fire resize whenever the address bar slides away; only react to real changes.
  let size = `${innerWidth}x${canvas.clientHeight}`;
  window.addEventListener("resize", () => {
    const next = `${innerWidth}x${canvas.clientHeight}`;
    if (next === size) return;
    size = next;
    measure();
    stage.resize();
  });

  /* ---------- Platter ---------- */

  let aim = sectionAt(scrollY); // the section we are heading for
  let pos = aim, vel = 0;
  let lastY = scrollY;
  let turn = 0; // scroll still to be turned into rotation
  let spin = 0; // momentum left over from a scratch, radians per second
  let cue = 0; // distance still to go to the cue point
  let rate = 0; // playback speed the ear hears, 1 is normal
  let drag: { x: number; y: number; t: number; v: number; px: number } | null = null;
  let playing = -2, muffled = false;
  let motor = true, speed = 1; // is the platter driven, and how fast it really turns
  let arrival: { turn: number; from: number; left: number } | null = null; // on the way to the start of a track
  let settled = false, moved = 0; // has scrolling paused since the track came up, and when it last moved
  let shown = -1;
  const deck = new Deck();
  const sky = stops[aim].sky.clone(), accent = new Color("#ff5a00"), accentTo = new Color("#ff5a00");
  let skyHex = "";
  const wave = $<HTMLCanvasElement>("#wave"), pen = wave.getContext("2d")!;
  const readout = $("#readout"), player = $("#player");
  const dateFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  /** The short way round to a point of the lap. */
  const wayTo = (lap: number) => {
    // Aim for where the needle is going to land, it may still be on its way.
    const d = lap * TAU + stage.needleAt(aim) - stage.rot;
    return d - Math.round(d / TAU) * TAU;
  };
  /** 1 a whole section away, 0 when the camera is there. */
  const distance = () => { const d = Math.min(1, Math.abs(aim - pos)); return d * d * (3 - 2 * d); };

  /* ---------- Waveform ---------- */

  // Drawn once per track in both colours; each frame only moves the split.
  const played = document.createElement("canvas"), ahead = document.createElement("canvas");
  let waveKey = "", lastText = "";
  function pressWave(id: string, w: number, h: number, dpr: number, color: string) {
    const { days } = COMMITS[id], step = 4, n = Math.floor(w / step), max = Math.max(...days);
    for (const [cv, fill] of [[played, color], [ahead, "rgba(255,255,255,.34)"]] as const) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      const c = cv.getContext("2d")!;
      c.scale(dpr, dpr);
      c.fillStyle = fill;
      for (let i = 0; i < n; i++) {
        const from = Math.floor((i / n) * days.length), to = Math.max(from + 1, Math.floor(((i + 1) / n) * days.length));
        const a = Math.max(2, Math.sqrt(Math.max(...days.slice(from, to)) / max) * (h - 8));
        c.fillRect(i * step, (h - a) / 2, step - 1.5, a);
      }
    }
  }
  function drawWave() {
    const { id, color } = SIDE_A[playing];
    const dpr = Math.min(devicePixelRatio, 2), w = wave.clientWidth, h = wave.clientHeight;
    const key = `${id} ${w} ${h} ${dpr}`;
    if (key !== waveKey) {
      waveKey = key;
      pressWave(id, w, h, dpr, color);
      wave.width = played.width;
      wave.height = played.height;
    }
    const { f, date, count } = dayAt(id, (stage.rot - stage.needle.ang) / TAU);
    const W = wave.width, H = wave.height, x = Math.round(f * W);
    pen.clearRect(0, 0, W, H);
    if (x > 0) pen.drawImage(played, 0, 0, x, H, 0, 0, x, H);
    if (x < W) pen.drawImage(ahead, x, 0, W - x, H, x, 0, W - x, H);
    pen.fillStyle = "#fff";
    pen.fillRect(Math.min(W - 2.5 * dpr, x), 0, 2.5 * dpr, H);
    const text = `${dateFmt.format(date)}, ${count || "no"} commit${count === 1 ? "" : "s"}`;
    if (text !== lastText) readout.textContent = lastText = text;
  }

  const scrub = (e: PointerEvent) => {
    const b = wave.getBoundingClientRect();
    arrival = null;
    cue = wayTo(lapFromTime(Math.max(0, Math.min(0.999, (e.clientX - b.left) / b.width))));
  };
  wave.addEventListener("pointerdown", (e) => { e.stopPropagation(); wave.setPointerCapture(e.pointerId); scrub(e); });
  wave.addEventListener("pointermove", (e) => { if (wave.hasPointerCapture(e.pointerId)) scrub(e); });

  /* ---------- Scratching ---------- */

  const isControl = (t: EventTarget | null) => t instanceof Element && !!t.closest("a, button, #wave, .lead, .intro, .sheet p");
  window.addEventListener("pointerdown", (e) => {
    if (e.button || isControl(e.target)) return;
    drag = { x: e.clientX, y: e.clientY, t: performance.now(), v: 0, px: 0 };
    cue = turn = 0;
    arrival = null;
    if (deck.on) deck.wake();
    document.body.classList.add("grabbing");
  });
  window.addEventListener("pointermove", (e) => {
    const nx = (e.clientX / innerWidth) * 2 - 1, ny = 1 - (e.clientY / innerHeight) * 2;
    if (e.pointerType === "mouse") stage.setPointer(nx, ny);
    if (drag) {
      const now = performance.now(), dt = Math.max(0.004, (now - drag.t) / 1000);
      // On touch screens up and down is for scrolling.
      const y = e.pointerType === "mouse" ? e.clientY : drag.y;
      const by = stage.twist(drag.x, drag.y, e.clientX, y);
      const px = Math.sign(by) * Math.hypot(e.clientX - drag.x, y - drag.y);
      stage.rot += by;
      drag.v = drag.v * 0.6 + (by / dt) * 0.4;
      drag.px = drag.px * 0.4 + (px / dt) * 0.6;
      drag.x = e.clientX; drag.y = y; drag.t = now;
    } else if (stops[aim].kind === "pressing" && e.pointerType === "mouse") {
      hover(isControl(e.target) ? undefined : stage.pick(nx, ny));
    }
  });
  const drop = () => {
    if (!drag) return;
    spin = performance.now() - drag.t > 90 ? 0 : Math.max(-9, Math.min(9, drag.v));
    drag = null;
    document.body.classList.remove("grabbing");
  };
  window.addEventListener("pointerup", drop);
  window.addEventListener("pointercancel", drop);

  /* ---------- Tracklist, linked to the record ---------- */

  const items = [...document.querySelectorAll<HTMLAnchorElement>("#tracklist a")];
  let picked: number | null = null;
  function hover(i: number | null | undefined) {
    if (i === undefined || i === picked) return;
    picked = i;
    items.forEach((a, k) => a.classList.toggle("on", k === i));
    stage.setHighlight(i, i === null ? undefined : SIDE_A[i].color);
  }
  const link = (a: HTMLElement, on: () => void, off: () => void) => {
    a.addEventListener("pointerenter", on);
    a.addEventListener("pointerleave", off);
    a.addEventListener("focus", on);
    a.addEventListener("blur", off);
  };
  items.forEach((a, i) => link(a, () => hover(i), () => hover(null)));
  document.querySelectorAll<HTMLAnchorElement>("#blist a").forEach((a, i) =>
    link(a, () => stage.setHighlight(i, a.style.getPropertyValue("--c")), () => stage.setHighlight(null)));
  window.addEventListener("click", (e) => {
    if (stops[aim].kind === "pressing" && picked !== null && !isControl(e.target)) goTo(indexOf(SIDE_A[picked].id));
  });

  /* ---------- Getting around ---------- */

  function goTo(i: number) {
    window.scrollTo({ top: i ? tops[i] + 1 : 0, behavior: "instant" });
    lastY = scrollY; // a jump is not a spin
    head(i);
  }
  /** Sets off for a section. Long trips skip the middle: lift the needle, put it down next door. */
  function head(i: number) {
    if (i === aim) return;
    aim = i;
    if (Math.abs(aim - pos) > 1.7) { pos = aim + (aim > pos ? -1 : 1); vel = 0; }
  }
  document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach((a) =>
    a.addEventListener("click", (e) => { e.preventDefault(); goTo(indexOf(a.hash.slice(1))); }));
  // Tabbing to a link in another section takes the record there too.
  stops.forEach((s, i) => s.front.addEventListener("focusin", (e) => {
    if (i !== aim && (e.target as Element).matches(":focus-visible")) goTo(i);
  }));

  const sound = $("#sound");
  // The button is the start/stop key of the turntable. Until it is pressed the record turns silently.
  const setMotor = (on: boolean) => {
    motor = on;
    // Before the first track the needle still has to come down, and only then there is sound.
    if (on) deck.start(deck.on || stops[aim].kind === "track" ? 0 : NEEDLE_DROP).catch((e) => console.warn("Sound is not available.", e));
    sound.textContent = on ? "Pause" : "Play";
  };
  sound.addEventListener("click", () => setMotor(!(deck.on && motor)));
  $("#drop").addEventListener("click", () => { setMotor(true); goTo(1); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden || !deck.on) return;
    setMotor(false);
    speed = rate = 0; // nothing animates in the background, so there is no slowing down
    deck.sleep();
  });

  /* ---------- Loop ---------- */

  let last = performance.now();
  function tick(now: number) {
    const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
    last = now;
    const y = scrollY;
    if (y !== lastY) { head(sectionAt(y)); moved = now; }

    // A critically damped spring: sets off at once, never overshoots.
    if (still.matches) { pos = aim; vel = 0; }
    else {
      for (let left = dt; left > 0; left -= 0.004) {
        const h = Math.min(left, 0.004);
        vel += ((aim - pos) * 30 - vel * 11) * h;
        pos += vel * h;
      }
      if (Math.abs(aim - pos) < 0.0005 && Math.abs(vel) < 0.002) { pos = aim; vel = 0; }
    }

    const stop = stops[aim], track = stop.kind === "track" ? stop.index : -1;
    // Behind the last track the music plays on next door.
    const next = ["pressing", "sideb", "contact"].includes(stop.kind);
    if (track !== playing || next !== muffled) deck.play(track, (muffled = next));
    if (track !== playing) {
      playing = track;
      turn = spin = cue = 0; // arriving is not scrubbing
      settled = false;
      // Every track starts at its first commit. The record gets there together with the camera.
      const left = distance();
      arrival = track >= 0 ? { turn: wayTo(lapFromTime(0)), from: left || 1, left: left || 1 } : null;
    }
    // Text appears once the camera has nearly arrived, and leaves the moment it departs.
    const show = Math.abs(aim - pos) < 0.12 ? aim : -1;
    if (show !== shown) {
      shown = show;
      stops.forEach((s, i) => { s.front.classList.toggle("on", i === show); s.front.classList.toggle("off", i !== show); });
      player.classList.toggle("on", show >= 0 && track >= 0);
    }
    // Titles rise from behind the record like a sun and leave through the top.
    const vh = canvas.clientHeight;
    stops.forEach((s, i) => {
      if (!s.title) return;
      const away = Math.max(-1, Math.min(1, i - pos));
      const offset = Math.round((away * vh + s.sink) * 10) / 10;
      if (offset === s.offset) return;
      s.offset = offset;
      s.title.style.visibility = Math.abs(away) >= 1 ? "hidden" : "visible";
      s.title.style.transform = `translate3d(0, ${offset}px, 0) ${s.fit}`;
    });

    // Motor, scroll and leftover scratch momentum all turn the same platter.
    speed += Math.max(-dt / 1.1, Math.min(dt / 0.5, (motor ? 1 : 0) - speed));
    const idle = still.matches ? 0 : speed * (track >= 0 ? TAU / LAP : 0.16);
    if (!drag) {
      const lap = track >= 0 ? 0.3 : 0.08;
      // Scrolling through moves the track along, but not with the scroll that led here.
      if (shown === aim && now - moved > 150) settled = true;
      if (track < 0 || settled) turn += ((y - lastY) / vh) * lap * TAU;
      const s = still.matches ? turn : turn * (1 - Math.exp(-dt * 9)); // wheel steps become a glide
      const c = still.matches ? cue : cue * (1 - Math.exp(-dt * 3.4));
      stage.rot += s + c + (idle + spin) * dt;
      if (arrival) {
        const left = Math.min(arrival.left, distance());
        stage.rot += (arrival.turn * (arrival.left - left)) / arrival.from;
        arrival.left = left;
        if (!left) arrival = null;
      }
      turn -= s;
      cue -= c;
      spin *= Math.exp(-dt * 2.6);
    }
    lastY = y;

    // Hand on the record: the sound follows the hand. Let go and the motor pulls it back.
    // Without the motor the pitch drops with the platter until it stands still.
    if (drag && now - drag.t > 60) drag.px = drag.v = 0;
    const want = drag ? drag.px / 420 : speed;
    rate += (want - rate) * (1 - Math.exp(-dt * (drag ? 40 : speed === 1 ? 5 : 14)));
    deck.setRate(rate);

    const k = still.matches ? 1 : 1 - Math.exp(-dt * 6);
    sky.lerp(stop.sky, k);
    if (stop.kind === "track") accentTo.copy(stop.sky);
    else accentTo.set(stop.kind === "contact" || stop.kind === "place" ? "#f6f7f8" : "#ff5a00");
    accent.lerp(accentTo, k);
    const hex = `#${sky.getHexString()}`;
    if (hex !== skyHex) root.style.setProperty("--sky", (skyHex = hex));
    stage.render(pos, dt, sky, accent, still.matches, deck.on);
    if (playing >= 0 && shown >= 0) drawWave();
    requestAnimationFrame(tick);
  }
  document.body.classList.add("grab");
  if (!still.matches && pos < 0.5) stage.enter();
  requestAnimationFrame(tick);
  if (import.meta.env.DEV) Object.assign(window, { stage, deck });
}
void start();
