# Sustainability & Continuity

data-peek is built and maintained by a single developer. That is a fair thing
to weigh before adopting any tool, so here is exactly what happens if this
project ever stops being maintained — written down, versioned in git, and
verifiable against the source code.

## If data-peek stops being maintained

- **The source stays yours.** The entire codebase is MIT-licensed. You can
  build, patch, and redistribute it today — see
  [Building from source](#building-from-source).
- **Releases are not tied to one machine.** Every published binary is built by
  GitHub Actions ([build.yml](.github/workflows/build.yml),
  [build-artifacts.yml](.github/workflows/build-artifacts.yml)). Anyone with a
  fork can run the same workflows to produce their own builds.
- **The app does not depend on our servers.** See below.

## No kill switch

data-peek is free for personal and commercial use, and no feature checks for a
licence. If datapeek.dev disappeared tomorrow, every installed copy would keep
working on its current version, fully offline.

If you activated a Pro licence before data-peek became free, the app keeps it on
record and can still show it in Settings. An expired, removed, or unreachable
licence changes nothing about what the app lets you do.

## Building from source

```bash
git clone https://github.com/Rohithgilla12/data-peek.git
cd data-peek
pnpm install
pnpm --filter @data-peek/desktop build:mac   # or build:win / build:linux
```

The source is MIT-licensed. The pre-built binaries we distribute are free to use
too, including commercially: see [COMMERCIAL-USE.md](COMMERCIAL-USE.md).
