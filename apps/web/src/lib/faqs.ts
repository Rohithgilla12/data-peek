export const faqs: { q: string; a: string }[] = [
  {
    q: "Is data-peek really free?",
    a: "Yes, for personal and commercial use. Every feature is unlocked, with no credit card, no time limit, and no license key.",
  },
  {
    q: "How does the AI assistant work?",
    a: "If you have the Claude Code, Codex, or Antigravity CLI installed and signed in, data-peek finds it when no AI is set up yet, and one click puts it to work on your existing plan, with no API key. You can also add a key for OpenAI, Anthropic, Google, Groq, DeepSeek, Mistral, xAI, or GLM, or run Ollama on your own machine so the prompt never leaves it. data-peek sends your question and the relevant schema straight to the provider you chose. AI-written reads run on their own unless the AI flags them for review, and writes always wait for you.",
  },
  {
    q: "Do I have to pay extra for the AI?",
    a: "No. AI is included for free. On a Claude Code, Codex, or Antigravity subscription it draws on the plan you already have, within that plan's usage limits. With an API key you pay your provider directly, and data-peek adds nothing on top.",
  },
  {
    q: "Which databases are supported?",
    a: "PostgreSQL, MySQL, Microsoft SQL Server, SQLite, and ClickHouse. Same interface, same shortcuts, same results grid across all five. ClickHouse support is in beta and covers querying and browsing, so inline editing and the table designer cover the other four.",
  },
  {
    q: "Can I use data-peek at work?",
    a: "Yes. You can use it at a company of any size, for freelance clients, and for agency work, at no cost. That covers every version, including the ones already released.",
  },
  {
    q: "Is data-peek open source?",
    a: "Yes. The source is MIT-licensed on GitHub, and you can build it yourself for any purpose. The pre-built signed apps are free for personal and commercial use too.",
  },
  {
    q: "I already bought a Pro license. What happens to it?",
    a: "Thank you for supporting data-peek. Your app keeps working, updates stay free, and there is nothing to renew. You no longer need the key to use data-peek at work.",
  },
  {
    q: "What happens if data-peek stops being maintained?",
    a: "The version you have keeps working, because the app doesn't need our servers to run. The source is MIT-licensed, so anyone can build it, patch it, or fork it.",
  },
  {
    q: "Is my data safe?",
    a: "Queries run directly from your machine to your database. Credentials live in the OS keychain. There is no telemetry, no usage tracking, no remote logging. For AI, use Ollama locally if you want nothing to leave the box.",
  },
];
