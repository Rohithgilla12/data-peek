import { formatUsd, PRO_PRICE_CENTS } from "./sale";

export const faqs: { q: string; a: string }[] = [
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
    a: `You need a Pro license when you use data-peek for work at a for-profit company of two or more people, when you freelance for clients, or when you do agency work. For example, an engineer at a five-person startup who inspects the production database with data-peek needs Pro, but the same engineer using it on a weekend side project does not. Solo founders (a company of one), students, educators, and open-source contributors use it free. Pro is a single ${formatUsd(PRO_PRICE_CENTS)} payment that covers every update for 12 months on 3 devices, and the version you have keeps working after that. Every feature is unlocked without a license, so it works on the honor system.`,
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
