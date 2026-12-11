import { appVersion } from "./version";

export interface CurrentRelease {
  version: string;
  publishedAt?: string;
}

// The GitHub release is the only record of when a version shipped. If GitHub is
// unreachable or rate-limits the build, the date is left out rather than guessed.
export async function getCurrentRelease(): Promise<CurrentRelease> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/Rohithgilla12/data-peek/releases/tags/v${appVersion}`,
      {
        headers: { Accept: "application/vnd.github+json" },
        next: { revalidate: 86400 },
        // The root layout awaits this, so a stalled GitHub must not hold up pages.
        signal: AbortSignal.timeout(3000),
      },
    );
    if (!res.ok) return { version: appVersion };
    const body = (await res.json()) as { published_at?: string | null };
    return {
      version: appVersion,
      publishedAt: body.published_at ?? undefined,
    };
  } catch {
    return { version: appVersion };
  }
}
