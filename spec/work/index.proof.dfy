// spec/work/index.md, "An issue is proved only when its bundle passes every check, and a failed proof names the first check that failed"
lemma FailedChecks(passed: seq<Check>)
  ensures ProofLib.Filter((check: Check) => !((check in passed)), checks)
    == (if Check.Hashes in passed then [] else [Check.Hashes])
     + (if Check.Attestation in passed then [] else [Check.Attestation])
     + (if Check.Decrypts in passed then [] else [Check.Decrypts])
     + (if Check.Matches in passed then [] else [Check.Matches])
{
  ProofLib.FilterCons((check: Check) => !((check in passed)), checks);
  ProofLib.FilterCons((check: Check) => !((check in passed)), checks[1..]);
  ProofLib.FilterCons((check: Check) => !((check in passed)), checks[2..]);
  ProofLib.FilterCons((check: Check) => !((check in passed)), checks[3..]);
  ProofLib.FilterNil((check: Check) => !((check in passed)), checks[4..]);
}

lemma FailedFirstIsFiltered(passed: seq<Check>)
  ensures failedFirst(passed) == (if |ProofLib.Filter((check: Check) => !((check in passed)), checks)| == 0 then [] else [nthOr0_work(ProofLib.Filter((check: Check) => !((check in passed)), checks), 0, Check.Hashes)])
{
}

lemma lawProvedOnlyWhenEveryCheckPasses_ensures(passed: seq<Check>)
  ensures (lawProvedOnlyWhenEveryCheckPasses(passed) == true)
{
  FailedChecks(passed);
  FailedFirstIsFiltered(passed);
}

lemma lawAFailedProofNamesTheFirstCheckThatFailed_ensures(passed: seq<Check>)
  ensures (lawAFailedProofNamesTheFirstCheckThatFailed(passed) == true)
{
  FailedChecks(passed);
  FailedFirstIsFiltered(passed);
}

// spec/work/index.md, "On its own, the Contractor writes when the retainer is paid and when the budget is funded, and posts the highest-ranked checkable drafts"
lemma BelowCons(xs: seq<Found>, b: int)
  requires |xs| > 0
  ensures below(xs, b) == (if postable(xs[0]) && foundRank(xs[0]) < b then 1 else 0) + below(xs[1..], b)
{
  reveal Std.Collections.Seq.Filter();
}

lemma BelowNil(xs: seq<Found>, b: int)
  requires |xs| == 0
  ensures below(xs, b) == 0
{
  reveal Std.Collections.Seq.Filter();
}

lemma BelowBounds(xs: seq<Found>, b: int)
  ensures 0 <= below(xs, b) <= |xs|
{
  if |xs| > 0 { BelowCons(xs, b); BelowBounds(xs[1..], b); } else { BelowNil(xs, b); }
}

lemma BelowConcat(xs: seq<Found>, ys: seq<Found>, b: int)
  ensures below(xs + ys, b) == below(xs, b) + below(ys, b)
{
  if |xs| > 0 {
    assert (xs + ys)[1..] == xs[1..] + ys;
    BelowCons(xs + ys, b); BelowCons(xs, b);
    BelowConcat(xs[1..], ys, b);
  } else {
    assert xs + ys == ys;
    BelowNil(xs, b);
  }
}

lemma AtRankCons(xs: seq<Found>, k: int)
  requires |xs| > 0
  ensures atRank(xs, k) == (if postable(xs[0]) && foundRank(xs[0]) == k then [xs[0]] else []) + atRank(xs[1..], k)
{
  reveal Std.Collections.Seq.Filter();
}

lemma AtRankNil(xs: seq<Found>, k: int)
  requires |xs| == 0
  ensures atRank(xs, k) == []
{
  reveal Std.Collections.Seq.Filter();
}

lemma AtRankElements(xs: seq<Found>, k: int)
  ensures forall i :: 0 <= i < |atRank(xs, k)| ==> postable(atRank(xs, k)[i]) && foundRank(atRank(xs, k)[i]) == k
{
}

lemma BelowAtRank(xs: seq<Found>, k: int, b: int)
  ensures below(atRank(xs, k), b) == (if k < b then |atRank(xs, k)| else 0)
{
  if |xs| > 0 {
    AtRankCons(xs, k);
    BelowAtRank(xs[1..], k, b);
    var head := if postable(xs[0]) && foundRank(xs[0]) == k then [xs[0]] else [];
    BelowConcat(head, atRank(xs[1..], k), b);
    if |head| > 0 { BelowCons(head, b); BelowNil(head[1..], b); } else { BelowNil(head, b); }
  } else {
    AtRankNil(xs, k);
    BelowNil(atRank(xs, k), b);
  }
}

lemma BelowSplit(c: seq<Found>, b: int)
  ensures below(c, b) == (if 1 < b then |atRank(c, 1)| else 0) + (if 2 < b then |atRank(c, 2)| else 0) + (if 3 < b then |atRank(c, 3)| else 0)
    + (if 4 < b then |atRank(c, 4)| else 0) + (if 5 < b then |atRank(c, 5)| else 0)
{
  if |c| > 0 {
    AtRankCons(c, 1); AtRankCons(c, 2); AtRankCons(c, 3); AtRankCons(c, 4); AtRankCons(c, 5);
    BelowCons(c, b);
    BelowSplit(c[1..], b);
  } else {
    AtRankNil(c, 1); AtRankNil(c, 2); AtRankNil(c, 3); AtRankNil(c, 4); AtRankNil(c, 5);
    BelowNil(c, b);
  }
}

lemma RankedBelow(c: seq<Found>, b: int)
  ensures below(ranked(c), b) == below(c, b)
{
  var a1, a2, a3, a4, a5 := atRank(c, 1), atRank(c, 2), atRank(c, 3), atRank(c, 4), atRank(c, 5);
  BelowConcat(a1, a2, b); BelowConcat(a1 + a2, a3, b); BelowConcat(a1 + a2 + a3, a4, b); BelowConcat(a1 + a2 + a3 + a4, a5, b);
  BelowAtRank(c, 1, b); BelowAtRank(c, 2, b); BelowAtRank(c, 3, b); BelowAtRank(c, 4, b); BelowAtRank(c, 5, b);
  BelowSplit(c, b);
}

lemma SortedConcat(xs: seq<Found>, ys: seq<Found>)
  requires forall i :: 0 <= i < |xs| ==> postable(xs[i])
  requires forall i :: 0 <= i < |ys| ==> postable(ys[i])
  requires forall i, j :: 0 <= i < j < |xs| ==> foundRank(xs[i]) <= foundRank(xs[j])
  requires forall i, j :: 0 <= i < j < |ys| ==> foundRank(ys[i]) <= foundRank(ys[j])
  requires forall i, j :: 0 <= i < |xs| && 0 <= j < |ys| ==> foundRank(xs[i]) <= foundRank(ys[j])
  ensures forall i :: 0 <= i < |xs + ys| ==> postable((xs + ys)[i])
  ensures forall i, j :: 0 <= i < j < |xs + ys| ==> foundRank((xs + ys)[i]) <= foundRank((xs + ys)[j])
{
  var s := xs + ys;
  forall i | 0 <= i < |s| ensures postable(s[i]) {
    if i >= |xs| { assert s[i] == ys[i - |xs|]; }
  }
  forall i, j | 0 <= i < j < |s| ensures foundRank(s[i]) <= foundRank(s[j]) {
    if j < |xs| { } else if i >= |xs| { assert s[i] == ys[i - |xs|] && s[j] == ys[j - |xs|]; } else { assert s[j] == ys[j - |xs|]; }
  }
}

lemma RankedSorted(c: seq<Found>)
  ensures forall i :: 0 <= i < |ranked(c)| ==> postable(ranked(c)[i])
  ensures forall i, j :: 0 <= i < j < |ranked(c)| ==> foundRank(ranked(c)[i]) <= foundRank(ranked(c)[j])
{
  var a1, a2, a3, a4, a5 := atRank(c, 1), atRank(c, 2), atRank(c, 3), atRank(c, 4), atRank(c, 5);
  AtRankElements(c, 1); AtRankElements(c, 2); AtRankElements(c, 3); AtRankElements(c, 4); AtRankElements(c, 5);
  SortedConcat(a1, a2);
  SortedConcat(a1 + a2, a3);
  SortedConcat(a1 + a2 + a3, a4);
  SortedConcat(a1 + a2 + a3 + a4, a5);
}

lemma BelowNone(s: seq<Found>, b: int)
  requires forall i :: 0 <= i < |s| ==> foundRank(s[i]) >= b
  ensures below(s, b) == 0
{
  if |s| > 0 { BelowCons(s, b); BelowNone(s[1..], b); } else { BelowNil(s, b); }
}

lemma BelowPrefix(s: seq<Found>, m: int, b: int)
  requires forall i :: 0 <= i < |s| ==> postable(s[i])
  requires forall i, j :: 0 <= i < j < |s| ==> foundRank(s[i]) <= foundRank(s[j])
  requires 0 <= m <= |s|
  ensures below(s[..m], b) == (if m < below(s, b) then m else below(s, b))
{
  BelowBounds(s, b);
  if m == 0 {
    assert s[..m] == [];
    BelowNil(s[..m], b);
  } else if foundRank(s[0]) < b {
    assert s[..m][1..] == s[1..][..m - 1];
    BelowCons(s, b);
    BelowCons(s[..m], b);
    BelowPrefix(s[1..], m - 1, b);
  } else {
    BelowNone(s, b);
    BelowNone(s[..m], b);
  }
}

lemma FoldTake(f: (seq<Found>, Found) -> seq<Found>, count: int, acc: seq<Found>, s: seq<Found>)
  requires forall a: seq<Found>, x: Found :: f(a, x) == (if |a| < count then a + [x] else a)
  ensures Std.Collections.Seq.FoldLeft(f, acc, s) == (if |acc| >= count then acc else acc + s[..(if |s| < count - |acc| then |s| else count - |acc|)])
  decreases |s|
{
  if |s| > 0 {
    FoldTake(f, count, f(acc, s[0]), s[1..]);
    if |acc| < count {
      assert acc + [s[0]] + s[1..][..(if |s| - 1 < count - |acc| - 1 then |s| - 1 else count - |acc| - 1)] == acc + s[..(if |s| < count - |acc| then |s| else count - |acc|)];
    }
  } else {
    assert s[..0] == [];
  }
}

lemma UnattendedIsPrefix(candidates: seq<Found>, count: int)
  ensures var s := ranked(candidates); var cap := if count < 0 then 0 else count;
    unattended(candidates, count) == s[..(if |s| < cap then |s| else cap)]
{
  var f := (acc: seq<Found>, f: Found) => (if (|acc| < count) then (acc + [f]) else acc);
  FoldTake(f, count, [], ranked(candidates));
  assert unattended(candidates, count) == Std.Collections.Seq.FoldLeft(f, [], ranked(candidates));
}

lemma PostedBound(candidates: seq<Found>, count: int, b: int)
  ensures var cap := if count < 0 then 0 else count;
    below(unattended(candidates, count), b) == (if below(candidates, b) < cap then below(candidates, b) else cap)
{
  var s := ranked(candidates);
  var cap := if count < 0 then 0 else count;
  var m := if |s| < cap then |s| else cap;
  UnattendedIsPrefix(candidates, count);
  RankedSorted(candidates);
  BelowPrefix(s, m, b);
  BelowBounds(s, b);
  RankedBelow(candidates, b);
}

lemma lawPostsTheHighestRankedCheckableDrafts_ensures(candidates: seq<Found>, count: int)
  ensures (lawPostsTheHighestRankedCheckableDrafts(candidates, count) == true)
{
  UnattendedIsPrefix(candidates, count);
  RankedSorted(candidates);
  PostedBound(candidates, count, 1); PostedBound(candidates, count, 2); PostedBound(candidates, count, 3);
  PostedBound(candidates, count, 4); PostedBound(candidates, count, 5); PostedBound(candidates, count, 6);
}
