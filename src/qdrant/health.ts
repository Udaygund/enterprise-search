// Checks that Docker and Qdrant are up and are the expected version, and
// reads Qdrant's memory use (recorded with every experiment).
import { execFileSync } from "node:child_process";
import { config } from "../config.ts";

export const QDRANT_CONTAINER = "enterprise-search-qdrant";
export const QDRANT_VERSION = "1.20.3"; // keep in step with docker-compose.yml

export type HealthReport = {
  ok: boolean;
  docker: { running: boolean; vmMemoryGb?: number; cpus?: number };
  container: { running: boolean; memLimitGb?: number };
  qdrant: { reachable: boolean; version?: string; healthz?: boolean; readyz?: boolean };
  problems: string[];
};

function docker(args: string[]): string | null {
  try {
    return execFileSync("docker", args, { stdio: ["ignore", "pipe", "ignore"], timeout: 15_000 }).toString().trim();
  } catch {
    return null;
  }
}

async function get(pathname: string): Promise<Response | null> {
  try {
    return await fetch(new URL(pathname, config.QDRANT_URL), { signal: AbortSignal.timeout(5000) });
  } catch {
    return null;
  }
}

export async function checkHealth(): Promise<HealthReport> {
  const problems: string[] = [];
  const info = docker(["info", "--format", "{{.MemTotal}} {{.NCPU}}"]);
  const [mem, cpus] = info?.split(" ").map(Number) ?? [];
  const dockerOk = Boolean(info && mem);
  if (!dockerOk) problems.push("Docker is not running. Open Docker Desktop.");

  const state = dockerOk ? docker(["inspect", "-f", "{{.State.Running}} {{.HostConfig.Memory}}", QDRANT_CONTAINER]) : null;
  const [running, memLimit] = state?.split(" ") ?? [];
  const containerOk = running === "true";
  if (dockerOk && !containerOk) problems.push(`Container ${QDRANT_CONTAINER} is not running. Run: docker compose up -d`);

  const root = await get("/");
  let version: string | undefined;
  if (root?.ok) version = ((await root.json()) as { version?: string }).version;
  const healthz = (await get("/healthz"))?.ok ?? false;
  const readyz = (await get("/readyz"))?.ok ?? false;
  if (!root?.ok) problems.push(`Qdrant is not reachable at ${config.QDRANT_URL}.`);
  else if (version !== QDRANT_VERSION) problems.push(`Qdrant version is ${version}, expected ${QDRANT_VERSION}.`);
  if (root?.ok && !(healthz && readyz)) problems.push("Qdrant is up but not healthy/ready yet.");

  const gb = (bytes?: number) => (bytes ? +(bytes / 1024 ** 3).toFixed(2) : undefined);
  return {
    ok: problems.length === 0,
    docker: { running: dockerOk, vmMemoryGb: gb(mem), cpus },
    container: { running: containerOk, memLimitGb: gb(Number(memLimit) || undefined) },
    qdrant: { reachable: Boolean(root?.ok), version, healthz, readyz },
    problems,
  };
}

/** Throws with a clear message unless Docker and Qdrant are healthy. */
export async function requireHealthy(): Promise<void> {
  const report = await checkHealth();
  if (!report.ok) throw new Error(`Qdrant is not ready:\n- ${report.problems.join("\n- ")}`);
}

/** Current memory use of the Qdrant container in MB (null if unavailable). */
export function qdrantMemoryMb(): number | null {
  const out = docker(["stats", "--no-stream", "--format", "{{.MemUsage}}", QDRANT_CONTAINER]);
  if (!out) return null;
  // e.g. "512.3MiB / 3GiB"
  const m = /([\d.]+)\s*([KMG]i?B)/.exec(out);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2]!.toUpperCase();
  return unit.startsWith("G") ? n * 1024 : unit.startsWith("K") ? n / 1024 : n;
}
