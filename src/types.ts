// Shared shapes for the data, checked at runtime with zod.
import { z } from "zod";

export const SourceType = z.enum([
  "slack", "gmail", "linear", "google_drive", "hubspot",
  "fireflies", "github", "jira", "confluence",
]);
export type SourceType = z.infer<typeof SourceType>;

/** One document from the corpus (a Slack thread, an email, a ticket, ...). */
export const DocumentSchema = z.object({
  doc_id: z.string().startsWith("dsid_"),
  source_type: z.string(), // kept loose until exploration confirms the exact names
  title: z.string(),
  content: z.string(),
});
export type Doc = z.infer<typeof DocumentSchema>;

/** One benchmark question, with the documents that hold the answer. */
export const QuestionSchema = z.object({
  question_id: z.string(),
  question_type: z.string(),
  source_types: z.array(z.string()),
  question: z.string(),
  expected_doc_ids: z.array(z.string()),
  gold_answer: z.string(),
  answer_facts: z.array(z.string()),
});
export type Question = z.infer<typeof QuestionSchema>;
