import { loadConfig } from "./config";
import { GitHubClient } from "./github";
import { labels, priority, readTasks, type Task } from "./scheduler";

function text(value: unknown): string {
  const valueText = String(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
  const token = process.env.GITHUB_TOKEN?.trim();
  return token ? valueText.replaceAll(token, "[REDACTED]") : valueText;
}

function dependencies(task: Task): string {
  if (!task.blockers) return `Dependencies: UNKNOWN${task.dependencyError ? ` (${text(task.dependencyError)})` : " (not queried for this task)"}`;
  if (!task.blockers.length) return "Dependencies: no blockers reported by GitHub; execution safety remains unverified.";
  return `Blocked by: ${task.blockers.map((item) => `${text(item.html_url)} [${text(item.state)}] ${text(item.title)}`).join("; ")}`;
}

async function main() {
  const command = process.argv[2] ?? "start";
  if (!["start", "projects", "tasks", "tasks:ready"].includes(command) || process.argv.length > 3) {
    throw new Error("Usage: bun run start | projects | tasks | tasks:ready");
  }
  console.log("====================================\nAI ORCHESTRATOR - PHASE 1\n====================================\n");
  const config = loadConfig();
  const client = new GitHubClient(config);
  const projects = await client.projects();
  console.log("[OK] Connected to GitHub API\n");
  if (command === "projects") {
    for (const project of projects) console.log(text(project.full_name));
    console.log(`\n[INFO] Projects found: ${projects.length}`);
    return;
  }
  console.log("[INFO] Reading open issues and Ready task dependencies...");
  const { tasks, ready } = await readTasks(client, projects, config.readyLabel);
  for (const task of ready) {
    if (task.dependencyError) {
      console.log(`[WARN] ${text(task.project.full_name)}#${task.item.number}: ${dependencies(task)}`);
    }
  }
  const displayed = command === "tasks:ready" ? ready : tasks;
  for (const project of projects) {
    console.log(`\n${text(project.full_name)}`);
    const rows = displayed.filter((task) => task.project.id === project.id);
    if (!rows.length) console.log("  (No matching issues)");
    for (const task of rows) {
      const status = labels(task.item).includes(config.readyLabel.toLowerCase()) ? "Ready" : "Open";
      console.log(`  #${task.item.number}  ${text(task.item.title)}  ${status}  Priority: ${priority(task.item)}`);
      console.log(`    ${dependencies(task)}`);
    }
  }
  console.log(`\n[INFO] Projects found: ${projects.length}\n[INFO] Open issues: ${tasks.length}\n[INFO] Ready tasks: ${ready.length}`);
  const next = ready[0];
  console.log("\nNEXT TASK CANDIDATE");
  if (!next) { console.log(`No open issues with label "${text(config.readyLabel)}".`); return; }
  console.log(`Project: ${text(next.project.full_name)}\nTask: #${next.item.number}\nTitle: ${text(next.item.title)}\nPriority: ${priority(next.item)}\nURL: ${text(next.item.html_url)}\n${dependencies(next)}`);
  console.log("[INFO] Priority candidate only, including blocked or unknown dependencies. Execution eligibility is unverified. No changes were made.");
}

main().catch((error: unknown) => {
  console.error(`[ERROR] ${text(error instanceof Error ? error.message : "Unexpected application error.")}`);
  process.exitCode = 1;
});
