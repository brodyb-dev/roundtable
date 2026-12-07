// starters.js – prompt ideas for an empty chat. A different random handful
// shows each time, from every question type, so they don't feel the same.
// Each one fills the message box; the person finishes the sentence.

import { shuffle } from "./chats.js";

export const STARTERS = [
  // Learn and explain
  { label: "Explain something simply", text: "Explain this simply, like I'm new to it: " },
  { label: "Teach me a new word", text: "Teach me one useful, interesting word I probably don't know, with an example sentence." },
  { label: "How does it work?", text: "How does this actually work, step by step? " },
  { label: "Settle a debate", text: "My friend and I disagree about this. Give both sides fairly, then your verdict: " },
  { label: "Check a fact", text: "Is this true? Explain briefly and say how sure you are: " },
  { label: "Summarize a topic", text: "Give me a 5-bullet summary of what I should know about: " },
  // Writing
  { label: "Help me write an email", text: "Help me write a short, friendly email about: " },
  { label: "Make this sound better", text: "Rewrite this so it sounds clear and friendly, keeping my meaning: " },
  { label: "Write a thank-you note", text: "Write a warm, short thank-you note to " },
  { label: "Polish my resume line", text: "Make this resume bullet stronger and more specific: " },
  { label: "Reply to a tricky message", text: "Help me reply politely but firmly to this message: " },
  // Advice and planning
  { label: "Compare two options", text: "Help me compare these two options and tell me which fits me better: " },
  { label: "Plan my week", text: "Help me plan a realistic week. Here's what I need to get done: " },
  { label: "Plan a trip", text: "Plan a relaxed 3-day trip to " },
  { label: "Gift ideas", text: "Give me 10 thoughtful gift ideas for someone who loves " },
  { label: "Talk me through a decision", text: "Ask me questions one at a time to help me decide whether to " },
  { label: "Make a packing list", text: "Make me a packing list for " },
  // Food and home
  { label: "What can I cook?", text: "What can I cook tonight with these ingredients: " },
  { label: "Plan easy meals", text: "Plan 5 easy, cheap dinners for a busy week, with a shopping list." },
  { label: "Fix a household problem", text: "How do I fix this at home, step by step? " },
  { label: "Clean something stubborn", text: "What's the best way to clean " },
  // Money and math
  { label: "Make a simple budget", text: "Help me make a simple monthly budget. My income and costs are: " },
  { label: "Do the math for me", text: "Work this out step by step and show the math: " },
  { label: "Is it worth it?", text: "Help me figure out if this purchase is worth it: " },
  // Coding and tech
  { label: "Explain this code", text: "Explain what this code does, line by line, in plain English:\n" },
  { label: "Fix my error", text: "I'm getting this error. What does it mean and how do I fix it?\n" },
  { label: "Write a small script", text: "Write a short, well-commented Python script that " },
  { label: "Tech help", text: "My computer is doing this and I don't know why: " },
  { label: "Excel formula help", text: "Write an Excel formula that " },
  // Places and travel
  { label: "Compare two cities", text: "Compare these two cities for a long weekend (food, cost, and things to do): " },
  { label: "Plan a road trip", text: "Suggest a fun weekend road trip route and stops starting from " },
  { label: "Learn about a place", text: "Tell me 5 surprising facts about " },
  // Creative and fun
  { label: "Write a short story", text: "Write a very short story (under 200 words) about " },
  { label: "Brainstorm names", text: "Brainstorm 15 fun names for " },
  { label: "Write a poem", text: "Write a short poem about " },
  { label: "Tell me a joke about...", text: "Tell me a clean, clever joke about " },
  { label: "Plan a game night", text: "Suggest a fun game night plan for a group of " },
  { label: "Recommend a book or show", text: "Recommend 5 books or shows like " },
  // Health and habits (general info)
  { label: "Build a habit", text: "Give me a simple, realistic plan to start the habit of " },
  { label: "Easy workout", text: "Give me a 15-minute beginner workout I can do at home with no equipment." },
];

/** Pure: `count` random starters (a fresh mix each time). `random` is for tests. */
export function pickStarters(list, count = 4, random = Math.random) {
  return shuffle(list, random).slice(0, count);
}
