import { coachMessage, suggestedPrompt } from "file:///A:/roundtable/src/lib/workspace/failureCoach.js";
const project = { name: "Stock dashboard", goal: "Track AAPL live prices and email me daily alerts", run: { status: "stuck", cap: 2, taskIndex: 0, plan: { tasks: [{ n: 1, title: "Build the dashboard", checks: ["index.html shows live AAPL price from Yahoo Finance", "an email alert is sent daily"] }] }, results: [{ n: 1, handoff: "I used a placeholder price; I can't reach Yahoo or send email." }] },
  messages: [1, 2].map((r) => ({ kind: "review", task: 1, round: r, checks: [{ pass: false, check: "index.html shows live AAPL price from Yahoo Finance", why: "price is hard-coded" }, { pass: false, check: "an email alert is sent daily", why: "no email code" }] })) };
const t0 = Date.now();
const res = await fetch("http://localhost:11434/api/chat", { method: "POST", body: JSON.stringify({ model: "qwen3:8b", stream: false, think: false, messages: [{ role: "user", content: coachMessage(project, project.run.plan.tasks[0]) }] }) });
const j = await res.json();
console.log(j.message.content);
console.log("---- suggested:", JSON.stringify(suggestedPrompt(j.message.content)), "secs", (Date.now() - t0) / 1000);
