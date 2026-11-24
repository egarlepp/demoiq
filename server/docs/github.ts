/**
 * Lists and downloads markdown files from a GitHub repository. Listing uses the REST API
 * (a handful of calls per sync); file contents come from raw.githubusercontent.com, which
 * doesn't count against the API rate limit.
 */

export interface GitHubEndpoints {
  api: string;
  raw: string;
  web: string;
}

export const GITHUB: GitHubEndpoints = {
  api: "https://api.github.com",
  raw: "https://raw.githubusercontent.com",
  web: "https://github.com",
};

const MARKDOWN = /\.(md|mdx|markdown)$/i;
/** Files over this size are skipped; they are generated references, not prose. */
export const MAX_FILE_BYTES = 1_000_000;

export interface RepoFile {
  path: string;
  sha: string;
  size: number;
}

export class GitHubError extends Error {}

interface TreeEntry {
  path: string;
  type: "blob" | "tree" | "commit";
  sha: string;
  size?: number;
}

export class GitHubRepo {
  private readonly headers: Record<string, string>;

  constructor(
    readonly owner: string,
    readonly repo: string,
    token: string | null,
    private readonly ep: GitHubEndpoints = GITHUB,
  ) {
    this.headers = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "DemoIQ-DocSync/1.0",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }

  private async api<T>(path: string): Promise<T> {
    const res = await fetch(`${this.ep.api}/repos/${this.owner}/${this.repo}${path}`, { headers: this.headers, signal: AbortSignal.timeout(30_000) });
    if (res.ok) return (await res.json()) as T;
    if (res.status === 404) {
      throw new GitHubError(
        `Not found: ${this.owner}/${this.repo}${path.startsWith("/branches/") ? `, branch ${decodeURIComponent(path.slice(10))}` : ""}. Private repositories need a token.`,
      );
    }
    if ((res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0") {
      const reset = Number(res.headers.get("x-ratelimit-reset") ?? 0) * 1000;
      throw new GitHubError(`GitHub rate limit reached; it resets at ${new Date(reset).toISOString()}. A token raises the limit.`);
    }
    if (res.status === 401) throw new GitHubError("GitHub refused the token. Check it hasn't expired and can read this repository.");
    throw new GitHubError(
      `GitHub returned ${res.status} for ${this.owner}/${this.repo}${path}${res.status === 403 ? ". The token may lack access to this repository." : ""}`,
    );
  }

  async defaultBranch(): Promise<string> {
    return (await this.api<{ default_branch: string }>("")).default_branch;
  }

  async resolve(branch: string): Promise<{ branch: string; commit: string; tree: string }> {
    const name = branch || (await this.defaultBranch());
    const b = await this.api<{
      commit: { sha: string; commit: { tree: { sha: string } } };
    }>(`/branches/${encodeURIComponent(name)}`);
    return {
      branch: name,
      commit: b.commit.sha,
      tree: b.commit.commit.tree.sha,
    };
  }

  private async tree(sha: string, recursive: boolean): Promise<{ tree: TreeEntry[]; truncated: boolean }> {
    return this.api(`/git/trees/${sha}${recursive ? "?recursive=1" : ""}`);
  }

  /** Walks folder by folder to the tree for `path`, so large repositories never hit the recursive-listing limit. */
  private async subtree(rootTree: string, path: string): Promise<string | null> {
    let sha = rootTree;
    for (const segment of path.split("/").filter(Boolean)) {
      const { tree } = await this.tree(sha, false);
      const entry = tree.find((e) => e.type === "tree" && e.path === segment);
      if (!entry) return null;
      sha = entry.sha;
    }
    return sha;
  }

  /** Markdown files under the include paths (or the whole repository), with their blob shas. */
  async listMarkdown(rootTree: string, includePaths: string[]): Promise<{ files: RepoFile[]; missing: string[] }> {
    const files = new Map<string, RepoFile>();
    const missing: string[] = [];
    for (const prefix of includePaths.length ? includePaths : [""]) {
      const sha = prefix ? await this.subtree(rootTree, prefix) : rootTree;
      if (!sha) {
        missing.push(prefix);
        continue;
      }
      const { tree, truncated } = await this.tree(sha, true);
      if (truncated) {
        throw new GitHubError(`${prefix || "The repository"} has too many files to list in one go. Add narrower folders to copy, like docs/auditor/10.9.`);
      }
      for (const e of tree) {
        if (e.type !== "blob" || !MARKDOWN.test(e.path) || (e.size ?? 0) > MAX_FILE_BYTES) continue;
        const path = prefix ? `${prefix}/${e.path}` : e.path;
        files.set(path, { path, sha: e.sha, size: e.size ?? 0 });
      }
    }
    return {
      files: [...files.values()].sort((a, b) => a.path.localeCompare(b.path)),
      missing,
    };
  }

  async readFile(commit: string, path: string): Promise<string> {
    const encoded = path.split("/").map(encodeURIComponent).join("/");
    const res = await fetch(`${this.ep.raw}/${this.owner}/${this.repo}/${commit}/${encoded}`, {
      headers: {
        "User-Agent": "DemoIQ-DocSync/1.0",
        ...(this.headers.Authorization ? { Authorization: this.headers.Authorization } : {}),
      },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new GitHubError(`${res.status} reading ${path}`);
    return res.text();
  }

  webUrl(branch: string, path: string): string {
    return `${this.ep.web}/${this.owner}/${this.repo}/blob/${encodeURIComponent(branch)}/${path.split("/").map(encodeURIComponent).join("/")}`;
  }
}
