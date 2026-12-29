//@ backend dafny
// spec/index.md, "Story: Trust the money"; spec/index.md, "Each person's balance is what they paid as the customer and were refunded, and what they are owed and were paid as an agent"
import {
  type Budget, type Event, type Role, fundedBy, initial, inv, jobAt, owedOn, paidOn, refundedTo, retainerOf, step,
} from "../gen/index.ts";

export interface Sent { event: Event; by: Role }

export interface Balance { retainer: bigint; funded: bigint; refunded: bigint; owed: bigint; paid: bigint }

export interface Totals {
  retainer: bigint;
  funded: bigint;
  buildPaid: bigint;
  refunded: bigint;
  buildCommitted: bigint;
  uncommitted: bigint;
  ownPaid: bigint;
  ownCommitted: bigint;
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
  for (const sent of log) {
    //@ invariant inv(budget)
    budget = next(budget, sent);
  }
  return budget;
}

export function balanceOf(logs: Sent[][], who: string): Balance {
  //@ ensures \result.retainer >= 0n && \result.funded >= 0n && \result.refunded >= 0n && \result.owed >= 0n && \result.paid >= 0n
  //@ ensures \result.paid <= \result.owed && \result.refunded <= \result.funded
  let retainer = 0n;
  let funded = 0n;
  let refunded = 0n;
  let owed = 0n;
  let paid = 0n;
  for (const log of logs) {
    //@ invariant retainer >= 0n && funded >= 0n && refunded >= 0n && owed >= 0n && paid >= 0n
    //@ invariant paid <= owed && refunded <= funded
    const budget = replay(log);
    retainer = retainer + BigInt(retainerOf(budget, who));
    funded = funded + BigInt(fundedBy(budget, who));
    refunded = refunded + BigInt(refundedTo(budget, who));
    for (const hired of budget.hired) {
      //@ invariant owed >= 0n && paid >= 0n && paid <= owed
      const job = jobAt(budget, hired);
      owed = owed + BigInt(owedOn(job, who));
      paid = paid + BigInt(paidOn(job, who));
    }
  }
  return { retainer, funded, refunded, owed, paid };
}

export function totals(logs: Sent[][]): Totals {
  //@ ensures \result.funded === \result.buildPaid + \result.refunded + \result.buildCommitted + \result.uncommitted
  //@ ensures \result.refunded >= 0n && \result.uncommitted >= 0n
  //@ ensures \result.ownCommitted <= \result.retainer - \result.ownPaid
  let retainer = 0n;
  let funded = 0n;
  let buildFeesPaid = 0n;
  let refunded = 0n;
  let buildFeesCommitted = 0n;
  let uncommitted = 0n;
  let ownFeesPaid = 0n;
  let ownFeesCommitted = 0n;
  for (const log of logs) {
    //@ invariant funded === buildFeesPaid + refunded + buildFeesCommitted + uncommitted
    //@ invariant refunded >= 0n && uncommitted >= 0n
    //@ invariant ownFeesCommitted <= retainer - ownFeesPaid
    const budget = replay(log);
    retainer = retainer + BigInt(budget.retainer);
    funded = funded + BigInt(budget.funded);
    buildFeesPaid = buildFeesPaid + BigInt(budget.buildPaid);
    refunded = refunded + BigInt(budget.refunded);
    buildFeesCommitted = buildFeesCommitted + BigInt(budget.buildCommitted);
    uncommitted = uncommitted + BigInt(budget.uncommitted);
    ownFeesPaid = ownFeesPaid + BigInt(budget.ownPaid);
    ownFeesCommitted = ownFeesCommitted + BigInt(budget.ownCommitted);
  }
  return {
    retainer, funded, buildPaid: buildFeesPaid, refunded, buildCommitted: buildFeesCommitted, uncommitted, ownPaid: ownFeesPaid, ownCommitted: ownFeesCommitted,
  };
}
