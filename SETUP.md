# profile-kit: setup

A GitHub profile README made of halftone SVG cards that redraw themselves from your real activity every day, with automatic dark and light versions.

## 1. Make your profile repo

Create a **public** repo named exactly like your username (e.g. `octocat/octocat`). GitHub shows its README on your profile.

## 2. Copy these files in

```
profile.config.json
scripts/build.mjs
.github/workflows/build-profile.yml
.gitignore
bogocat-small.gif      (Bongo Cat, shrunk so it can sit inside the header)
```

**Delete `.github/workflows/snake.yml`.** The new workflow makes the snake itself (recoloured to match) and frames it like the other cards, so the old one and its `output` branch aren't needed any more.

The workflow writes `README.md` and the `profile/` folder for you, so you don't need to create them.

## 3. Edit `profile.config.json`

| field | what it is |
|---|---|
| `user` | your GitHub username |
| `name`, `headline`, `tagline` | the big intro text |
| `since` | first date the activity graph should cover (`YYYY-MM-DD`) |
| `status` | the pill on the right, e.g. "open to summer 2027 internships" |
| `accent` | highlight colour for dark and light mode |
| `cards` | `"pinned"` (default here) shows the repos pinned on your profile, using each repo's GitHub description and main language. Or give a list of `{ "repo", "description", "language" }` to choose by hand. |
| `pinnedCount` | how many pinned repos to show (keep it even: 2, 4 or 6) |
| `cardOverrides` | per-repo tweaks, e.g. `{ "XuanGiaHanNguyen/some-repo": { "description": "better one-liner" } }` |
| `more` | extra one-line projects (good for private ones) |
| `stackGroups` | tech chips; second value is a [Simple Icons](https://simpleicons.org) slug |
| `links` | buttons at the bottom |
| `nameGif` | GIF shown right after your name in the header (keep it small, under ~300 KB) |
| `cat` | set to `false` to hide the little halftone cat in the header |

## 4. Push

The workflow runs on push, then every day. To run it now: **Actions → Build profile → Run workflow**.

If the push step fails with a permissions error: **Settings → Actions → General → Workflow permissions → Read and write**.

**Optional:** to count private contributions, create a classic personal access token with the `read:user` scope and add it as a repo secret called `PROFILE_TOKEN`.

## Previewing locally

```bash
DEMO=1 node scripts/build.mjs   # fake data, no token needed (snake shows if dist/snake-*.svg exists)
node scripts/build.mjs          # real data (uses GITHUB_TOKEN or `gh auth token`)
STATIC=1 node scripts/build.mjs # no animations
```

Then open `README.md` in any Markdown previewer, or open the SVGs in `profile/` in a browser to see the animations.

## Tips

- Card descriptions come from each repo's **About** text on GitHub, so tighten those (one sentence plus one number) and the cards improve on the next run.
- Everything in the header keeps moving: a wave rolls through the dots, the stray dots twinkle, the little cat blinks and swishes its tail, and Bongo Cat keeps drumming. Visitors with reduced motion turned on get a still version.
