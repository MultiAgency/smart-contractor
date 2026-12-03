//@ backend dafny
// spec/index.md, "Story: Trust the money"; spec/index.md, "Each person's balance is what they paid as the customer and were refunded, and what they are owed and were paid as an agent"
import {
  type Budget, type Event, type Role, committed, fundedBy, initial, inv, owedTo, paidOut, paidTo, refundedTo, retainerOf, step,
} from "../gen/index.ts";

/** An event and who sent it, as the budget's log keeps them. */
export interface Sent { event: Event; by: Role }

/** What one person paid as a customer and was refunded, and is owed and was paid as an agent. */
export interface Balance { retainer: number; funded: number; refunded: number; owed: number; paid: number }

/** Every budget's money added up: what was funded, released to build agents, refunded, committed and uncommitted, and MultiAgency's write fees beside its retainers. */
export interface Totals {
  retainer: number;
  funded: number;
  buildPaid: number;
  refunded: number;
  buildCommitted: number;
  uncommitted: number;
  writePaid: number;
  writeCommitted: number;
}

/**
 * The budget after one more event of its log. An event the rules reject leaves it as it was. The spec proves that a
 * step keeps every rule, so the budget is always the step's result; keeping the one before otherwise only lets this
 * contract be proved on its own.
 */
export function next(budget: Budget, sent: Sent): Budget {
  //@ requires inv(budget)
  //@ ensures inv(\result)
  let after = step(budget, sent.event, sent.by);
  if (!inv(after)) after = budget;
  return after;
}

/** Rebuild a budget from its log. Events the rules reject are skipped. */
export function replay(log: Sent[]): Budget {
  //@ ensures inv(\result)
  let budget: Budget = initial;
  let i = 0;
  while (i < log.length) {
    //@ invariant 0 <= i && i <= log.length
    //@ invariant inv(budget)
    budget = next(budget, log[i]);
    i = i + 1;
  }
  return budget;
}

/** One person's balance across every budget's log, each replayed: nobody is paid more than they are owed, nor refunded more than they funded. */
export function balanceOf(logs: Sent[][], who: string): Balance {
  //@ ensures \result.retainer >= 0 && \result.funded >= 0 && \result.refunded >= 0 && \result.owed >= 0 && \result.paid >= 0
  //@ ensures \result.paid <= \result.owed && \result.refunded <= \result.funded
  let retainer = 0;
  let funded = 0;
  let refunded = 0;
  let owed = 0;
  let paid = 0;
  let k = 0;
  while (k < logs.length) {
    //@ invariant 0 <= k && k <= logs.length
    //@ invariant retainer >= 0 && funded >= 0 && refunded >= 0 && owed >= 0 && paid >= 0
    //@ invariant paid <= owed && refunded <= funded
    const budget = replay(logs[k]);
    retainer = retainer + retainerOf(budget, who);
    funded = funded + fundedBy(budget, who);
    refunded = refunded + refundedTo(budget, who);
    owed = owed + owedTo(budget, who);
    paid = paid + paidTo(budget, who);
    k = k + 1;
  }
  return { retainer, funded, refunded, owed, paid };
}

/** Every budget's log replayed and added up: what was funded is accounted for to the cent, and the write fees MultiAgency committed are covered. */
export function totals(logs: Sent[][]): Totals {
  //@ ensures \result.funded === \result.buildPaid + \result.refunded + \result.buildCommitted + \result.uncommitted
  //@ ensures \result.refunded >= 0 && \result.uncommitted >= 0
  //@ ensures \result.writeCommitted <= \result.retainer - \result.writePaid
  let retainer = 0;
  let funded = 0;
  let buildPaid = 0;
  let refunded = 0;
  let buildCommitted = 0;
  let uncommitted = 0;
  let writePaid = 0;
  let writeCommitted = 0;
  let k = 0;
  while (k < logs.length) {
    //@ invariant 0 <= k && k <= logs.length
    //@ invariant funded === buildPaid + refunded + buildCommitted + uncommitted
    //@ invariant refunded >= 0 && uncommitted >= 0
    //@ invariant writeCommitted <= retainer - writePaid
    const budget = replay(logs[k]);
    retainer = retainer + budget.retainer;
    funded = funded + budget.funded;
    buildPaid = buildPaid + paidOut(budget, "Build");
    refunded = refunded + budget.refunded;
    buildCommitted = buildCommitted + committed(budget, "Build");
    uncommitted = uncommitted + budget.uncommitted;
    writePaid = writePaid + paidOut(budget, "Write");
    writeCommitted = writeCommitted + committed(budget, "Write");
    k = k + 1;
  }
  return { retainer, funded, buildPaid, refunded, buildCommitted, uncommitted, writePaid, writeCommitted };
}
