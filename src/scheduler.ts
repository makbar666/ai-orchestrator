import { GitHubClient, type Issue, type Repository } from "./github";

export interface Task {
  project: Repository;
  item: Issue;
  blockers?: Issue[];
  dependencyError?: string;
}
const priorities = ["urgent", "high", "medium", "low", "none"];

export function labels(issue: Issue): string[] {
  return issue.labels.map((label) => typeof label === "string" ? label : label.name ?? "").map((name) => name.toLowerCase());
}

export function priority(issue: Issue): string {
  const names = labels(issue);
  return priorities.find((value) => names.includes(`priority:${value}`)) ?? "none";
}

export function readyTasks(tasks: Task[], readyLabel: string): Task[] {
  return tasks.filter((task) => task.item.state === "open" && labels(task.item).includes(readyLabel.toLowerCase()))
    .sort((a, b) => priorities.indexOf(priority(a.item)) - priorities.indexOf(priority(b.item))
      || a.project.full_name.localeCompare(b.project.full_name)
      || a.item.number - b.item.number);
}

export function dependencyStatus(task: Task): "ELIGIBLE" | "BLOCKED" | "UNKNOWN" {
  if (!task.blockers) return "UNKNOWN";
  if (task.blockers.some((issue) => issue.state === "open")) return "BLOCKED";
  return task.blockers.every((issue) => issue.state === "closed") ? "ELIGIBLE" : "UNKNOWN";
}

export async function readTasks(client: GitHubClient, projects: Repository[], readyLabel: string): Promise<{ tasks: Task[]; ready: Task[] }> {
  const tasks: Task[] = [];
  for (const project of projects) {
    for (const item of await client.tasks(project)) tasks.push({ project, item });
  }
  const ready = readyTasks(tasks, readyLabel);
  for (const task of ready) {
    try { task.blockers = await client.blockers(task.project, task.item); }
    catch (error) {
      task.dependencyError = error instanceof Error ? error.message : "Dependency lookup failed.";
    }
  }
  return { tasks, ready };
}
