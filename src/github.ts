import type { Config } from "./config";

export interface Repository {
  id: number;
  full_name: string;
  default_branch?: string;
  archived: boolean;
  disabled: boolean;
  has_issues: boolean;
}

export interface Issue {
  id: number;
  number: number;
  title: string;
  body?: string | null;
  updated_at?: string;
  state: string;
  html_url: string;
  labels: (string | { name?: string })[];
  pull_request?: unknown;
}

export class GitHubClient {
  constructor(private config: Config, private signal?: AbortSignal) {}

  withSignal(signal: AbortSignal): GitHubClient { return new GitHubClient(this.config, signal); }

  private async get(url: URL): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.config.token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2026-03-10",
          "User-Agent": "ai-orchestrator-phase-1",
        },
        signal: this.signal ? AbortSignal.any([this.signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
        redirect: "error",
      });
    } catch {
      throw new Error("GitHub request failed or timed out. Check network connectivity. Redirects are not followed.");
    }
    if (!response.ok) {
      const hints: Record<number, string> = {
        401: "Check GITHUB_TOKEN.",
        403: "Check token permissions, organization authorization, and API rate limits.",
        404: "Check repository names and token access to private repositories.",
        410: "Issues or this API feature may be disabled for this repository.",
        429: "Rate limit reached. Wait before running again.",
      };
      throw new Error(`GitHub API returned HTTP ${response.status}. ${hints[response.status] ?? "Try again later or check GitHub status."}`);
    }
    return response;
  }

  private async json(response: Response): Promise<unknown> {
    try { return await response.json(); }
    catch { throw new Error("GitHub returned invalid JSON."); }
  }

  private async list<T>(path: string): Promise<T[]> {
    const items: T[] = [];
    const url = new URL(`https://api.github.com/${path}`);
    url.searchParams.set("per_page", "100");
    let page = 1;
    while (true) {
      url.searchParams.set("page", String(page));
      const response = await this.get(url);
      const body = await this.json(response);
      if (!Array.isArray(body)) throw new Error("Unexpected GitHub response: expected an array.");
      items.push(...body);
      if (!response.headers.get("link")?.split(",").some((link) => /;\s*rel="next"/.test(link))) return items;
      page++;
    }
  }

  async projects(): Promise<Repository[]> {
    let repos: Repository[];
    if (this.config.repos.length) {
      repos = [];
      for (const name of this.config.repos) {
        const body = await this.json(await this.get(new URL(`https://api.github.com/repos/${this.repoPath(name)}`)));
        if (!body || typeof body !== "object" || !("full_name" in body)) {
          throw new Error("Unexpected GitHub repository response.");
        }
        repos.push(body as Repository);
      }
    } else {
      repos = await this.list<Repository>("user/repos?sort=full_name&direction=asc");
    }
    return repos.filter((repo) => !repo.archived && !repo.disabled && repo.has_issues)
      .sort((a, b) => a.full_name.localeCompare(b.full_name));
  }

  private repoPath(name: string): string { return name.split("/").map(encodeURIComponent).join("/"); }

  async tasks(repo: Repository): Promise<Issue[]> {
    const issues = await this.list<Issue>(`repos/${this.repoPath(repo.full_name)}/issues?state=open&sort=created&direction=asc`);
    return issues.filter((issue) => !issue.pull_request);
  }

  blockers(repo: Repository, issue: Issue): Promise<Issue[]> {
    return this.list<Issue>(`repos/${this.repoPath(repo.full_name)}/issues/${issue.number}/dependencies/blocked_by`);
  }

  async issue(repo: Repository, number: number): Promise<Issue> {
    const body = await this.json(await this.get(new URL(`https://api.github.com/repos/${this.repoPath(repo.full_name)}/issues/${number}`)));
    if (!body || typeof body !== "object" || !("number" in body)) throw new Error("Unexpected GitHub issue response.");
    return body as Issue;
  }
}
