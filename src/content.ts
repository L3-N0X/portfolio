import commits from "./data/commits.json";
import loops from "./data/loops.json";

export type Commits = { start: string; total: number; days: number[] };
export const COMMITS = commits as Record<string, Commits>;

export type Link = { label: string; href: string };

export type Track = {
  id: keyof typeof commits;
  title: string;
  /** Backdrop colour while this track plays. Always light enough for black text. */
  color: string;
  text: string;
  facts: string[];
  links: Link[];
  /** Shown instead of links when there is nothing public to open yet. */
  note?: string;
};

export const SIDE_A: Track[] = [
  {
    id: "goatty",
    title: "goatty",
    color: "#ff5a00",
    text: "A GPU terminal that is ready the moment you open it. Every setting has a real settings window, and your shells keep running after you close it, on your machine or on a server.",
    facts: ["Rust, GPUI", "Linux, macOS, Windows", "Plugins and a mobile app"],
    links: [
      { label: "Website", href: "https://goatty.leon-goett.workers.dev/" },
      { label: "GitHub", href: "https://github.com/goatty-dev/goatty" },
    ],
  },
  {
    id: "eatme",
    title: "EatMe",
    color: "#b4e02f",
    text: "An app that knows what is in your kitchen and when it goes off. It keeps your groceries, shopping lists and recipes in one place, so less food ends up in the bin.",
    facts: ["React Native, Expo, Supabase", "Android and iOS beta"],
    links: [{ label: "eatme-app.com", href: "https://eatme-app.com" }],
  },
  {
    id: "trackbridge",
    title: "TrackBridge",
    color: "#ff85c8",
    text: "A music library manager for DJs. It keeps local files, DJ software and Spotify in sync, and maps a whole collection in 3D by how the tracks actually sound.",
    facts: ["Rust, Tauri, React", "Linux, Windows, macOS"],
    links: [],
    note: "Going public soon",
  },
  {
    id: "eventrox",
    title: "Eventrox",
    color: "#ffd000",
    text: "My Minecraft event plugin, used by JustNele. It runs whole game shows on one server, and for Charity Royale it turns donations into things that happen in the game.",
    facts: ["Kotlin, Paper", "Seven game modes", "Used live for charity"],
    links: [{ label: "Resource pack", href: "https://github.com/L3-N0X/eventrox-resources" }],
  },
  {
    id: "itemguessr",
    title: "ItemGuessr",
    color: "#35d0ba",
    text: "Daily Minecraft puzzles. Guess the item from its clues, uncover a redacted wiki page, or name a texture while it slowly sharpens.",
    facts: ["TypeScript, React, Cloudflare", "Five game modes"],
    links: [{ label: "Play today's puzzle", href: "https://itemguessr.com" }],
  },
  {
    id: "obsidian-marker",
    title: "Obsidian Marker",
    color: "#ab92ff",
    text: "Turns PDFs into clean Markdown inside Obsidian and keeps the formulas, tables and images. Works with Mistral, a self-hosted server or your own model.",
    facts: ["TypeScript", "43,000+ downloads", "123 GitHub stars"],
    links: [{ label: "GitHub", href: "https://github.com/L3-N0X/obsidian-marker" }],
  },
  {
    id: "spicetify-dj-info",
    title: "DJ Info",
    color: "#2edb6b",
    text: "Shows tempo, key, year and popularity next to every song in Spotify, so you can plan a set while you browse. My longest running project.",
    facts: ["JavaScript, Spicetify", "75 GitHub stars", "Since 2023"],
    links: [{ label: "GitHub", href: "https://github.com/L3-N0X/spicetify-dj-info" }],
  },
  {
    id: "minecraft-wiki-mcp",
    title: "Minecraft Wiki MCP",
    color: "#ff5c4d",
    text: "Lets AI assistants look things up in the official Minecraft Wiki instead of guessing. There is a public server, so nothing needs installing.",
    facts: ["Python, MCP", "25 GitHub stars"],
    links: [{ label: "GitHub", href: "https://github.com/L3-N0X/Minecraft-Wiki-MCP" }],
  },
];

export type BTrack = { id: keyof typeof commits; title: string; text: string; href: string };

export const SIDE_B: BTrack[] = [
  { id: "ovrly", title: "ovrly", text: "Stream overlays that a whole team can edit live", href: "https://github.com/L3-N0X/ovrly" },
  { id: "minecraft-item-list", title: "Minecraft Item List", text: "Detailed data for every item in the game", href: "https://l3-n0x.github.io/minecraft-item-list/" },
  { id: "no-fog-perfected", title: "No Fog Perfected", text: "Fog removal mod, 60,000+ downloads", href: "https://modrinth.com/mod/no-fog-perfected" },
  { id: "advanced-timer", title: "Advanced Timer", text: "Timer overlay mod for challenges", href: "https://github.com/L3-N0X/advanced-timer" },
  { id: "halfbright", title: "Halfbright", text: "Brighter caves that still look like caves, 10,000+ downloads", href: "https://modrinth.com/mod/halfbright" },
  { id: "better-chunk-borders", title: "Better Chunk Borders", text: "Chunk borders worth looking at, 12,000+ downloads", href: "https://modrinth.com/mod/better-chunk-borders" },
  { id: "cheaprelay", title: "cheaprelay", text: "Keeps outdoor streams alive when the signal drops", href: "https://github.com/L3-N0X/cheaprelay" },
  { id: "l3nobs", title: "L3NOBS", text: "A 13-key macro pad with firmware in Rust", href: "https://github.com/L3-N0X/l3nobs" },
];

export const PERSON = {
  name: "Leon Gött",
  handle: "L3-N0X",
  mail: "leon.dev@goett.top",
  github: "https://github.com/L3-N0X",
  x: "https://x.com/L3N0X3",
};

export type Place = { id: string; title: string; color: string; text: string; facts: string[]; links?: Link[] };

/** Where I work and study, one page each. */
export const PLACES: Place[] = [
  {
    id: "bmw",
    title: "BMW",
    color: "#6cb8ff",
    text: "I work on physical AI at BMW: AI that senses and acts in the real world. The job is part of my degree, so I switch between lectures at university and projects inside the company.",
    facts: ["Munich", "Physical AI", "Right now"],
  },
  {
    id: "thd",
    title: "TH Deggendorf",
    color: "#a5efcb",
    text: "I am doing my bachelor's degree in Artificial Intelligence, from algorithms and software engineering to computer vision.",
    facts: ["Deggendorf", "Artificial Intelligence, B.Sc.", "Right now"],
  },
  {
    id: "justnele",
    title: "JustNele",
    color: "#ff9fb2",
    text: "JustNele is a German streamer, and I build the Minecraft plugins for her shows. The biggest one is for Charity Royale, where donations change the game while she is live.",
    facts: ["Streaming", "Charity work"],
    links: [{ label: "See Eventrox", href: "#eventrox" }],
  },
];

/** Backdrops for everything that is not a track. */
export const SKY = { hero: "#cfd6da", pressing: "#cfd6da", sideB: "#f3a6ff", contact: "#ff5a00" };

export type Loop = {
  /** File name in public/music. */
  file: string;
  bpm: number;
  /** Camelot key. */
  key: string;
  /** Length of the loop, in beats and in seconds. */
  beats: number;
  seconds: number;
  /** Audio to skip before the loop starts, in seconds. */
  lead: number;
  /** Where the first full beat falls inside the loop, in seconds. */
  beat: number;
  /** Volume change in dB, so all loops sound equally loud. */
  gain: number;
};

/** The loop of each track. */
export const LOOPS = loops as Record<string, Loop>;
