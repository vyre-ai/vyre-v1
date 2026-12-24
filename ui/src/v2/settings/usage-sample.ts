import type { UsageWeek } from "./usage.ts";

export function sampleUsage(): UsageWeek {
  return {
    label: "Mon 14 Dec to Sun 20 Dec",
    total: 212.4,
    budget: 600,
    byProject: [
      { id: "book10", name: "Book 10 demo calls", usd: 138.2 },
      { id: "pricewatch", name: "Price watch", usd: 61.5, estimated: true },
      { id: "leads", name: "Leads clean-up", usd: 12.7 },
      { id: "inbox", name: "Inbox", usd: 0 },
    ],
    byTool: [
      { id: "resend", name: "Resend email", usd: 92 },
      { id: "openai", name: "OpenAI key", usd: 71.4 },
      { id: "scrape", name: "Page scraping", usd: 49, estimated: true },
      { id: "twilio", name: "Texts and calls", usd: 0 },
    ],
    subscriptions: [
      { id: "cw", name: "Claude Work", note: "41% of the week used" },
      { id: "cp", name: "Claude Personal", note: "38% of the week used" },
      { id: "gp", name: "ChatGPT Plus", note: "22% of the week used" },
    ],
    time: {
      total: 680,
      byProject: [
        { id: "book10", name: "Book 10 demo calls", minutes: 310 },
        { id: "pricewatch", name: "Price watch", minutes: 240 },
        { id: "leads", name: "Leads clean-up", minutes: 130 },
        { id: "inbox", name: "Inbox", minutes: 0 },
      ],
    },
  };
}
