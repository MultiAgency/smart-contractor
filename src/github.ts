/** A GitHub issue, as a buyer names it. */
export interface Issue {
  owner: string;
  repo: string;
  number: number;
}

const NAME = /^[A-Za-z0-9_.-]+$/;

/** Reads `https://github.com/owner/repo/issues/12` or `owner/repo#12`. */
export function parseIssue(reference: string): Issue | undefined {
  const match =
    /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/issues\/(\d+)\/?$/.exec(reference.trim()) ??
    /^([^/#\s]+)\/([^/#\s]+)#(\d+)$/.exec(reference.trim());
  if (!match || !NAME.test(match[1]) || !NAME.test(match[2])) return undefined;
  return { owner: match[1], repo: match[2], number: Number(match[3]) };
}

export function issueUrl({ owner, repo, number }: Issue): string {
  return `https://github.com/${owner}/${repo}/issues/${number}`;
}

async function github<T>(env: Env, path: string): Promise<{ status: number; body?: T }> {
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "secretary/0.1",
    "x-github-api-version": "2022-11-28",
  };
  // Without a token GitHub allows 60 requests an hour per IP address, which Workers share.
  if (env.GITHUB_TOKEN) headers.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  const response = await fetch(`https://api.github.com${path}`, { headers, signal: AbortSignal.timeout(5_000) });
  return response.ok ? { status: response.status, body: (await response.json()) as T } : { status: response.status };
}

/** Why an issue can't be taken as a job, or undefined if it can: it must be open, and in a public repo. */
export async function unworkable(env: Env, { owner, repo, number }: Issue): Promise<string | undefined> {
  const [repository, issue] = await Promise.all([
    github<{ private: boolean; archived: boolean }>(env, `/repos/${owner}/${repo}`),
    github<{ state: string; pull_request?: unknown }>(env, `/repos/${owner}/${repo}/issues/${number}`),
  ]);
  if (repository.status === 404 || issue.status === 404) return "No such issue in a public repository.";
  if (!repository.body || !issue.body) throw new Error(`GitHub: HTTP ${repository.status} / ${issue.status}`);
  if (repository.body.private) return "The repository is private.";
  if (repository.body.archived) return "The repository is archived.";
  if (issue.body.pull_request) return "That number is a pull request, not an issue.";
  if (issue.body.state !== "open") return "The issue is closed.";
  return undefined;
}
