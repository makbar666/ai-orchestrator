import { mkdir, lstat, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Task } from "./scheduler";

export type PendingTask = {
  key: string;
  repository: string;
  issue: number;
  model: string;
  status: "running" | "review" | "interrupted";
  result?: string;
  workspace?: string;
  saved?: boolean;
  history?: string[];
  outcome?: "Completed" | "Failed" | "Stopped" | "Timed out";
  integrated?: boolean;
};
type State = { version: 1; attempted: Record<string, "completed" | "failed" | "interrupted">; pending?: PendingTask };

export function taskKey(task: Task): string { return `${task.project.full_name.toLowerCase()}#${task.item.id}`; }
export function excludedTask(task: Task): boolean {
  return task.project.full_name.toLowerCase() === "makbar666/ai-orchestrator" && task.item.number === 1;
}

export class AutomationState {
  private state: State = { version: 1, attempted: {} };
  private writes: Promise<void> = Promise.resolve();
  private constructor(private path: string) {}

  static async open(workspaceRoot: string): Promise<AutomationState> {
    const directory = resolve(workspaceRoot, ".automation");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const stat = await lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077) || (process.getuid && stat.uid !== process.getuid())) {
      throw new Error("Automation state directory must be private and owned by the service user.");
    }
    const store = new AutomationState(join(directory, "state.json"));
    try {
      const file = await lstat(store.path);
      if (!file.isFile() || file.isSymbolicLink() || (file.mode & 0o077) || (process.getuid && file.uid !== process.getuid())) {
        throw new Error("Automation state file must be private and owned by the service user.");
      }
      const data = JSON.parse(await readFile(store.path, "utf8")) as State;
      if (data.version !== 1 || !data.attempted || typeof data.attempted !== "object" || Array.isArray(data.attempted)) {
        throw new Error("Invalid automation state file. Inspect it manually.");
      }
      store.state = data;
    } catch (error: any) {
      if (error.code !== "ENOENT") throw error;
    }
    if (store.state.pending?.status === "running") {
      store.state.pending.status = "interrupted";
      store.state.attempted[store.state.pending.key] = "interrupted";
      await store.save();
    }
    return store;
  }

  get pending(): PendingTask | undefined { return this.state.pending && { ...this.state.pending }; }
  hasAttempted(task: Task): boolean { return taskKey(task) in this.state.attempted; }

  private async deploymentLocked(): Promise<boolean> {
    try { await lstat(join(dirname(this.path), "deployment.lock")); return true; }
    catch (error: any) { if (error.code === "ENOENT") return false; throw error; }
  }

  async reserve(task: Task, model: string, workspace: string): Promise<void> {
    if (await this.deploymentLocked()) throw new Error("Deployment in progress. New AI execution is paused.");
    if (this.state.pending || this.hasAttempted(task) || excludedTask(task)) throw new Error("Task is pending review, already attempted, or excluded.");
    const key = taskKey(task);
    this.state.pending = { key, repository: task.project.full_name, issue: task.item.number, model, status: "running", workspace };
    this.state.attempted[key] = "interrupted";
    try { await this.save(); }
    catch (error) { delete this.state.pending; delete this.state.attempted[key]; throw error; }
  }

  async finish(status: "Completed" | "Failed" | "Stopped" | "Timed out", result: string, workspace?: string): Promise<void> {
    const pending = this.state.pending;
    if (!pending || pending.status !== "running") throw new Error("Automatic execution state no longer matches the running task.");
    pending.status = "review";
    if (pending.result) (pending.history ??= []).push(pending.result);
    pending.result = result;
    pending.outcome = status;
    pending.workspace = workspace ?? pending.workspace;
    pending.saved = false;
    this.state.attempted[pending.key] = status === "Completed" ? "completed" : "failed";
    await this.save();
  }

  async interrupt(result: string): Promise<void> {
    const pending = this.state.pending;
    if (!pending || pending.status !== "running") return;
    pending.status = "interrupted";
    if (pending.result) (pending.history ??= []).push(pending.result);
    pending.result = result;
    this.state.attempted[pending.key] = "interrupted";
    await this.save();
  }

  async resolveReview(): Promise<void> {
    if (!this.state.pending || this.state.pending.status === "running") throw new Error("No finished or interrupted task is awaiting review.");
    delete this.state.pending;
    await this.save();
  }

  async saveForLater(): Promise<void> {
    if (!this.state.pending || this.state.pending.status === "running") throw new Error("No completed task is available to save.");
    this.state.pending.saved = true;
    await this.save();
  }

  async beginRevision(key: string): Promise<void> {
    if (await this.deploymentLocked()) throw new Error("Deployment in progress. AI revision is paused.");
    if (!this.state.pending || this.state.pending.key !== key || this.state.pending.status === "running") throw new Error("Task is not ready for revision.");
    this.state.pending.status = "running";
    this.state.pending.saved = false;
    this.state.pending.integrated = false;
    await this.save();
  }

  async markIntegrated(key: string): Promise<void> {
    if (!this.state.pending || this.state.pending.key !== key || this.state.pending.status !== "review") throw new Error("Review task changed before integration could be recorded.");
    this.state.pending.integrated = true;
    await this.save();
  }

  private async save(): Promise<void> {
    const contents = JSON.stringify(this.state, null, 2);
    const write = this.writes.then(async () => {
      const temporary = `${this.path}.${crypto.randomUUID()}.tmp`;
      try {
        await writeFile(temporary, contents, { mode: 0o600, flag: "wx" });
        await rename(temporary, this.path);
      } finally {
        await rm(temporary, { force: true });
      }
    });
    this.writes = write.catch(() => {});
    await write;
  }
}
