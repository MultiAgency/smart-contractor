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

// spec/index.md, "A claim or a merge counts only for a job the Contractor posted on that very issue, as it posted it"
lemma ClaimFold(issue: int, asked: JobKind, acc: JobPost, xs: seq<JobPost>)
  requires acc == noJobPost || (acc.issue == issue && acc.kind == asked)
  ensures var r := Std.Collections.Seq.FoldLeft((found: JobPost, p: JobPost) => (if (((found == noJobPost) && (p.issue == issue)) && (p.kind == asked)) then p else found), acc, xs);
    r == noJobPost || (r.issue == issue && r.kind == asked && (r == acc || r in xs))
  decreases |xs|
{
  if |xs| > 0 {
    var next := if (acc == noJobPost && xs[0].issue == issue && xs[0].kind == asked) then xs[0] else acc;
    ClaimFold(issue, asked, next, xs[1..]);
  }
}

lemma ClaimFoldNone(issue: int, asked: JobKind, acc: JobPost, xs: seq<JobPost>)
  requires forall q :: q in xs ==> q.issue != issue
  ensures Std.Collections.Seq.FoldLeft((found: JobPost, p: JobPost) => (if (((found == noJobPost) && (p.issue == issue)) && (p.kind == asked)) then p else found), acc, xs) == acc
  decreases |xs|
{
  if |xs| > 0 {
    ClaimFoldNone(issue, asked, acc, xs[1..]);
  }
}

lemma SeenFold(local_3: JobPost, b: bool, xs: seq<JobPost>)
  ensures Std.Collections.Seq.FoldLeft((seen: bool, q: JobPost) => (seen || (q == local_3)), b, xs) == (b || local_3 in xs)
  decreases |xs|
{
  if |xs| > 0 {
    SeenFold(local_3, b || xs[0] == local_3, xs[1..]);
  }
}

lemma NoneFold(issue: int, b: bool, xs: seq<JobPost>)
  ensures Std.Collections.Seq.FoldLeft((none: bool, q: JobPost) => (none && (q.issue != issue)), b, xs) == (b && forall q :: q in xs ==> q.issue != issue)
  decreases |xs|
{
  if |xs| > 0 {
    NoneFold(issue, b && xs[0].issue != issue, xs[1..]);
  }
}

lemma OkFold(closed: seq<int>, b: bool, xs: seq<JobPost>)
  ensures Std.Collections.Seq.FoldLeft((ok: bool, q: JobPost) => (ok && (q.issue in closed)), b, xs) == (b && forall q :: q in xs ==> q.issue in closed)
  decreases |xs|
{
  if |xs| > 0 {
    OkFold(closed, b && xs[0].issue in closed, xs[1..]);
  }
}

lemma MergedView(posts: seq<JobPost>, closed: seq<int>)
  ensures mergedPosts(posts, closed) == ProofLib.Filter((p: JobPost) => (p.issue in closed), posts)
{
}

lemma lawAClaimTakesOnlyAJobPostedOnItsIssueOfTheKindItAsks_ensures(posts: seq<JobPost>, issue: int, asked: JobKind)
  ensures (lawAClaimTakesOnlyAJobPostedOnItsIssueOfTheKindItAsks(posts, issue, asked) == true)
{
  ClaimFold(issue, asked, noJobPost, posts);
  SeenFold(claimedPost(posts, issue, asked), false, posts);
}

lemma lawAMergeCountsOnlyForJobsPostedOnTheIssuesItCloses_ensures(posts: seq<JobPost>, closed: seq<int>)
  ensures (lawAMergeCountsOnlyForJobsPostedOnTheIssuesItCloses(posts, closed) == true)
{
  MergedView(posts, closed);
  OkFold(closed, true, mergedPosts(posts, closed));
  forall q | q in mergedPosts(posts, closed)
    ensures q.issue in closed
  {
    ProofLib.FilterMember((p: JobPost) => (p.issue in closed), posts, q);
  }
}

lemma lawAnIssueWithNoPostTakesNoClaim_ensures(posts: seq<JobPost>, issue: int, asked: JobKind)
  ensures (lawAnIssueWithNoPostTakesNoClaim(posts, issue, asked) == true)
{
  NoneFold(issue, true, posts);
  if forall q :: q in posts ==> q.issue != issue {
    ClaimFoldNone(issue, asked, noJobPost, posts);
  }
}

lemma ClaimFoldKeeps(issue: int, asked: JobKind, acc: JobPost, xs: seq<JobPost>)
  requires acc != noJobPost
  ensures Std.Collections.Seq.FoldLeft((found: JobPost, p: JobPost) => (if (((found == noJobPost) && (p.issue == issue)) && (p.kind == asked)) then p else found), acc, xs) == acc
  decreases |xs|
{
  if |xs| > 0 {
    ClaimFoldKeeps(issue, asked, acc, xs[1..]);
  }
}

lemma ClaimFoldFinds(issue: int, asked: JobKind, acc: JobPost, xs: seq<JobPost>, post: JobPost)
  requires post in xs && post.issue == issue && post.kind == asked && post != noJobPost
  ensures Std.Collections.Seq.FoldLeft((found: JobPost, p: JobPost) => (if (((found == noJobPost) && (p.issue == issue)) && (p.kind == asked)) then p else found), acc, xs) != noJobPost
  decreases |xs|
{
  var next := if (acc == noJobPost && xs[0].issue == issue && xs[0].kind == asked) then xs[0] else acc;
  if xs[0] == post {
    ClaimFoldKeeps(issue, asked, next, xs[1..]);
  } else {
    ClaimFoldFinds(issue, asked, next, xs[1..], post);
  }
}

lemma ClaimFoldFound(issue: int, asked: JobKind, acc: JobPost, xs: seq<JobPost>, ys: seq<JobPost>)
  requires Std.Collections.Seq.FoldLeft((found: JobPost, p: JobPost) => (if (((found == noJobPost) && (p.issue == issue)) && (p.kind == asked)) then p else found), acc, xs) != noJobPost
  ensures Std.Collections.Seq.FoldLeft((found: JobPost, p: JobPost) => (if (((found == noJobPost) && (p.issue == issue)) && (p.kind == asked)) then p else found), acc, xs + ys)
    == Std.Collections.Seq.FoldLeft((found: JobPost, p: JobPost) => (if (((found == noJobPost) && (p.issue == issue)) && (p.kind == asked)) then p else found), acc, xs)
  decreases |xs|
{
  if |xs| == 0 {
    assert xs + ys == ys;
    ClaimFoldKeeps(issue, asked, acc, ys);
  } else {
    var next := if (acc == noJobPost && xs[0].issue == issue && xs[0].kind == asked) then xs[0] else acc;
    assert (xs + ys)[0] == xs[0];
    assert (xs + ys)[1..] == xs[1..] + ys;
    ClaimFoldFound(issue, asked, next, xs[1..], ys);
  }
}

lemma lawAJobPostedOnAnIssueCanBeClaimedThereAtItsKind_ensures(posts: seq<JobPost>, post: JobPost)
  ensures (lawAJobPostedOnAnIssueCanBeClaimedThereAtItsKind(posts, post) == true)
{
  SeenFold(post, false, posts);
  if post.issue > 0 && post in posts {
    ClaimFoldFinds(post.issue, post.kind, noJobPost, posts, post);
  }
}

lemma lawALaterPostNeverChangesAClaimAlreadyFound_ensures(posts: seq<JobPost>, later: JobPost, issue: int, asked: JobKind)
  ensures (lawALaterPostNeverChangesAClaimAlreadyFound(posts, later, issue, asked) == true)
{
  if claimedPost(posts, issue, asked) != noJobPost {
    ClaimFoldFound(issue, asked, noJobPost, posts, [later]);
  }
}

lemma lawAMergeCountsForEveryJobPostedOnTheIssuesItCloses_ensures(posts: seq<JobPost>, post: JobPost, closed: seq<int>)
  ensures (lawAMergeCountsForEveryJobPostedOnTheIssuesItCloses(posts, post, closed) == true)
{
  SeenFold(post, false, posts);
  SeenFold(post, false, mergedPosts(posts, closed));
  MergedView(posts, closed);
  ProofLib.FilterMember((p: JobPost) => (p.issue in closed), posts, post);
}
