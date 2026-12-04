"use client";

import Link from "next/link";
import { useState } from "react";
import { StructuredData } from "@/components/seo/structured-data";

const faqs = [
  {
    q: "Is data-peek really free?",
    a: "Yes. All features are unlocked for personal use — no credit card, no time limit, no feature flags. A Pro license is only required to use it commercially inside a for-profit team of two or more.",
  },
  {
    q: "How does the AI assistant work?",
    a: "If you have the Claude Code, Codex, or Antigravity CLI installed and signed in, data-peek finds it when no AI is set up yet, and one click puts it to work on your existing plan, with no API key. You can also add a key for OpenAI, Anthropic, Google, Groq, DeepSeek, Mistral, xAI, or GLM, or run Ollama on your own machine so the prompt never leaves it. data-peek sends your question and the relevant schema straight to the provider you chose. AI-written reads run on their own unless the AI flags them for review, and writes always wait for you.",
  },
  {
    q: "Do I have to pay extra for the AI?",
    a: "No. AI is free for personal use and included in Pro. On a Claude Code, Codex, or Antigravity subscription it draws on the plan you already have, within that plan's usage limits. With an API key you pay your provider directly, and data-peek adds nothing on top.",
  },
  {
    q: "Which databases are supported?",
    a: "PostgreSQL, MySQL, Microsoft SQL Server, SQLite, and ClickHouse. Same interface, same shortcuts, same results grid across all five. ClickHouse support is in beta and covers querying and browsing, so inline editing and the table designer cover the other four.",
  },
  {
    q: "What counts as commercial use?",
    a: "Using data-peek at a for-profit company with two or more people, freelancing for clients, or in agency work. Solo founders (company of one) are free.",
  },
  {
    q: "Is data-peek open source?",
    a: "The source is MIT-licensed on GitHub. You can build it yourself for any purpose. Pre-built signed binaries require a Pro license for commercial use — that's what funds development.",
  },
  {
    q: 'What does "perpetual fallback" mean?',
    a: "Pro is a single $29 payment that includes every update for one year. After that, the version you have keeps working forever. Nothing renews automatically; buy again whenever you want newer versions.",
  },
  {
    q: "I reinstalled my OS and hit the device limit. What now?",
    a: "A Pro license covers 3 active devices, and a reinstall shows up as a new one. Enter your license key at datapeek.dev/dashboard to see every active device and remove the ones you no longer use. The key is all you need.",
  },
  {
    q: "What happens if data-peek stops being maintained?",
    a: "Your activated version keeps working forever, fully offline — licence checks fail open, not closed. And if the project sees no maintainer activity for 12 months, the commercial-licence requirement is waived for every released version. The source is MIT, so you can always build it yourself.",
  },
  {
    q: "I'm a student or educator — can I use it for free?",
    a: "Yes, including for paid university coursework. DM @gillarohith on X or email gillarohith1@gmail.com for a free license.",
  },
  {
    q: "Is my data safe?",
    a: "Queries run directly from your machine to your database. Credentials live in the OS keychain. There is no telemetry, no usage tracking, no remote logging. For AI, use Ollama locally if you want nothing to leave the box.",
  },
];

function Row({
  faq,
  open,
  onToggle,
}: {
  faq: (typeof faqs)[number];
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div style={{ borderTop: "1px solid var(--n-line-soft)" }}>
      <button
        onClick={onToggle}
        className="w-full flex items-start justify-between gap-6 py-5 text-left"
        aria-expanded={open}
      >
        <span className="text-[14px] leading-[1.4] text-[var(--n-fg)]">
          {faq.q}
        </span>
        <span
          aria-hidden
          className="mt-0.5 shrink-0 h-5 w-5 inline-flex items-center justify-center text-[11px] text-[var(--n-fg-muted)] tabular-nums"
          style={{ border: "1px solid var(--n-line)" }}
        >
          {open ? "−" : "+"}
        </span>
      </button>
      <div
        className="grid transition-[grid-template-rows] duration-200 ease-out"
        style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
      >
        <div className="overflow-hidden">
          <p className="pb-6 pr-8 max-w-[80ch] text-[13px] leading-[1.7] text-[var(--n-fg-muted)]">
            {faq.a}
          </p>
        </div>
      </div>
    </div>
  );
}

export function Faq() {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <section id="faq" className="relative">
      <StructuredData
        type="faq"
        data={{ faq: faqs.map((f) => ({ question: f.q, answer: f.a })) }}
      />
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8 py-24 sm:py-32">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          <div className="lg:col-span-4">
            <div className="text-[10.5px] uppercase tracking-[0.18em] text-[var(--n-fg-faint)]">
              06 — questions
            </div>
            <h2 className="mt-4 text-[32px] sm:text-[40px] leading-[1.05] tracking-[-0.02em] text-[var(--n-fg)] font-medium">
              Straight answers,
              <br />
              no marketing speak.
            </h2>
            <p className="mt-5 text-[13px] leading-[1.65] text-[var(--n-fg-muted)] max-w-[40ch]">
              Still unsure?{" "}
              <Link
                href="https://x.com/gillarohith"
                target="_blank"
                className="text-[var(--n-fg)] underline underline-offset-4 decoration-[var(--n-line)]"
              >
                DM @gillarohith
              </Link>
              . Replies come from the person who wrote the code.
            </p>
          </div>
          <div
            className="lg:col-span-8"
            style={{ borderBottom: "1px solid var(--n-line-soft)" }}
          >
            {faqs.map((f, i) => (
              <Row
                key={f.q}
                faq={f}
                open={open === i}
                onToggle={() => setOpen(open === i ? null : i)}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
