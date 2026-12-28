# Portfolio

A record pressed from real commit history. Every project is a track: one lap runs from its first commit
to its latest, the seven ridges are the days of the week, and the height is the number of commits.
Scrolling moves the needle from one section to the next.

```sh
bun install
bun run dev        # local server
bun run build      # type check and production build into dist/
bun run commits    # press the record again with today's commits (uses your gh login)
```

| To change | Edit |
| --- | --- |
| Texts, links, colours, track order | `src/content.ts` |
| Work and study pages | `PLACES` in `src/content.ts` |
| Impressum and privacy policy | `impressum.html` |
| Page structure | `src/render.ts` |
| Which repositories count towards a track | `scripts/fetch-commits.ts`, private ones in `scripts/private-repos.json` (not in git) |
| Camera angles | `frame()` in `src/record/stage.ts` |
| Vinyl and studio lighting | `src/record/shaders.ts` |
| Music | `public/music`, see below |

`src/data/commits.json` holds only dates and counts, never messages or repository names.

## Music

Each track has a loop in `public/music`. To use another one, add the file and update the track's entry in
`src/data/loops.json`:

| Field | Meaning |
| --- | --- |
| `file` | File name in `public/music` |
| `bpm`, `key` | Tempo and Camelot key, shown on the page |
| `beats`, `seconds` | Length of the loop. `seconds` is `beats * 60 / bpm`, but never longer than the file |
| `lead` | Seconds to skip before the loop starts |
| `beat` | Seconds from the start of the loop to its first full beat, used to beatmatch crossfades |
| `gain` | Volume change in dB, so all loops sound equally loud |

The first, generated loops are in `archive/house-loops` with their licence. They are not part of the site.
`scripts/press-music.py` renders them.

## Deploying

The site runs on Cloudflare Workers as static files, set up in `wrangler.jsonc`. The deploy workflow builds and
publishes it for every version tag:

```sh
npm version patch            # or minor, major: commits and tags the version
git push --follow-tags
```

It can also be started by hand under Actions, "Deploy to Cloudflare Workers", "Run workflow". The repository needs
the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

With a custom domain, also change the address of the share image in `index.html`.
