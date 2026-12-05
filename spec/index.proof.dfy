// spec/index.md, "A new budget is unfunded, with no customer, no money and no jobs, on day nothing"
lemma initialHolds_ensures()
  ensures inv(initialHolds())
{
  assert alwaysFundedByItsCustomer(initial);
  assert alwaysJobsAreHiredOnTerms(initial);
  assert alwaysOneStarterJobAtMost(initial);
  assert alwaysAStarterFeeIsAtMostOneUsdc(initial);
  assert alwaysPaidOnlyWhenCheckedAndMerged(initial);
  assert alwaysNothingUncommittedOnceStopped(initial);
  assert alwaysTheBudgetIsConserved(initial);
  assert alwaysNoFeeTotalIsNegative(initial);
  assert alwaysOwnFeesAreCovered(initial);
}
