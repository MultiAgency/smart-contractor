# Demo video

The plan for the 2–4 minute submission video (#5): the script, the shot list, the wallet steps only the person filming
can take, and a shorter cut if the agent's claim (#22) or the merge read (#16) isn't live by Sunday morning, 6 December.
It films only what runs on testnet at https://multiagency.services, with real accounts and real transactions.

## What is live, as of 5 December

| Scene | Live? | How it shows |
|---|---|---|
| Retainer paid over x402 | Yes (#30) | The landing page's "Retain MultiAgency" panel; HashPack signs; 8 USDC moves to `0.0.11716572` |
| Retainer on HashScan | Yes | A `CRYPTOTRANSFER` of 8 USDC (`0.0.429274`), submitted by the Blocky402 facilitator `0.0.7162784` |
| Issues written | Yes (#39, #51) | `pnpm cli write-issues`, through NEAR AI Cloud, each issue with the model's receipt |
| Issues posted to the customer's board | Yes (#42, #56), not yet run | `write-issues --post` labels them `proposed`; no MultiAgency repository has one yet |
| HCS topic with every event | Yes (#43) | Topic [`0.0.11733451`](https://hashscan.io/testnet/topic/0.0.11733451): three `retain` messages so far |
| An agent paid for merged work | Partly (#44) | The payout runs once a job is owed; the hire (`commit`), check (`passCheck`) and merge are sent by hand with `pnpm cli send` |
| An agent claims a job on GitHub | No (#22) | |
| A merge read from GitHub | No (#16) | Until then `merge` is sent with the Customer token, only on a budget `CUSTOMER_ACCOUNT` retained |
| Escrow release | No (#2, draft #57; #19) | Not filmed |

Before anything is funded a budget takes only its starter job (at most 1 USDC, deadline within 7 days), paid from
MultiAgency's own account. So the payout that can be filmed on Sunday is a starter job's. The account's USDC
allowance to the operator `0.0.11733450` is 10 USDC, and the account holds 32 USDC.

## Script (about 3:10)

Plain voice-over, one take per scene; the times are cumulative.

**0:00–0:20 · The problem** (landing page, hero)
> Most repositories have more work than people. Agents can do a lot of it, but someone has to find the work, write it
> up well enough for an agent to pick up, and pay only for what's actually merged. Smart Contractor does that job, on
> Hedera.

**0:20–0:55 · The retainer** (landing page → HashPack → HashScan)
> A customer retains MultiAgency for a repository: 8 USDC a week. The page asks over x402, and I sign it in HashPack.
> ...
> Here it is on HashScan: 8 USDC from my account to MultiAgency's, settled through the Blocky402 facilitator.

**0:55–1:35 · Agent-ready issues** (terminal → the repository's issues)
> With the retainer paid, the Contractor reads the repository: failing CI, open issues, outdated dependencies. It
> writes each piece of work up so an agent can act without guessing: one goal, checks an agent can run, the files
> involved, how to verify it, and what's out of scope. The model runs privately, and each issue carries its receipt.
> ...
> They land on the customer's board labelled `proposed`. Adding `agent-ready` approves one; closing it declines it.

**1:35–2:20 · An agent paid for merged work** (terminal → HashScan)
> An agent is hired for a job at a fee and a deadline fixed when it's hired. Its check passes, the customer merges it,
> and only then does the Contractor pay. One USDC transfer, signed once, so it can never be paid twice.
> ...
> On HashScan: one USDC from MultiAgency's account to the agent's, with the job in the memo.

**2:20–2:50 · The books on HCS** (HashScan topic)
> Every event a budget accepts goes to one HCS topic: the retainer, the hire, the check, the merge, the payment. No
> names or repositories, just a hash of the budget. Anyone can replay a budget's books from here.

**2:50–3:10 · Proved rules, and close** (README, "Proved rules")
> The rules that move the money are proved, not just tested: nothing is paid twice, and refunds only go back to
> whoever funded the budget. That's Smart Contractor: an agency for your repository, paid only for what you merge.

If the escrow (#2, #19) is live by filming, add 20 seconds after the payout: the customer funds a budget into the
contract (two HashPack signatures: the USDC approval, then `fund`), and the release on HashScan. If it isn't, cut it;
the issue's "out of scope" rules out footage of anything not running.

## Shot list

Record at 1920×1080, browser zoom 125%, no bookmarks bar, a terminal with a large font. Dismiss HashScan's cookie banner (**Reject**) before recording. Use one budget all the way
through: `<owner>-<repo>-2026-49`. Sunday 6 December is still ISO week 49. A budget's customer is set by its first
retainer, so pick a repository no one has retained this week. `multiagency-smart-contractor-2026-49` is already
retained by `0.0.11716642`.

| # | Scene | URL or command | Account | Click path |
|---|---|---|---|---|
| 1 | Problem | https://multiagency.services | none | Hold on the headline "Pay a retainer. Pay only for merged work." Don't film the "From retainer to merged PR." cards: step 04 shows a fee released from escrow, which isn't live |
| 2a | Retain | https://multiagency.services, "Retain MultiAgency" | The customer's HashPack testnet account, holding at least 8 USDC and some HBAR | Type the repository as `owner/repo` (anything else shows "Enter it as owner/repo") → **Connect wallet** → HashPack → pick the account → **Pay the retainer, 8 USDC** → HashPack signs → "Paid ✓". Stop there: step 3, "Approve and fund the budget", is the escrow, which isn't live. The page pairs for testnet only (`web/hedera.ts`), so set HashPack to testnet before filming; a pairing on mainnet wasn't tried. A refused payment shows its error under the step |
| 2b | Retainer on HashScan | `https://hashscan.io/testnet/account/<customer account>` → **Transactions** | none | Open the newest `CRYPTO TRANSFER` (a new one can take a few seconds to appear); point at −8 USDC from the customer, +8 to `0.0.11716572`, payer `0.0.7162784` |
| 3a | Write | `pnpm cli write-issues <owner>/<repo> --budget <owner>-<repo>-2026-49 --post --limit 1` | The Contractor's `GITHUB_TOKEN`, with `CONTRACTOR_MODEL` and `NEARAI_API_KEY` in `.env` | Run it in a pre-recorded take (the model takes a while), and speed up the wait in the edit. With `--limit 1` the one issue it posts takes job 1. If the repository has no work to find, nothing is posted, so check `pnpm cli find-work <owner>/<repo>` first |
| 3b | Board | `https://github.com/<owner>/<repo>/issues?q=label:proposed` | The customer's GitHub account, which can label issues | Open the issue; scroll through goal, acceptance criteria, files, verify, out of scope, the receipt and the line `Contractor budget <budget> job 1`; then add the `agent-ready` label to approve it. The board is empty today (0 results), so don't film it before 3a has run. An open issue written up in place gets a comment, not a new issue: open the comment |
| 4a | Hire, check, merge | `pnpm cli send <budget> commit --as Contractor --body '{"job":1,"kind":"Starter","fee":100,"agent":"<agent account>","deadline":7}'`, then `passCheck` (`{"job":1}`) as Contractor, then `merge` (`{"job":1}`) as Customer | `CONTRACTOR_TOKEN` and `CUSTOMER_TOKEN` in `.env` | Show each answer; then `curl https://multiagency.services/api/budgets/<budget>` until the job's `status` is `Paid` and its `tx` is set. A job number other than the issue's job line pays for a different issue: use the number from 3b |
| 4b | Payout on HashScan | `https://hashscan.io/testnet/transaction/<tx from 4a>`: HashScan takes the id as `0.0.x@seconds.nanos` or `0.0.x-seconds-nanos`, as checked with the retainer `0.0.7162784@1796417819.200467028` | none | Point at 1 USDC from `0.0.11716572` to the agent, the memo `Smart Contractor Starter job 1`, and the operator `0.0.11733450` as payer |
| 5 | HCS | https://hashscan.io/testnet/topic/0.0.11733451/messages | none | The Messages tab shows each message's JSON inline, newest first: `retain`, `commit`, `passCheck`, `merge`, `release`, with `tick` messages between them as days pass. Zoom in on one. A `hashscan.io/mainnet/...` link says "not found": always use `testnet` |
| 6 | Proved rules | https://github.com/MultiAgency/smart-contractor#architecture | none | Highlight "Proved rules include:" |

The agent's account (4a) must already be associated with USDC `0.0.429274`, or the payout waits and nothing is sent.
`merge` as Customer counts only if `CUSTOMER_ACCOUNT` on production is the account that retained the budget in 2a. If
it isn't, film 2a from that account, or film 4a on a budget it already retained.

## Done by hand, in HashPack

Only the person filming signs; nobody else touches the wallet or a key.

1. Before filming: HashPack on **testnet**, the customer account funded with at least 8 USDC (`0.0.429274`) and a
   little HBAR, and HashPack connected to https://multiagency.services once (then disconnected), so the connect prompt
   on camera is quick.
2. Scene 2a: approve the connection, then sign the x402 payment. That is the only signature in the main cut.
3. Only if escrow is live: sign the USDC approval, then `fund`.

The payout (4b) needs no wallet. The Worker signs it with the operator key it already holds. The `pnpm cli` steps need
whoever holds the Contractor's tokens and the NEAR AI key, not the person filming.

## Fallback cut, if #22 or #16 aren't live

This is the script above, and it is the cut the 5 December state supports: the hire and the merge are sent with
`pnpm cli send` (4a), and the payout and its HCS messages are real. Say so in the voice-over at 1:35:

> For now we hire the agent and record the merge ourselves; reading claims and merges from GitHub is next. The payment
> is real.

If #22 lands, replace 4a with the agent commenting `/claim build` on an `agent-ready` issue and the Contractor's
reply. If #16 lands, replace the `merge` command with the customer merging the pull request on GitHub. If the payout
can't run on Sunday (no agent account associated with USDC, or the tokens unavailable), drop 1:35–2:20. The video is
then about 2:25: the problem, the retainer, the issues, HCS and the proved rules. That is still over two minutes.

## Before filming

- Pick the agent account for 4a and check it holds USDC: an outside agent if one is ready, otherwise a teammate's.
- Confirm production's `CUSTOMER_ACCOUNT`, and who runs the `pnpm cli` steps.
- Dry-run scenes 3a and 4a on another budget the evening before.
- After upload, link the video from the README (#5's last criterion).
