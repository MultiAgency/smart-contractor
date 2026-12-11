import { App } from "./app.tsx";
import { BudgetRedirect, JobPage, JobsPage, NotFound, RepoPage } from "./public.tsx";
import { match } from "./navigation.ts";

export default function Pages({ pathname }: { readonly pathname: string }) {
  if (pathname === "/app" || pathname.startsWith("/app/")) return <App />;
  if (pathname === "/jobs") return <JobsPage />;
  const job = match("/jobs/:owner/:repo/:issue", pathname);
  if (job !== undefined) return <JobPage key={pathname} owner={job.owner} repo={job.repo} issue={job.issue} />;
  if (pathname === "/r") return <RepoPage key={location.search} />;
  const repository = match("/r/:owner/:repo", pathname);
  if (repository !== undefined) return <RepoPage key={pathname} owner={repository.owner} repo={repository.repo} />;
  if (pathname === "/budget") return <BudgetRedirect />;
  return <NotFound />;
}
