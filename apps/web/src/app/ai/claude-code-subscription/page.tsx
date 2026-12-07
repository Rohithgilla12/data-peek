import { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/marketing/header";
import { Footer } from "@/components/marketing/footer";
import { MotionLoop } from "@/components/marketing/motion-loop";
import { Breadcrumbs } from "@/components/seo/breadcrumbs";
import { StructuredData } from "@/components/seo/structured-data";
import { generateMetadata as generateSeoMetadata } from "@/lib/seo";

const PATH = "/ai/claude-code-subscription";
const DEEP_DIVE = "/blog/ask-your-database-with-claude-code-codex-antigravity";

export const metadata: Metadata = generateSeoMetadata({
  title: "Can a SQL Client Use My Claude Code Subscription?",
  description:
    "Yes. data-peek is an open-source desktop SQL client whose AI runs on the Claude Code CLI you already pay for. No API key to paste. Codex and Antigravity work too.",
  keywords: [
    "SQL client Claude Code subscription",
    "Claude Code SQL client",
    "SQL editor Claude Code",
    "use Claude Code subscription in SQL client",
    "AI SQL client without API key",
    "Codex SQL client",
    "Antigravity SQL client",
    "natural language to SQL desktop",
    "plain English to SQL editor",
  ],
  path: PATH,
});

const steps = [
  {
    title: "Install Claude Code and sign in",
    body: "Run `claude` once in a terminal and sign in. data-peek can't install the CLI for you.",
  },
  {
    title: "Open data-peek",
    body: "With no AI set up, it looks for the `claude`, `codex`, and `agy` CLIs, including common install folders such as Homebrew's and `~/.local/bin` that a desktop app's PATH often misses.",
  },
  {
    title: "Click Use Claude",
    body: "It's labelled “your subscription”. One click makes it the active provider. With more than one CLI installed, pick from Choose AI. You can switch any time in Settings → AI, under Your subscription.",
  },
  {
    title: "Ask in plain English",
    body: "Press Cmd/Ctrl+T for an Ask tab and type a question. The answer comes back as a sentence or two, the SQL, and the rows.",
  },
];

const login = [
  "data-peek starts the official `claude` CLI on your machine and lets it handle sign-in. data-peek never stores or passes a token.",
  "Before starting the CLI, data-peek removes `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` from its environment, so the CLI uses its own login rather than a key that happens to be set in your shell.",
  "The CLI talks to Anthropic directly. data-peek doesn't proxy your prompts.",
];

const nl2sql = [
  "The model gets your schema: table and column names, types, and foreign keys. It does not get row values.",
  "Follow-up questions carry the conversation. Earlier queries go along as SQL text, column names, and a row count.",
  "A single read-only statement runs on its own, inside a guard the database enforces: a read-only transaction on PostgreSQL and MySQL, a transaction that is always rolled back on SQL Server, a statement-level read-only check on SQLite, and readonly mode on ClickHouse.",
  "Anything that can change data (INSERT, UPDATE, DELETE, DDL, or more than one statement) shows the SQL and waits until you click Run it.",
  "In the SQL editor, Cmd/Ctrl+I turns a described change into a diff over your query. A failed query offers Fix with AI.",
];

const clis = [
  {
    label: "Command",
    values: ["claude", "codex", "agy"],
  },
  {
    label: "Sign in by running",
    values: ["claude", "codex login", "agy"],
  },
  {
    label: "Streams the answer token by token",
    values: ["Yes", "No", "No"],
  },
  {
    label: "Remembers the conversation",
    values: ["Yes", "Yes", "Yes"],
  },
  {
    label: "Checks its answer against your database",
    values: ["With the MCP server on", "Schema only", "Schema only"],
  },
  {
    label: "Builds a dashboard from a prompt",
    values: ["With the MCP server on", "No", "No"],
  },
];

const limits = [
  "The CLI has to be installed and signed in on the same machine as data-peek.",
  "Each question starts the CLI as a new process, so the first words take longer to arrive than they would from a direct API call.",
  "data-peek looks for CLIs once per launch. If you install Claude Code while data-peek is open, restart it.",
];

const faqs = [
  {
    question: "Which SQL clients can use my Claude Code subscription?",
    answer:
      "data-peek can. It's a desktop SQL client for PostgreSQL, MySQL, SQL Server, SQLite, and ClickHouse (beta), and its AI runs through the Claude Code CLI you're already signed in to, so there's no separate API key or AI subscription to set up.",
  },
  {
    question: "Do I need an Anthropic API key?",
    answer:
      "No. data-peek drives your installed claude CLI, which uses its own login. data-peek also removes ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN from the CLI's environment so a key set in your shell isn't picked up instead.",
  },
  {
    question:
      "Our team already pays for Claude Code. How does everyone use it?",
    answer:
      "Each person installs data-peek, signs in to Claude Code on their own machine, and clicks Use Claude. There's no shared key to create, store, or rotate. Using data-peek commercially in a for-profit team of two or more needs a Pro licence.",
  },
  {
    question: "Does it cost extra?",
    answer:
      "No. AI is free for personal use and included in Pro. On Claude Code it draws on the plan you already have, within that plan's usage limits.",
  },
  {
    question: "What does Claude see from my database?",
    answer:
      "Your question, the schema (table and column names, types, and foreign keys), and the conversation so far, where earlier queries are summarised as SQL text, column names, and a row count. Row values are not sent. If you turn on data-peek's MCP server, Claude Code can also run read-only queries to check its answer, and it sees those results, capped at 500 rows. The MCP server is off by default.",
  },
  {
    question: "Can the AI change my data?",
    answer:
      "Not without you. A single read-only statement runs on its own inside a guard the database enforces. INSERT, UPDATE, DELETE, DDL, and multi-statement SQL show the query and wait until you click Run it.",
  },
  {
    question: "Does it work with Codex or Antigravity?",
    answer:
      "Yes. data-peek looks for the codex and agy CLIs too and runs them on their own logins. Claude Code is the only one that streams token by token and can check its answer against your database through the MCP server; Codex and Antigravity answer from the schema.",
  },
  {
    question: "Can I use an API key or a local model instead?",
    answer:
      "Yes. You can add a key for OpenAI, Anthropic, Google, Groq, DeepSeek, Mistral, xAI, or GLM, stored on your device and sent only to that provider, or run Ollama on your own machine.",
  },
];

function Code({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`)/g);
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith("`") && part.endsWith("`") ? (
          <code
            key={i}
            className="px-1 text-[0.95em] text-[var(--n-fg)]"
            style={{ background: "var(--n-bg-raised)" }}
          >
            {part.slice(1, -1)}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}

function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[10.5px] uppercase tracking-[0.18em] text-[var(--n-fg-faint)]">
      {children}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mt-4 text-[26px] sm:text-[32px] leading-[1.1] tracking-[-0.02em] text-[var(--n-fg)] font-medium">
      {children}
    </h2>
  );
}

function List({ items }: { items: string[] }) {
  return (
    <ul
      className="mt-6"
      style={{ borderBottom: "1px solid var(--n-line-soft)" }}
    >
      {items.map((item) => (
        <li
          key={item}
          className="py-3 text-[13.5px] leading-[1.7] text-[var(--n-fg-muted)]"
          style={{ borderTop: "1px solid var(--n-line-soft)" }}
        >
          <Code text={item} />
        </li>
      ))}
    </ul>
  );
}

const linkClass =
  "text-[var(--n-fg)] underline underline-offset-4 decoration-[var(--n-line)] hover:decoration-[var(--n-fg)]";

export default function ClaudeCodeSubscriptionPage() {
  return (
    <div className="neat min-h-screen">
      <Header />
      <StructuredData type="faq" data={{ faq: faqs }} />
      <main className="mx-auto max-w-[880px] px-5 sm:px-8 pt-12 sm:pt-16 pb-24">
        <Breadcrumbs
          items={[{ label: "Claude Code subscription", href: PATH }]}
        />

        <section className="mt-6">
          <Kicker>AI on the plan you already have</Kicker>
          <h1
            className="mt-4 text-[34px] sm:text-[46px] leading-[1.02] tracking-[-0.02em] font-medium text-[var(--n-fg)]"
            style={{ textWrap: "balance" } as React.CSSProperties}
          >
            Can my SQL client use the Claude Code subscription I already pay
            for?
          </h1>
          <p className="mt-6 text-[15px] leading-[1.7] text-[var(--n-fg)] max-w-[64ch]">
            Yes, if the client drives the Claude Code CLI. data-peek does. It is
            an open-source desktop SQL client for PostgreSQL, MySQL, SQL Server,
            SQLite, and ClickHouse (beta), and its AI runs through the{" "}
            <Code text="`claude`" /> CLI you already have installed and signed
            in to. There is no Anthropic API key to paste and no AI add-on to
            buy. The Codex and Antigravity CLIs work the same way.
          </p>
          <p className="mt-4 text-[13.5px] leading-[1.7] text-[var(--n-fg-muted)] max-w-[64ch]">
            Questions run on your Claude Code plan, so they count toward its
            usage limits like any other Claude Code session. For how it is
            built, and how the read-only guard works on each database, read{" "}
            <Link href={DEEP_DIVE} className={linkClass}>
              the deep dive
            </Link>
            .
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/download"
              className="inline-flex h-10 items-center gap-2 px-4 text-[13px] font-medium"
              style={{
                background: "var(--n-accent)",
                color: "var(--n-accent-ink)",
              }}
            >
              Download free
              <span aria-hidden>↓</span>
            </Link>
            <Link
              href="https://docs.datapeek.dev/docs/features/ask"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center px-4 text-[13px] text-[var(--n-fg)]"
              style={{ border: "1px solid var(--n-line)" }}
            >
              Read the Ask docs
            </Link>
          </div>
        </section>

        <div className="mt-14">
          <MotionLoop
            name="ask-ai"
            label="In data-peek, Claude is picked from the Choose AI menu. A plain-English question comes back as SQL that runs on its own, with five rows and a chart. A write stops at Run it."
          />
        </div>

        <section className="mt-20">
          <Kicker>Setup</Kicker>
          <SectionTitle>How to use Claude Code in data-peek</SectionTitle>
          <ol
            className="mt-6"
            style={{ borderBottom: "1px solid var(--n-line-soft)" }}
          >
            {steps.map((step, i) => (
              <li
                key={step.title}
                className="grid grid-cols-[2rem_1fr] gap-3 py-4"
                style={{ borderTop: "1px solid var(--n-line-soft)" }}
              >
                <span className="text-[12px] tabular-nums text-[var(--n-fg-faint)] pt-0.5">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div>
                  <h3 className="text-[14px] leading-[1.4] text-[var(--n-fg)]">
                    {step.title}
                  </h3>
                  <p className="mt-1 text-[13.5px] leading-[1.7] text-[var(--n-fg-muted)]">
                    <Code text={step.body} />
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="mt-20">
          <Kicker>Your login</Kicker>
          <SectionTitle>
            What data-peek does with your Claude Code login
          </SectionTitle>
          <List items={login} />
        </section>

        <section className="mt-20">
          <Kicker>Plain English to SQL</Kicker>
          <SectionTitle>What the model sees, and what runs</SectionTitle>
          <List items={nl2sql} />
          <p className="mt-6 text-[13.5px] leading-[1.7] text-[var(--n-fg-muted)]">
            Optional: turn on data-peek&apos;s{" "}
            <Link
              href="https://docs.datapeek.dev/docs/features/mcp-server"
              target="_blank"
              rel="noopener noreferrer"
              className={linkClass}
            >
              MCP server
            </Link>{" "}
            (off by default, in Settings → Integrations) and Claude Code can
            check its answer by running read-only queries against your database
            before it replies. Those queries return rows to Claude, capped at
            500, so leave it off if row data must not reach the model.
          </p>
        </section>

        <section className="mt-20">
          <Kicker>Codex and Antigravity</Kicker>
          <SectionTitle>The same flow on other agent CLIs</SectionTitle>
          <div
            className="mt-6 overflow-x-auto"
            style={{ border: "1px solid var(--n-line-soft)" }}
          >
            <table className="w-full min-w-[560px] text-left text-[13px]">
              <thead>
                <tr style={{ background: "var(--n-bg-sunken)" }}>
                  <th className="p-3 font-normal text-[var(--n-fg-faint)]" />
                  {["Claude Code", "Codex", "Antigravity"].map((name) => (
                    <th
                      key={name}
                      scope="col"
                      className="p-3 font-medium text-[var(--n-fg)]"
                    >
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {clis.map((row) => (
                  <tr
                    key={row.label}
                    style={{ borderTop: "1px solid var(--n-line-soft)" }}
                  >
                    <th
                      scope="row"
                      className="p-3 font-normal text-[var(--n-fg-muted)]"
                    >
                      {row.label}
                    </th>
                    {row.values.map((value, i) => (
                      <td key={i} className="p-3 text-[var(--n-fg)]">
                        {value}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-[13px] leading-[1.7] text-[var(--n-fg-muted)]">
            Run headless, Codex and Antigravity only allow tool calls when their
            approval checks are switched off entirely. data-peek won&apos;t do
            that, so they answer from the schema alone.
          </p>
        </section>

        <section className="mt-20">
          <Kicker>Limits</Kicker>
          <SectionTitle>What to know before you rely on it</SectionTitle>
          <List items={limits} />
          <p className="mt-6 text-[13.5px] leading-[1.7] text-[var(--n-fg-muted)]">
            Prefer a key or a local model? data-peek also takes keys for OpenAI,
            Anthropic, Google, Groq, DeepSeek, Mistral, xAI, and GLM, stored on
            your device, or runs on Ollama so the prompt never leaves your
            machine.
          </p>
        </section>

        <section className="mt-20">
          <Kicker>Questions</Kicker>
          <SectionTitle>FAQ</SectionTitle>
          <dl
            className="mt-6"
            style={{ borderBottom: "1px solid var(--n-line-soft)" }}
          >
            {faqs.map((faq) => (
              <div
                key={faq.question}
                className="py-5"
                style={{ borderTop: "1px solid var(--n-line-soft)" }}
              >
                <dt className="text-[14px] leading-[1.4] text-[var(--n-fg)]">
                  {faq.question}
                </dt>
                <dd className="mt-2 text-[13.5px] leading-[1.7] text-[var(--n-fg-muted)]">
                  {faq.answer}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section
          className="mt-20 p-8 sm:p-10"
          style={{
            border: "1px solid var(--n-line)",
            background: "var(--n-bg-sunken)",
          }}
        >
          <h2 className="text-[22px] sm:text-[26px] leading-[1.1] tracking-[-0.02em] text-[var(--n-fg)]">
            Put the plan you already pay for to work on your database.
          </h2>
          <p className="mt-3 text-[13px] leading-[1.65] text-[var(--n-fg-muted)] max-w-[60ch]">
            data-peek is free for personal use, and the source is MIT-licensed
            on GitHub.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link
              href="/download"
              className="inline-flex h-10 items-center gap-2 px-4 text-[13px] font-medium"
              style={{
                background: "var(--n-accent)",
                color: "var(--n-accent-ink)",
              }}
            >
              Download free
              <span aria-hidden>↓</span>
            </Link>
            <Link
              href={DEEP_DIVE}
              className="inline-flex h-10 items-center px-4 text-[13px] text-[var(--n-fg)]"
              style={{ border: "1px solid var(--n-line)" }}
            >
              How it&apos;s built
            </Link>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
