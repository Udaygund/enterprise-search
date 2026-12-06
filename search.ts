// Warm-up: a tiny semantic search.
// Embeds a few sentences, embeds a question, and ranks the sentences
// by how close their meaning is to the question (cosine similarity).
//
// Run: pnpm tsx --env-file=.env search.ts "your question here"

import OpenAI from "openai";

const MODEL = "text-embedding-3-large"; // gives 3,072 numbers per text

const sentences = [
  "To reset your password, click 'Forgot password' on the login page.",
  "Employees get 20 days of paid vacation per year.",
  "The main database server went down at 3am on Tuesday.",
  "The new mobile app launches next month.",
  "Lunch is served in the cafeteria from 12 to 2.",
  "Ticket PAY-42 tracks the payment page bug.",
  "Expense reports must be submitted within 30 days of purchase.",
  "Two-factor authentication is required for all admin accounts.",
];

const question = process.argv[2] ?? "I can't log in";

// cosine = (a · b) / (|a| × |b|)
// 1 = same direction (same meaning), 0 = unrelated.
function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) throw new Error("Vectors must be the same length");
  let dot = 0;
  let lenA = 0;
  let lenB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!; // "!" = we know i is in range
    const y = b[i]!;
    dot += x * y;
    lenA += x * x;
    lenB += y * y;
  }
  return dot / (Math.sqrt(lenA) * Math.sqrt(lenB));
}

// Sanity check from PROGRESS.md: should print 0.99 and 0.22.
console.log(
  "check:",
  cosineSimilarity([9, 1], [8, 2]).toFixed(2),
  cosineSimilarity([9, 1], [1, 9]).toFixed(2),
);

const openai = new OpenAI(); // reads OPENAI_API_KEY from the environment

// One API call for everything: the question goes last.
const response = await openai.embeddings.create({
  model: MODEL,
  input: [...sentences, question],
});
const vectors = response.data.map((d) => d.embedding); // same order as input
const questionVector = vectors.pop()!;

const ranked = sentences
  .map((text, i) => ({ text, score: cosineSimilarity(questionVector, vectors[i]!) }))
  .sort((a, b) => b.score - a.score);

console.log(`\nQuestion: "${question}"\n`);
for (const { text, score } of ranked) {
  console.log(`${score.toFixed(3)}  ${text}`);
}
