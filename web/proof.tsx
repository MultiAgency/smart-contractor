import { repositoryJobs, type ShownJob, cents } from "./books.ts";
import { claimFee } from "../gen/index.ts";
import { config, explorer } from "./config.ts";
import { parseRepository } from "./contractor.ts";
import { plain, repositoryIssues, useRead } from "./github.ts";
import { Money } from "./ui.tsx";

const SHOWN = 4;

interface PaidJob {
  readonly job: ShownJob;
  readonly repository: string;
  readonly title: string;
}

const paidIn = async (slug: string): Promise<readonly PaidJob[]> => {
  const repository = parseRepository(slug);
  if (repository === undefined) return [];
  const [read, issues] = await Promise.all([repositoryJobs(repository), repositoryIssues(repository.owner, repository.name)]);
  if (read.kind !== "shown") return [];
  const titles = new Map(issues.map(({ url, title }) => [url.toLowerCase(), plain(title)]));
  return read.jobs.flatMap((job) => {
    const title = titles.get(job.issue.toLowerCase());
    return job.paid && title !== undefined ? [{ job, repository: slug, title }] : [];
  });
};

const paidJobs = async () => {
  const read = await Promise.allSettled(config.ownRepositories.map(paidIn));
  return read.flatMap((each) => (each.status === "fulfilled" ? each.value : [])).sort((a, b) => (b.job.due ?? "").localeCompare(a.job.due ?? "")).slice(0, SHOWN);
};

export default function Proof({ title, hint }: { readonly title: string; readonly hint: string }) {
  const read = useRead(paidJobs, "own-paid-jobs");
  if (read?.kind !== "found" || read.value.length === 0) return null;
  return (
    <section className="fade-in flex flex-col gap-6" aria-labelledby="proof" data-proto-id="proof">
      <div>
        <h2 id="proof" className="text-title font-normal tracking-display">{title}</h2>
        <p className="mt-3 max-w-2xl text-lg text-pretty text-muted-foreground">{hint} These are jobs on our own repositories{config.chain.testnet ? `, paid in test USDC on ${config.chain.name}` : ""}. New jobs pay {cents(claimFee).toFixed(2)} USDC during the pilot.</p>
      </div>
      <ul className="stagger divide-y divide-border overflow-clip rounded-xl border border-border bg-card">
        {read.value.map(({ job, repository, title: name }) => (
          <li key={`${job.budget}#${job.job}`} className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
            <div className="min-w-0 flex-1 basis-72">
              <a className="font-medium text-pretty hover:text-accent" href={job.issue} target="_blank" rel="noreferrer">{name}</a>
              <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground"><span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-ok" />{repository}</p>
            </div>
            <span className="font-mono text-sm"><Money usdc={cents(job.fee)} /> USDC</span>
            <span className="flex gap-4 text-sm">
              {job.pullRequest && <a className="underline underline-offset-4" href={job.pullRequest} target="_blank" rel="noreferrer">Pull request<span className="sr-only"> for {name}</span></a>}
              {job.paid && <a className="underline underline-offset-4" href={explorer.transaction(job.paid)} target="_blank" rel="noreferrer">Payment<span className="sr-only"> for {name}</span></a>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
