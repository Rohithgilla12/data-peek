import Link from "next/link";
import { free } from "@/lib/pricing-tiers";

const SPONSOR_URL = "https://github.com/sponsors/Rohithgilla12";

function Check() {
  return (
    <span
      aria-hidden
      className="inline-flex items-center justify-center h-4 w-4 mt-[3px] shrink-0 text-[10px]"
      style={{ border: "1px solid var(--n-line)", color: "var(--n-accent)" }}
    >
      ✓
    </span>
  );
}

export function Pricing() {
  return (
    <section id="pricing" className="relative">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8 py-24 sm:py-32">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-end mb-12">
          <div className="lg:col-span-7">
            <div className="text-[10.5px] uppercase tracking-[0.18em] text-[var(--n-fg-faint)]">
              05 — pricing
            </div>
            <h2 className="mt-4 text-[36px] sm:text-[48px] leading-[1.02] tracking-[-0.02em] text-[var(--n-fg)] font-medium">
              Free for personal use.
              <br />
              <span className="text-[var(--n-fg-muted)]">
                Free for work, too.
              </span>
            </h2>
          </div>
          <div className="lg:col-span-5">
            <p className="text-[14px] leading-[1.65] text-[var(--n-fg-muted)] max-w-[48ch]">
              Use data-peek at your company, for clients, or on a side project.
              There is nothing to buy and no license key to enter, and that goes
              for every version, including the ones already released.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div
            className="flex flex-col p-8"
            style={{
              border: "1px solid var(--n-line)",
              background: "var(--n-bg-raised)",
            }}
          >
            <div className="flex items-baseline justify-between gap-4">
              <h3 className="text-[13px] uppercase tracking-[0.16em] text-[var(--n-fg)]">
                {free.name}
              </h3>
              <span className="text-[32px] leading-none tabular-nums text-[var(--n-fg)]">
                {free.price}
              </span>
            </div>
            <p className="mt-3 text-[13px] text-[var(--n-fg-muted)]">
              {free.tagline}
            </p>
            <ul className="mt-6 space-y-2.5 flex-1">
              {free.features.map((f) => (
                <li
                  key={f}
                  className="flex items-start gap-3 text-[13px] text-[var(--n-fg)]"
                >
                  <Check />
                  <span className="leading-[1.55]">{f}</span>
                </li>
              ))}
            </ul>
            <Link
              href="/download"
              className="mt-8 w-full h-11 inline-flex items-center justify-center text-[13px] font-medium"
              style={{
                background: "var(--n-accent)",
                color: "var(--n-accent-ink)",
              }}
            >
              Download — free
            </Link>
          </div>

          <div
            className="flex flex-col p-8"
            style={{
              border: "1px solid var(--n-line)",
              background: "var(--n-bg-sunken)",
            }}
          >
            <h3 className="text-[13px] uppercase tracking-[0.16em] text-[var(--n-fg)]">
              Sponsor
            </h3>
            <p className="mt-3 flex-1 text-[13px] leading-[1.65] text-[var(--n-fg-muted)]">
              Entirely optional. One person maintains data-peek, and sponsorship
              helps cover the Apple developer fee, code signing, the domain, and
              hosting. It unlocks nothing, because nothing is locked.
            </p>
            <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Link
                href={SPONSOR_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="h-11 inline-flex items-center justify-center text-[13px] text-[var(--n-fg)]"
                style={{ border: "1px solid var(--n-line)" }}
              >
                Sponsor on GitHub
              </Link>
              <Link
                href="https://github.com/Rohithgilla12/data-peek"
                target="_blank"
                rel="noopener noreferrer"
                className="h-11 inline-flex items-center justify-center text-[13px] text-[var(--n-fg)]"
                style={{ border: "1px solid var(--n-line)" }}
              >
                MIT source
              </Link>
            </div>
          </div>
        </div>

        <p className="mt-6 text-[12px] leading-[1.6] text-[var(--n-fg-muted)]">
          Already bought a Pro license? Thank you. Your app keeps working and
          you never need to renew.
        </p>
      </div>
    </section>
  );
}
