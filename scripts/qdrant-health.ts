// Run: pnpm qdrant:health   (exit code 1 if anything is wrong)
import { checkHealth } from "../src/qdrant/health.ts";

const report = await checkHealth();
console.log(JSON.stringify(report, null, 2));
if (report.docker.vmMemoryGb !== undefined && report.docker.vmMemoryGb < 4) {
  console.log(`Note: Docker Desktop has ${report.docker.vmMemoryGb} GB. 4 GB+ is recommended (Settings → Resources).`);
}
console.log(report.ok ? "\nDocker and Qdrant are healthy." : `\nNOT READY:\n- ${report.problems.join("\n- ")}`);
process.exit(report.ok ? 0 : 1);
