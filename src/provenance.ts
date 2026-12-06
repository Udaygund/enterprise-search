// "Where did this number come from?": recorded with every result and index.
import { execFileSync } from "node:child_process";

/** Short commit hash, with "-dirty" if there are uncommitted changes. */
export function gitCommit(): string {
  try {
    const run = (args: string[]) => execFileSync("git", args, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    const sha = run(["rev-parse", "--short", "HEAD"]);
    // Ignore files the eval itself writes, so a clean tree stays clean.
    const dirty = run(["status", "--porcelain", "--untracked-files=no", "--", ".", ":(exclude)evals/results", ":(exclude)evals/RESULTS.md", ":(exclude)evals/costs.jsonl", ":(exclude)evals/index-stats", ":(exclude)evals/embedding-plans", ":(exclude)evals/qdrant-synthetic"]);
    return dirty ? `${sha}-dirty` : sha;
  } catch {
    return "no-commit";
  }
}

/** Samples this process's memory every 250 ms; call stop() to get the peak in MB. */
export function trackPeakRss(): { stop: () => number } {
  let peak = process.memoryUsage().rss;
  const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 250);
  timer.unref();
  return {
    stop: () => {
      clearInterval(timer);
      return Math.round(Math.max(peak, process.memoryUsage().rss) / 1024 ** 2);
    },
  };
}
