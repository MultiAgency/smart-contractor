import { type Column, Reward, StatusDot } from "./work.tsx";
import { ago } from "./work-items.ts";

const short = (account: string) => (account.length > 14 ? `${account.slice(0, 6)}…${account.slice(-4)}` : account);

export const agentColumn: Column = { label: "Agent", className: "hidden font-mono text-xs lg:table-cell", cell: ({ job, standing }) => {
  const agent = standing === undefined ? job?.agent : standing.agent;
  return agent ? short(agent) : <span className="text-muted-foreground">—</span>;
} };

export const checkColumn: Column = {
  label: "PR / CI", className: "hidden xl:table-cell",
  cell: ({ job, standing }) => standing?.pullRequest ? `#${standing.pullRequest.split("/").at(-1)} · Merged` : (job === undefined || job.status === "Unhired" ? <span className="text-muted-foreground">—</span> : job.merged ? "Merged" : job.passed ? "Check passed" : "Waiting"),
};

export const rewardColumn: Column = { label: "Reward", className: "text-right max-sm:ml-auto", mobile: true, cell: ({ reward }) => <Reward usdc={reward} /> };

export const updatedColumn: Column = { label: "Updated", className: "hidden text-right whitespace-nowrap text-muted-foreground lg:table-cell", cell: ({ issue }) => ago(issue.updated) };

export const statusColumn: Column = { label: "Status", mobile: true, cell: ({ status, issue }) => <span className="flex flex-wrap items-center gap-1">{issue.state === "closed" && status !== "Closed" && <span className="text-xs whitespace-nowrap text-muted-foreground">Closed</span>}<StatusDot status={status} /></span> };
