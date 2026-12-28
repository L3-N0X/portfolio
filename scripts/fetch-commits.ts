/**
 * Presses the record: pulls the number of commits per day for every project and
 * writes src/data/commits.json. Only dates and counts are stored, never
 * messages, file names or repository names.
 *
 *   bun run commits        (uses GITHUB_TOKEN, or your `gh` login)
 */
import { $ } from "bun";

const AUTHOR = "L3-N0X";

/**
 * Projects can span several repositories; their commits are added up. Private repositories are
 * listed in scripts/private-repos.json, which stays out of git: { "project": ["owner/name"] }.
 * Projects without any repository here or there keep the commits they have.
 */
const SOURCES: Record<string, string[]> = {
  goatty: [
    "goatty-dev/goatty",
    "goatty-dev/goatty-mobile",
    "goatty-dev/goatty-website",
    "goatty-dev/goatty-registry",
    "goatty-dev/goatty-plugin-template",
  ],
  eatme: [],
  trackbridge: [],
  eventrox: [],
  itemguessr: [],
  "obsidian-marker": ["L3-N0X/obsidian-marker"],
  "spicetify-dj-info": ["L3-N0X/spicetify-dj-info"],
  "minecraft-wiki-mcp": ["L3-N0X/Minecraft-Wiki-MCP"],
  // Side B
  ovrly: ["L3-N0X/ovrly"],
  "minecraft-item-list": ["L3-N0X/minecraft-item-list"],
  "no-fog-perfected": ["L3-N0X/no-fog-perfected"],
  "advanced-timer": ["L3-N0X/advanced-timer"],
  halfbright: ["L3-N0X/halfbright"],
  "better-chunk-borders": ["L3-N0X/betterchunkborders"],
  cheaprelay: ["L3-N0X/cheaprelay"],
  l3nobs: ["L3-N0X/l3nobs"],
};

const secret = Bun.file(new URL("private-repos.json", import.meta.url));
const hidden: Record<string, string[]> = (await secret.exists()) ? await secret.json() : {};
const pressed = await Bun.file(new URL("../src/data/commits.json", import.meta.url)).json();

const token = process.env.GITHUB_TOKEN || (await $`gh auth token`.text()).trim();

const QUERY = `query($o:String!,$n:String!,$c:String){repository(owner:$o,name:$n){defaultBranchRef{target{... on Commit{
  history(first:100,after:$c){pageInfo{hasNextPage endCursor} nodes{committedDate author{user{login}}}}}}}}}`;

async function commitDays(repo: string): Promise<string[]> {
  const [o, n] = repo.split("/");
  const days: string[] = [];
  let c: string | null = null;
  do {
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "portfolio-commits" },
      body: JSON.stringify({ query: QUERY, variables: { o, n, c } }),
    });
    const json: any = await res.json();
    const history: any = json.data?.repository?.defaultBranchRef?.target?.history;
    if (!history) throw new Error(`${repo}: ${JSON.stringify(json.errors ?? json)}`);
    for (const node of history.nodes) {
      if (node.author?.user?.login === AUTHOR) days.push(node.committedDate.slice(0, 10));
    }
    c = history.pageInfo.hasNextPage ? history.pageInfo.endCursor : null;
  } while (c);
  return days;
}

const DAY = 86_400_000;
const entries = await Promise.all(
  Object.entries(SOURCES).map(async ([id, open]) => {
    const repos = [...open, ...(hidden[id] ?? [])];
    if (!repos.length) return [id, pressed[id] as { start: string; total: number; days: number[] }] as const;
    const all = (await Promise.all(repos.map(commitDays))).flat().sort();
    const start = Date.parse(all[0]);
    const days = new Array<number>(Math.round((Date.parse(all.at(-1)!) - start) / DAY) + 1).fill(0);
    for (const d of all) days[Math.round((Date.parse(d) - start) / DAY)]++;
    return [id, { start: all[0], total: all.length, days }] as const;
  }),
);

const out = `{\n${entries.map(([id, v]) => `  ${JSON.stringify(id)}: ${JSON.stringify(v)}`).join(",\n")}\n}\n`;
await Bun.write(new URL("../src/data/commits.json", import.meta.url), out);
for (const [id, v] of entries) {
  console.log(id.padEnd(22), String(v.total).padStart(4), "commits", v.start, `${v.days.length} days, busiest ${Math.max(...v.days)}`);
}
