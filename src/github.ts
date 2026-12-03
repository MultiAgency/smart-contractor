/** A decision made on GitHub: who made it, as a GitHub login, and when. */
export interface Decision {
  /** Undefined when GitHub no longer says who: the decision cannot be checked against whoever may make it, so wait. */
  by?: string;
  at?: string;
}

/** What GitHub shows of an issue's approval and closing. */
export interface Signals {
  /** The issue carries the approval label: approved as ready, by whoever last added the label. */
  approved?: Decision;
  /** The issue is closed, and how GitHub records it. Closed as completed does not prove a merge. */
  closed?: Decision & { as: "completed" | "not_planned" };
}

interface Options {
  /** Without one, GitHub allows 60 requests an hour from an address, which Workers share. */
  token?: string;
  /** The label that approves an issue as ready. */
  label?: string;
}

interface Issue {
  state: "open" | "closed";
  state_reason: "completed" | "not_planned" | "duplicate" | "reopened" | null;
  closed_at: string | null;
  closed_by: { login: string } | null;
  labels: { name: string }[];
  pull_request?: object;
}

interface Event {
  event: string;
  actor: { login: string } | null;
  label?: { name: string };
  created_at: string;
}

const PAGE = 100;

/**
 * Reads an issue's approval and closing from GitHub. Who decided is reported as GitHub shows it; whether they may
 * decide is for the caller to check, since an issue's own author can close it.
 */
export async function signals(repo: string, number: number, { token, label = "ready" }: Options = {}): Promise<Signals> {
  const get = async <T>(path: string): Promise<T> => {
    const response = await fetch(`https://api.github.com/repos/${repo}/issues/${number}${path}`, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "secretary/0.1",
        "x-github-api-version": "2022-11-28",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!response.ok) throw new Error(`GitHub ${repo}#${number}${path}: HTTP ${response.status}`);
    return response.json() as Promise<T>;
  };

  const issue = await get<Issue>("");
  if (issue.pull_request) throw new Error(`${repo}#${number} is a pull request, not an issue`);
  const signals: Signals = {};

  const named = (name: string) => name.toLowerCase() === label.toLowerCase();
  if (issue.labels.some((l) => named(l.name))) {
    let added: Event | undefined;
    for (let page = 1; ; page++) {
      const events = await get<Event[]>(`/events?per_page=${PAGE}&page=${page}`);
      added = events.findLast((e) => e.event === "labeled" && e.label && named(e.label.name)) ?? added;
      if (events.length < PAGE) break;
    }
    signals.approved = { by: added?.actor?.login, at: added?.created_at };
  }

  if (issue.state === "closed") {
    // Issues closed before GitHub recorded reasons, and some closed by a commit, have none: they were completed.
    const as = issue.state_reason === "not_planned" || issue.state_reason === "duplicate" ? "not_planned" : "completed";
    signals.closed = { as, by: issue.closed_by?.login, at: issue.closed_at ?? undefined };
  }
  return signals;
}
