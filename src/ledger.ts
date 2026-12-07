//@ backend dafny
// spec/index.md, "Story: Trust the money"; spec/index.md, "Each person's balance is what they paid as the customer and were refunded, and what they are owed and were paid as an agent"
import {
  type Budget, type Event, type Role, fundedBy, initial, inv, jobAt, owedOn, paidOn, refundedTo, retainerOf, step,
} from "../gen/index.ts";

export interface Sent { event: Event; by: Role }

export interface Balance { retainer: number; funded: number; refunded: number; owed: number; paid: number }

export interface Totals {
  retainer: number;
  funded: number;
  buildPaid: number;
  refunded: number;
  buildCommitted: number;
  uncommitted: number;
  ownPaid: number;
  ownCommitted: number;
}

export function next(budget: Budget, sent: Sent): Budget {
  //@ requires inv(budget)
  //@ ensures inv(\result)
  let after = step(budget, sent.event, sent.by);
  if (!inv(after)) after = budget;
  return after;
}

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
    let j = 0;
    while (j < budget.hired.length) {
      //@ invariant 0 <= j && j <= budget.hired.length
      //@ invariant owed >= 0 && paid >= 0 && paid <= owed
      const job = jobAt(budget, budget.hired[j]);
      owed = owed + owedOn(job, who);
      paid = paid + paidOn(job, who);
      j = j + 1;
    }
    k = k + 1;
  }
  return { retainer, funded, refunded, owed, paid };
}

export function totals(logs: Sent[][]): Totals {
  //@ ensures \result.funded === \result.buildPaid + \result.refunded + \result.buildCommitted + \result.uncommitted
  //@ ensures \result.refunded >= 0 && \result.uncommitted >= 0
  //@ ensures \result.ownCommitted <= \result.retainer - \result.ownPaid
  let retainer = 0;
  let funded = 0;
  let buildFeesPaid = 0;
  let refunded = 0;
  let buildFeesCommitted = 0;
  let uncommitted = 0;
  let ownFeesPaid = 0;
  let ownFeesCommitted = 0;
  let k = 0;
  while (k < logs.length) {
    //@ invariant 0 <= k && k <= logs.length
    //@ invariant funded === buildFeesPaid + refunded + buildFeesCommitted + uncommitted
    //@ invariant refunded >= 0 && uncommitted >= 0
    //@ invariant ownFeesCommitted <= retainer - ownFeesPaid
    const budget = replay(logs[k]);
    retainer = retainer + budget.retainer;
    funded = funded + budget.funded;
    buildFeesPaid = buildFeesPaid + budget.buildPaid;
    refunded = refunded + budget.refunded;
    buildFeesCommitted = buildFeesCommitted + budget.buildCommitted;
    uncommitted = uncommitted + budget.uncommitted;
    ownFeesPaid = ownFeesPaid + budget.ownPaid;
    ownFeesCommitted = ownFeesCommitted + budget.ownCommitted;
    k = k + 1;
  }
  return {
    retainer, funded, buildPaid: buildFeesPaid, refunded, buildCommitted: buildFeesCommitted, uncommitted, ownPaid: ownFeesPaid, ownCommitted: ownFeesCommitted,
  };
}
