import { COMMITS, LOOPS, PERSON, PLACES, SIDE_A, SIDE_B, SKY, type Link } from "./content.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const num = (n: number) => n.toLocaleString("en-US");
const link = (l: Link) => `<a class="pill" href="${esc(l.href)}">${esc(l.label)}</a>`;
const year = (id: string) => {
  const c = COMMITS[id];
  const from = c.start.slice(0, 4);
  const to = new Date(Date.parse(c.start) + (c.days.length - 1) * 864e5).getUTCFullYear().toString();
  return from === to ? from : `${from} to ${to}`;
};

export function renderPage() {
  const total = [...SIDE_A, ...SIDE_B].reduce((s, t) => s + COMMITS[t.id].total, 0);

  const tracks = SIDE_A.map(
    (t, i) => `
    <section class="track" id="${t.id}" data-stop="track" data-index="${i}" data-sky="${t.color}">
      <h2 class="title" data-fit>${esc(t.title)}</h2>
      <div class="front">
          <div class="copy">
            <p class="lead">${esc(t.text)}</p>
            <ul class="facts">${t.facts.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
            <p class="links">${t.links.map(link).join("")}${t.note ? `<span class="note">${esc(t.note)}</span>` : ""}</p>
          </div>
          <dl class="deck">
            <div><dt>Commits</dt><dd>${num(COMMITS[t.id].total)}</dd></div>
            <div><dt>Tempo</dt><dd>${LOOPS[t.id].bpm} BPM</dd></div>
            <div><dt>Key</dt><dd>${LOOPS[t.id].key}</dd></div>
            <div><dt>Pressed</dt><dd>${year(t.id)}</dd></div>
          </dl>
        </div>
    </section>`,
  ).join("");

  return `
  <header class="bar">
    <a class="me" href="#top">Leon Gött</a>
    <nav aria-label="Main">
      <a href="#pressing">Tracklist</a>
      <a href="#contact">Contact</a>
      <button type="button" id="sound">Play</button>
    </nav>
  </header>

  <main>
    <section class="hero" id="top" data-stop="hero" data-sky="${SKY.hero}">
      <h1 class="title" data-fit>${PERSON.name}</h1>
      <div class="front">
          <p class="intro">I study artificial intelligence, work at BMW, and build software after hours. This record is pressed from my real commits.</p>
          <button type="button" class="drop" id="drop">Drop the needle</button>
        </div>
    </section>

    ${PLACES.map(
      (p, i) => `
    <section class="place" id="${p.id}" data-stop="place" data-index="${i}" data-sky="${p.color}">
      <h2 class="title" data-fit>${esc(p.title)}</h2>
      <div class="front">
        <div class="copy">
          <p class="lead">${esc(p.text)}</p>
          <ul class="facts">${p.facts.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
          ${p.links ? `<p class="links">${p.links.map(link).join("")}</p>` : ""}
        </div>
      </div>
    </section>`,
    ).join("")}
    ${tracks}

    <section class="pressing" id="pressing" data-stop="pressing" data-sky="${SKY.pressing}">
      <div class="front">
          <div class="sheet">
            <h2>You just rode across my commit history.</h2>
            <p>One lap is one project, from first commit to latest. The seven ridges are the days of the week, and the height is how much I got done. More commits make a wider track.</p>
            <ol class="list" id="tracklist">
              ${SIDE_A.map(
                (t, i) => `<li><a href="#${t.id}" data-band="${i}" style="--c:${t.color}"><span>${esc(t.title)}</span><span class="n">${num(COMMITS[t.id].total)}</span></a></li>`,
              ).join("")}
            </ol>
          </div>
        </div>
    </section>

    <section class="sideb" id="side-b" data-stop="sideb" data-sky="${SKY.sideB}">
      <h2 class="title" data-fit>Side B</h2>
      <div class="front">
          <ul class="list two" id="blist">
            ${SIDE_B.map(
              (t, i) => `<li><a href="${esc(t.href)}" data-band="${i}" style="--c:${SKY.sideB}"><span>${esc(t.title)}</span><span class="d">${esc(t.text)}</span></a></li>`,
            ).join("")}
          </ul>
        </div>
    </section>

    <section class="contact" id="contact" data-stop="contact" data-sky="${SKY.contact}">
      <h2 class="title" data-fit>Say hello</h2>
      <div class="front">
          <div class="copy">
            <p class="lead">When I am not coding I mix records, ride mountain bikes and play Minecraft. If any of that sounds like you, write to me.</p>
            <p class="links">
              <a class="pill" href="mailto:${PERSON.mail}">${PERSON.mail}</a>
              <a class="pill" href="${PERSON.github}">GitHub</a>
              <a class="pill" href="${PERSON.x}">X</a>
            </p>
          </div>
          <p class="colophon">${num(total)} commits on this pressing. Built with Bun, Vite and three.js. <a href="impressum.html">Impressum</a></p>
        </div>
    </section>
  </main>

  <div class="player" id="player">
    <canvas id="wave" aria-hidden="true"></canvas>
    <p id="readout"></p>
  </div>`;
}
