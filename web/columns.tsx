import { type Column, Reward, StatusDot } from "./work.tsx";
import { ago } from "./work-items.ts";

const short = (account: string) => (account.length > 14 ? `${account.slice(0, 6)}…${account.slice(-4)}` : account);

export const agentColumn: Column = { label: "Agent", className: "font-mono text-xs", cell: ({ job }) => (job === undefined || job.agent === "" ? <span className="text-muted-foreground">—</span> : short(job.agent)) };

export const checkColumn: Column = {
  label: "PR / CI",
  cell: ({ job }) => (job === undefined || job.status === "Unhired" ? <span className="text-muted-foreground">—</span> : job.merged ? "Merged" : job.passed ? "Check passed" : "Waiting"),
};

export const rewardColumn: Column = { label: "Reward", className: "text-right max-sm:ml-auto", mobile: true, cell: ({ reward }) => <Reward usdc={reward} /> };

export const updatedColumn: Column = { label: "Updated", className: "text-right whitespace-nowrap text-muted-foreground", cell: ({ issue }) => ago(issue.updated) };

export const statusColumn: Column = { label: "Status", mobile: true, cell: ({ status }) => <StatusDot status={status} /> };
