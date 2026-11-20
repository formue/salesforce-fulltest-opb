# Advisor 360 Cockpit — slice 0 discovery findings

Read-only discovery run against `oyvind.borgersen@formue.no.fulltest` (alias `vscodeOrg`,
org `00DVc000004FjavMAC`) on 2026-11-17. No writes, no deploys.

Every row below is a measured answer, with the query that produced it. These supersede the
assumptions in "Advisor 360 Cockpit – Implementation Specification v2" §1.

## Confirmed facts

| # | Question | Answer |
|---|---|---|
| 1 | Household model | **FSC `IndustriesHousehold` is real and in use — 25,638 households.** The spec is correct; the repo simply contains no FSC household source. |
| 2 | AUM field | `FinServ__TotalInvestments__c` is non-null on **all** households but **non-zero on only 6,224 (24%)**. See the gap below. |
| 3 | Multi-currency | **Off.** `CurrencyType` is not a supported sObject. Single-currency org. |
| 4 | Account teams | 31,125 rows, but only **2,229 of 25,638 households (8.7%)** carry one. See the team-scope warning below. |
| 5 | Opportunity stages | **Nothing like the spec's.** Actual values below. |
| 6 | Einstein licences | **Unresolved.** The Agentforce/Einstein estate exists and 8 prompt templates run here, but that was measured as a sysadmin. Whether an *advisor persona* holds Einstein Generative AI User is still unknown. |
| 7 | Person accounts | **Enabled — 83,892 person accounts.** |
| 8 | Account OWD | **Private** (`DefaultAccountAccess = None`). Sharing genuinely restricts visibility, so the `with sharing` verification is meaningful. |
| 9 | `ActivityHistories` ceiling | **No governor problem, but latency is real.** Measured in Apex on the largest book: 4.1 s and 4,281 of 50,000 query rows, chunked at 500 parents. See below. |
| 10 | Household activity reality | **Activity lives on members, not households.** See the finding below — this is the most consequential result of the spike. |
| 11 | Account field-history slots | **30 Account fields already tracked.** See the warning below. |

## The finding that shapes slice 1

Activity is logged against **person accounts, not households**:

| Parent queried | Sample | With any activity history |
|---|---|---|
| Households (`IndustriesHousehold`) | 2,000 | 73 (**3.7%**) |
| Person accounts | 200 | 68 (**34%**) |

So a watchlist that reads `ActivityHistories` on the household would report ~96% of the book as
"never contacted". The member → household rollup is **load-bearing, not an edge case**.

Both linkage paths are populated and agree closely:

- `AccountContactRelation` with `FinServ__PrimaryGroup__c = true` resolving to a Household
  record type — **43,364 rows**
- `Account.RelatedHouseholdAccount__c` on person accounts — **43,424 rows**

**Use the ACR path.** It is the FSC-standard relationship, it is what the spec assumes, and it
resolves directly to Household record types. `RelatedHouseholdAccount__c` is a near-duplicate
custom lookup; worth asking the org owners which is authoritative before slice 2 depends on it.

### `ActivityHistories` reaches archived activity — proved on the decisive case

Taking 20 accounts whose **only** Task activity is archived (no visible activity at all):
plain SOQL saw **0 of them**; the subquery surfaced a real date for **8**, e.g. account
`0010700000FfLE6AAN` → task `00TTY00000Jv9YQ2AZ` dated 2024-11-04.

The other 12 are not a subquery failure: every one of their archived tasks has
**`ActivityDate = null`** (closed, archived, no due date). No method could date those, so they
read as never contacted. That is a known and accepted limit — if it matters later, the fallback
would be `CreatedDate`, but a task with no date is weak evidence of client contact.

### Earlier, weaker evidence for the same claim

Of 10 pre-2025 activity ids returned by the subquery, **9 are invisible to a plain
`SELECT ... FROM Task/Event`**, and `--all-rows` confirms `IsArchived = true` on them
(e.g. `00TTY000001Bvtx2AC` 2023-12-18, `00UTY000000AbhR2AS` 2023-12-15). An old date alone
would not have proved this; the invisibility check does.

The cliff is large on both objects: Tasks 252,908 visible of 454,799 (44% archived), Events
36,786 of 80,785 archived (46%). This is what rules out a Task/Event `GROUP BY` design.

### Cost: measured in Apex, not REST

Worst-case real book — the owner with the most households (657), expanded to members
along both edges:

| Measure | Value |
|---|---|
| Parents queried (households + members) | 1,746 |
| Subquery wall clock | **4,103 ms** across 4 chunks of 500 |
| Query rows consumed | **4,281 of 50,000** |
| SOQL statements | 7 of 100 |
| Households receiving a recency date | 448 of 657 (209 never contacted) |

The query is **chunked at 500 parents**. The 50,000-row governor is not the binding
constraint — the parent-row ceiling of a relationship query is, and team scope has never
been measured and may be larger than any "mine" book. Four queries instead of one costs
~1.4 s and removes a cliff that would otherwise appear without warning.

4.1 s exceeds the spec's §8.3 two-second first-render target on the biggest books;
`cacheable=true` carries repeat loads.

### Team scope does not work on households directly

Only **2,229 of 25,638 households (8.7%)** have any `AccountTeamMember` row, while **13,244
person accounts** do. A "My team" filter applied to households would return ~9% of the book.
It must traverse to members, or fall back to `OwnerId` — of which there are 246 distinct
household owners, including non-human ones such as "Kundeservice Norge" (505 households) and
"Internal System User" (400). Decide which before slice 2.

### Two gaps in the ACR rollup path

1. **Business accounts are invisible to it.** `RelatedHouseholdAccount__c` links **16,516
   `IndustriesBusiness` accounts** to households, and 25.7% of those carry activity history.
   The contact-based ACR path structurally cannot see them. If activity against a household's
   linked company counts as client contact, the rollup needs `RelatedHouseholdAccount__c` as a
   second edge. **Ask the org owners** — this is a product question, not a technical one.
2. **572 households have no primary-ACR member at all** (25,066 of 25,638 do), so they can get
   no recency by any member path. They will read as "never contacted" regardless.
   `FinServ__PrimaryGroup__c` is also not strictly unique — at least one contact has two
   primary rows to different households — so the rollup must not assume a 1:1 map.

## The AUM gap — needs a product decision

| Source | Households covered |
|---|---|
| `FinServ__TotalInvestments__c > 0` | 6,224 of 25,638 (24%) |
| Has at least one `FinServ__FinancialAccount__c` | 8,108 of 25,638 (32%) |

Supporting volumes: 45,015 financial accounts carry a balance; 74,710
`FinServ__AssetsAndLiabilities__c` rows exist.

The uncovered households are **not dead shells** — 24,993 households have an active owner, and
all were modified within the last year, so `LastModifiedDate` is useless as a liveness signal.
But they are largely dormant: on sampled zero-AUM households, 62% have any activity history and
only **9.5% were contacted in the last 365 days**, against **96.5% / 54.8%** for funded ones.
The genuine gap is the **1,884 zero-AUM households that do own a financial account**.

Options, in order of preference:

1. Scope the AUM KPI to households that have data and label it honestly ("AUM across 8,108
   funded households"), rather than presenting a total that silently omits two thirds.
2. Sum `FinServ__FinancialAccount__c.FinServ__Balance__c` per household — the widest coverage.
3. Drop the AUM KPI from v1 and revisit once coverage is understood.

Worth checking whether the uncovered households are genuinely unfunded shells rather than a
data gap — that changes which option is right.

## Opportunity stages (spec §1 open item 5 — assumption was wrong)

| Stage | Count |
|---|---|
| Closed Lost | 8,553 |
| Closed Won | 7,849 |
| First Meeting/Whiteboard | 1,414 |
| Workshop/Plan Process Initiated | 496 |
| Workshop/Plan Process | 406 |
| Present Proposal | 195 |
| First Meeting Booked | 157 |
| Sent | 83 |
| In Progress | 36 |
| Investment Committee | 15 |

The spec's Discovery / Proposal / Documentation do not exist. Any stage logic — the mandate
column, `Docs_Signed_Count__c` gating, open-NNM KPI — must be rewritten against these.

## Consequences for the plan

- **Every count here was taken as a System Administrator with View All Data.** Fact 8 (OWD
  Private) is read from org setup, not observed — no measurement in this spike shows a narrower
  user seeing fewer rows. Fact 11 (30 tracked fields) is likewise not independently verified.
- **`RelatedHouseholdAccount__c` is a TEXT field, not a lookup.** It holds an Account Id as a
  string, so there is no referential integrity, no `__r` traversal, and no guarantee the value
  points at a live household. Any code using it must validate before casting. This was found
  by a deploy failure, not by the data queries.
- **Restore the spec's household model.** Filter on record type `IndustriesHousehold` and
  traverse members via ACR `FinServ__PrimaryGroup__c`. The plan's claim that households are
  modelled custom was true of the repo and false of the org.
- **Drop `CockpitCurrencyUtil` entirely**, and drop every `CurrencyIsoCode` selection — the org
  is single-currency and those queries would not compile. Format NOK client-side, as the rest
  of the repo does.
- **Keep the `ActivityHistories` design**, chunked at 500 parents. The 50,000-row governor is
  not the binding limit (4,281 used); the relationship query's parent-row ceiling is, and team
  scope was never measured. Accept ~4.1 s on the largest book.
- **Recency must be computed on members and rolled up**, not read off the household.
- **"My team" scope must traverse to members** or use `OwnerId`; household team rows cover 8.7%.
- **The AUM KPI needs a decision** before slice 2.
- **Mandate stage logic must be rewritten** against the real picklist.

## Field history tracking — check capacity before slice 3

**30 Account fields are already tracked.** The standard per-object limit is 20, so this org is
almost certainly on Field Audit Trail / Shield, which raises it to 60. Before slice 3 turns
tracking on for `KYC_Status__c`, `KYC_Risk_Class__c` and `KYC_Next_Review_Date__c`, confirm the
effective cap and the remaining headroom — three more fields is fine at 60, impossible at 20.

## Outstanding

- ~~Which edge is authoritative~~ — **resolved by using both, additively.** The service maps a
  member to *every* household either edge points at, and a household's own activity always
  counts for itself. Collapsing to one edge would strand a household as "never contacted"
  whenever the two disagree. Measured disagreement is rare (0 members map to more than one
  household on the largest book; about 1 in 2,000 ACR rows disagrees org-wide), so this is
  insurance rather than a hot path — but it is silent and wrong when it does happen.
  A product answer on whether a member of two households *should* count for both would let
  this be simplified.
- Whether the 68% of households with no AUM data are genuinely unfunded or a data gap.
- Effective field-history cap on Account (20 vs 60) and remaining headroom.
- The real `Advisor_Cockpit_User` permission set still needs Einstein Generative AI User named
  explicitly when slice 4 lands — the existing `AML_Transcript_Analyzer` set documents that it
  deliberately does not grant it.


---

## Slice 1 — what shipped

| Component | Path |
|---|---|
| `AdvisorCockpitService` + test | `force-app/main/default/classes/` |
| `Account.Next_Portfolio_Review_Date__c` | `force-app/main/default/objects/Account/fields/` |
| `Advisor_Cockpit_User` permission set | `force-app/main/default/permissionsets/` |
| `advisorCockpit360`, `cockpitKpiStrip`, `cockpitWatchlist` | `force-app/main/default/lwc/` |

`getKpis(scope)` and `getWatchlist(scope)` are both `@AuraEnabled(cacheable=true)` on a
`with sharing` class, and every query runs `WITH USER_MODE`.

### The permission set is larger than expected, and that is the point

`WITH USER_MODE` fails closed. The first test run failed 9 of 10 methods because the test
advisor had FLS on none of the fields the service reads. The permission set therefore grants
read on `Account.RelatedHouseholdAccount__c` and `AccountContactRelation.FinServ__PrimaryGroup__c`
as well as the new date field. Because the tests assign the real permission set rather than
running as an admin, they now also prove the permission set is complete — if a future query
adds a field and the set is not updated, the tests fail rather than the advisors.

### Apex tests are written and deployed but cannot be run to completion in this org

`AdvisorCockpitServiceTest` has 10 methods covering the recency helper, the status
thresholds, the KPI counts and both scopes. It deploys cleanly. It cannot be verified here:

| Test method | Result |
|---|---|
| `emptyScopeReturnsEmptyResultsRatherThanFailing` (inserts no Account) | **Passes in ~40 s** |
| Every other method (each inserts at least one Account) | **Never completes** — one was left running 14 minutes for two Accounts and one Task |

The split is exactly on Account DML. `@TestSetup` passes every time, so user creation and the
permission-set assignment are fine; it is the Account inserts that stall. This org has
`AccountTriggerHandler`, `AccountRoleHistoryHandler`, `AccountTeamMemberTrigger` and
`FF_FeatureAssignmentAutomation` on that path.

Tried and ruled out:
- Moving user creation into `@TestSetup` so it runs once rather than per method — no change.
- The org's own `AutomationBypass__c` custom setting — it only skips **validation rules**, not
  triggers, and made no difference. (It also has to be upserted inside `System.runAs`, or the
  following `User` insert fails `MIXED_DML_OPERATION` on the org's User trigger.)
- Synchronous runs — the API returns `ERROR_HTTP_500` every time.

Note that `MethodsCompleted` on `ApexTestRunResult` stays at 0 until the whole run finishes, so
a run in progress looks identical to a wedged one. Stuck queue items have to be cleared by
updating `ApexTestQueueItem.Status` to `Aborted` before another run can be enqueued.

**This is an environment problem, not a problem with the tests**, and it will affect any new
Apex test in this org that touches Account. Two ways forward, for whoever picks this up:
1. Run the Apex tests in a scratch org, where the Account automation is absent.
2. Get a real trigger bypass (not just the validation-rule one) added to the org's handlers,
   which is the usual pattern and would make Apex testing viable here generally.

Until one of those happens, treat the Apex suite as **unverified**. The service's behaviour on
real data was instead checked by replicating its query logic in anonymous Apex — see the cost
table above and the archive proof.

---

## Slice 2 — board, search and view-as

### Components

| Component | Role |
|---|---|
| `advisorCockpit360` | Container. The only one exposed in App Builder. |
| `cockpitKpiStrip` | Six KPI cards; overdue and never-contacted double as filters |
| `cockpitControlBar` | Search, view-as picker, scope and layout toggles, quick filters |
| `cockpitBoard` | Three columns: prospects, households, mandates |
| `cockpitWatchlist` | The ten longest-waiting households |

### "View as another advisor" is a filter, not impersonation

`advisorId` re-points the **ownership filter**. Every query still runs as the caller,
`with sharing` and in `USER_MODE`, so the result is "that advisor's book, as much of it as
I am allowed to see". A viewer can never reach a record this way that they could not
already open directly — which is the opposite of Salesforce Login As, and the reason this
is safe to hand to team leads.

Gated on the **`Advisor_Cockpit_View_Any_Advisor`** custom permission, granted by the
**`Advisor_Cockpit_Manager`** permission set. The gate is enforced in Apex, not only in the
UI: without the permission `effectiveOwnerId()` silently returns the caller, so a crafted
request cannot bypass it. A remembered advisor in `sessionStorage` is also dropped if the
permission is later removed. Verified both ways in the org — the same call returned
`canViewAny=false` and the caller's own book before the permission set was assigned, and
`ownBook=false` with the target's book after.

### Mandates roll up through the member map

Opportunities sit on **person accounts** (2,463 of 2,802 open), not households — only 8 are
on a household directly. So mandate counts and value per household reuse the same two-edge
member map as recency, rather than reading `Opportunity.AccountId` against the household.

### A money KPI that is honest

The strip shows **open pipeline** (sum of `Opportunity.Amount`, populated on 2,330 of 2,802
open opportunities) rather than AUM. `FinServ__TotalInvestments__c` is non-zero on only 24%
of households, so a "Total book AUM" card would understate the book by two thirds without
saying so. The AUM question above is still open; pipeline is not a substitute for it, just a
figure that can be shown without a caveat.

### Measured on a real book

Jonas Abraham (`jonas.abraham@formue.se.fulltest`) — the best test advisor, with all three
record types:

| Measure | Value |
|---|---|
| Households | 242 (200 loaded per column, "Showing 200 of 242") |
| Prospects | 26 |
| Open mandates | 65 |
| Open pipeline | ~482 M NOK |
| Overdue contacts | 241 of 242 |
| KPI call / board call | 3.4 s / 2.5 s, 5,643 rows, 22 SOQL |

### Read this before demoing: almost everything will look overdue

241 of 242 households overdue is **not** a bug and **not** thin linkage — 224 of the 242 do
resolve a contact date. It is the sandbox: the org holds **355 Tasks and 27 Events with an
ActivityDate in the last 60 days**, against 24,385 Tasks in the last year. Activity data
here effectively stops about a year ago, so every advisor will read as ~100% overdue.

Expect it, say it out loud in the room, and judge the feature on the *ordering* of the
watchlist rather than on the overdue count. The 18 never-contacted are a separate and more
meaningful signal.

Search and the quick filters run client-side over loaded rows, so typing costs no round
trip; the trade-off is that they only see the first 200 rows per column.

### Known limitations, all deliberate rather than overlooked

- **Team scope only widens households.** `getKpis`, the prospect column, the mandate column
  and the pipeline figure stay filtered to the selected advisor's own records, so switching
  to "My team" changes the household count (2.6x for the widest team book measured) and
  leaves Prospects, Open mandates and Open pipeline untouched. The household *mandate chip*
  is the exception: it counts open mandates on the household regardless of owner, because
  "does this household have mandates" is true or false independent of who owns them.
  Whether team scope should also widen prospects and pipeline is a product question.
- **The recency rollup runs three times per load.** `getKpis`, `getWatchlist` and `getBoard`
  are all wired unconditionally and each computes it independently (~2.3-2.6s each on a
  242-household book). Governors are nowhere near — 5,646 of 50,000 rows, 22 of 100 SOQL —
  so this is latency only. Collapsing them into one call is the obvious next optimisation.
- **Search covers loaded rows only.** Columns load 200 rows; search and the quick filters
  run client-side over those. When a column is capped, the no-match message says so
  explicitly ("No match in the 200 loaded") rather than denying the record exists.
- **Most of the Apex suite still cannot be run to completion in this org** — see the slice 1
  section; every method that inserts an Account stalls. Slice 2 adds five tests: the view-as
  gate in both directions, a malformed `advisorId`, and `getBoard` under an advisor holding
  only `Advisor_Cockpit_User` (which is what would expose a missing Lead/Opportunity FLS
  grant). **`withoutThePermissionTheAdvisorListIsEmpty` passes** — it inserts no Account, so
  it runs, and it is the one that proves the advisor roster is not handed to someone who
  cannot use it. The other four share the Account-DML blocker and remain unverified.

### Org setup for slice 2

1. `sf org assign permset -o vscodeOrg -n Advisor_Cockpit_User -b <advisor>` — required for
   everyone; without it the USER_MODE queries fail closed and the page reads zeros.
2. `sf org assign permset -o vscodeOrg -n Advisor_Cockpit_Manager -b <team lead>` — only for
   people who should see the advisor picker. Grants the
   `Advisor_Cockpit_View_Any_Advisor` custom permission and no record access whatsoever.
3. Drop **Advisor 360 Cockpit** on a Home or App page in Lightning App Builder and activate.

Best test advisor: `jonas.abraham@formue.se.fulltest` — 242 households, 26 prospects,
65 open mandates. `nina.wiik@formue.no.fulltest` has the largest household book (657) but no
leads or opportunities, so the board looks half-empty for her.

---

## Slice 3 — focus view, record detail, watchlist upgrades

### Components

| Component | Role |
|---|---|
| `advisorCockpit360` | Container. Still the only bundle exposed in App Builder. |
| `cockpitFocus` | The 1/3 split: type switcher, back, left record list, detail slot |
| `cockpitRecordDetail` | Right-hand panel for all three record types |
| `cockpitFormat` | Shared money/date/number formatting and the modified-click test |
| `cockpitKpiStrip`, `cockpitControlBar`, `cockpitBoard`, `cockpitWatchlist` | As before, plus selection |

Clicking any board card or the watchlist **Open** button opens that record in the focus
panel. The view toggle is now **Board · Focus · Watchlist**.

### The field work behind the detail panels

Everything on a panel was checked for fill rate before it was built. What is shown:

- **Household** — `Name`, `Type`, `Location__c`, owner; stats from `FF_AllAssetsTotalHH__c`,
  the mandate rollup, computed recency and `FinServ__NextInteraction__c`; sections for
  members (ACR primary group, 100% coverage, with `Roles`), assets and liabilities
  (`FinServ__AssetsAndLiabilities__c`, 50% of households, `FinServ__Amount__c` 100%),
  mandates (via the direct `FinServ__Household__c` link) and a recent-activity timeline.
- **Prospect** — `Status` / `SubLeadStatus__c` / `LeadSource`; `LeadScore__c` (99%),
  days old, days since activity, `FF_ConversionPoint__c`; contact details; timeline. The
  AI nudge (`AI_Lead_Rating__c` + `AI_Score_Summary__c`) renders **only when present** —
  about a quarter of leads.
- **Mandate** — amount, probability, close date, days to close; an eight-step stage funnel;
  client and household links; contacts via `OpportunityContactRole`; timeline.

**Deliberately absent, because the fields are empty in this org:** goal progress (target
and actual values are 0%), products (`OpportunityLineItem` has 0 rows org-wide), mandate
next step and description (0%), lead firmographics (`Rating`, `Industry`, `Company` ~0%),
household phone/address/industry (0% — that data lives on the member person accounts), and
every household review-cadence and risk field (0%).

### Corrections found in review and fixed before shipping

Five things were wrong in the first cut of this slice and are worth recording, because
each would have been visible to an advisor:

1. **The assets breakdown was cut at 25 rows sorted by amount descending**, which drops
   liabilities first. One household showed 25 of 37 rows summing to 480M against a
   headline of 367M — a 114M contradiction caused by a hidden -110M mortgage. The section
   now takes its count and net from an aggregate over *every* row and states both.
2. **The permission set granted 3 fields while the new queries read 19.** Under
   `USER_MODE` a missing field read throws, so a real advisor would have seen the panel
   fail. Every field is now granted, and a static cross-check of the class against the
   permission set reports no gaps and no unused grants.
3. **A broad `QueryException` catch** wrapped the whole detail build, so any FLS or
   permission failure anywhere in ~13 queries returned "That record is no longer
   available" — telling someone a live client was deleted. The catch is now a dedicated
   exception raised only by the top-level by-Id lookup.
4. **The focus list reported its page size as the total.** Two users here own over 3,000
   open leads; they would have seen "500 records" and been unable to reach the rest. It
   now returns a real `total` alongside `shown`, and the UI says "Showing 500 of 3,658".
5. **The status chip printed the raw style token** — advisors would have read a chip
   saying `ok` or `never`. It is mapped to a label.

Also fixed: the search now debounces at 300ms (it was a server round trip per keystroke),
and the "activity created" refresh was removed because it fired on navigation, before the
user had created anything.

### Wealth figure: headline, not fallback

`FF_AllAssetsTotalHH__c` is the headline stat and the assets/liabilities breakdown is its
own section. An "FF rollup else computed sum" fallback was designed and then dropped: of
2,000 households holding A&L rows, **1,993 already have the FF rollup**, so the fallback
would never have fired and would have cost an extra aggregate. Where both exist they
disagree materially (37.6M vs 35.7M), so the stat is labelled with which field it is.

### The mandate rollup is two legs, not one

`Opportunity.FinServ__Household__c` covers 2,773 of 2,802 open opportunities and is the
cheap path, but **8 open opportunities sit directly on a household account with that field
null**. A straight swap for the old member-map fan-out would have silently dropped them, so
the rollup runs both legs and de-duplicates by opportunity Id. Verified in the org: three
household-direct cases all report the correct count.

This was a performance change, not a correctness fix — the claimed benefit (mandates whose
person account missed the member map) measured **zero**. It touches only the board's mandate
chip; no KPI number moves.

### Activity timeline

Uses the `ActivityHistories` subquery, like the recency calculation, so it reaches the
archived rows that are 44% of this org's Tasks. An earlier design queried Task and Event
directly on the mistaken belief that `ActivityHistories` needs a single-parent query — the
recency code already runs it over 500 parents, so that was wrong.

One real bug found in the org and fixed: a meeting attached to several members of the same
household (both spouses on an annual review) came back once per parent, so the timeline
showed it twice. Rows are de-duplicated by activity Id.

The timeline shows **past and closed activity only** — `ActivityHistories` excludes open and
future items. Each section says so in its footnote.

### Cost

`getRecordDetail` is roughly 13 SOQL and ~2.3s for a household with members and assets.
Each LWC call is its own transaction, so the 100-statement limit is not at risk, but it is
heavier than the list calls. `getFocusList` for 242 households is ~2.7s.

### Known limitations

- **The focus list is its own server call, not the board's rows.** The board caps columns at
  200; as the primary way into a record that would have left 42 of Jonas's households
  unreachable and made search answer "no match" for a client that exists. Focus search runs
  server-side on `Name` (and `Account.Name` for mandates).
- **Team scope still only widens households** — prospects, mandates and pipeline remain
  filtered to the selected advisor.
- **The Apex suite still cannot run to completion in this org.** Slice 3 adds nine tests
  for `getFocusList` and `getRecordDetail` — the real total vs page size, search, a
  household with everything linked and one with nothing, the eight-step funnel, an
  unrecognised stage, the nudge only when present, a deleted record returning the "gone"
  state, and a blank id. Most insert an Account and therefore stall exactly as in slice 1.
  They are written and deployed so they run the moment the org problem is fixed; until
  then the new Apex is verified by anonymous Apex against real records.
- **Jest: 301 tests pass across 10 suites.** One unrelated suite,
  `strategyAllocationHub/__tests__/stagePipeline.test.js`, still fails to load because its
  component is not in this branch — pre-existing and untouched by this slice, but it does
  mean `npx jest` is not a green run.
- **Verified by anonymous Apex as an administrator.** That cannot catch an FLS gap, which
  is why the permission set is now cross-checked against the class statically. Opening a
  panel as a real advisor holding only `Advisor_Cockpit_User` is still the test that would
  prove it end to end.

---

## Slice 4 — unified workspace, navigation guard

Built from a supplied mockup. The focus view is replaced by a single workspace, now the
**default view**; Board and Watchlist remain.

### One ranked list across all three types

`getUnifiedList` returns households, leads and opportunities in one list, ordered
"needs attention first". That ordering only means something if the three types share a
scale, so each row is reduced to a single `attentionDays` — days since contact for a
household, days since activity for a lead, days past close for a mandate — with null
meaning nothing was ever recorded, which ranks worst. Type chips filter the list but
always show every type's count, so an advisor can see what switching would reveal.

**The ordering rule, stated rather than emergent.** Days are not comparable across the
three objects, so an urgency *band* decides first and days only order within it:

| Band | Meaning |
|---|---|
| 0 | A deadline has passed — an open mandate past its close date |
| 1 | Nothing ever recorded — no contact, no activity, no close date |
| 2 | Overdue — past the 60-day contact threshold |
| 3 | Healthy |

Band 0 sits above band 1 deliberately. In this org 96% of households read as never
contacted (382 activities org-wide in 60 days), so that band is largely a data artefact,
while a mandate past its close date is a real commitment. Without bands, every overdue
mandate sank below every stale household and lead — on one book the first mandate
appeared at position 381 of 450 even though 30 were overdue. It now leads the list,
ordered by days past close.

Measured: Jonas Abraham's book (333 records) in ~1.3s / 23 SOQL. The largest book (657
households) takes ~5.4s and caps at 500 per type — the household query is ordered by name
so the cap is deterministic rather than dropping arbitrary Ids, and the list states
"Showing 500 of N" including while filtered or searching. Search is debounced at 350ms in
the control bar, because it now reaches the server: unthrottled, typing "anders" cost
about six seconds of Apex.

### Navigation is guarded, in one place

Nothing in the cockpit navigates directly. Children raise a `navrequest`; the container
holds it and shows `cockpitNavConfirm`, which offers **Open in new tab · Open here ·
Cancel**. It always asks, as decided — opening in a new tab means the cockpit is never
actually lost. The dialog takes focus on open, is labelled for screen readers, and
cancels on Escape.

The one path that does not prompt is a ctrl/cmd/shift/middle-click on a row: the advisor
has explicitly asked for a new tab and never leaves the view. That is deliberate, and it
now holds for the watchlist name too, which was a bare anchor that walked the advisor out
with no prompt at all.

"Open in new tab" resolves the URL while the modal is open, so `window.open` runs inside
the click. Generating it afterwards loses the user-gesture token and the browser blocks
the popup — which would have closed the modal and done nothing. If the popup is blocked
anyway, it falls back to same-tab navigation and says so.

### Panels

The detail panel is now a responsive grid. Each panel shows four rows and expands in
place with a "Show N more" control. Where a panel is capped server-side — open tasks at
10, activity at 10, assets at 40 — the header count is the **true** total and a footnote
says how many are shown. Expansion state is keyed per record, so expanding a panel on one
household no longer leaves it expanded on the next.

| Panel | Source |
|---|---|
| Members and accounts | ACR primary group **and** `RelatedHouseholdAccount__c` members, with their `FinServ__FinancialAccount__c` and `FinServ__Status__c` |
| Assets and liabilities | `FinServ__AssetsAndLiabilities__c`, with the true count and net |
| Open mandates | `Opportunity.FinServ__Household__c` |
| Open tasks | Open `Task` on the household or its members |
| Recent activity | `ActivityHistories`, archived rows included |

### Where the mockup and the org disagree

Three things in the mockup cannot be built honestly here, and were substituted rather
than faked:

- **"KYC due" on a member row.** Every KYC field on Account is 0% populated. The status
  shown is the financial account's own `FinServ__Status__c` (Open / Approved / Closed),
  which is real on 49,736 records.
- **"Tasks & compliance".** There is no compliance data to put in such a panel, so it is
  called **Open tasks** — 422 open tasks for Jonas, 114 with due dates, with overdue and
  due-in chips computed from the due date.
- **"Next meeting".** Kept, and it will read "None booked" for almost everyone: the org
  holds 16 future Events in total. The mockup showed exactly that, so it is honest — but
  do not expect it ever to populate from this data set.

`Log call` and `Book meeting` are not separate flows; the header offers **New task** and
**New event**, which prefill against the record and go through the navigation guard.
`Move stage` and `Update close date` are not built — they are writes, and the decision
was that every action navigates out through the guard rather than shipping stubs.

### Corrections found in review

Bucketing financial accounts by ACR person accounts alone meant **14 of 25 sampled
households showed none at all** and printed "No financial accounts linked" — their
accounts hang off companies linked by `RelatedHouseholdAccount__c`, the second member
edge this service already documents as necessary. Fixed to walk both edges and to render
any owner it fetched rather than discarding it. Also fixed: member rows carried a Contact
Id with a person-account URL, so every "open member" click landed on a page that cannot
be viewed; closed financial accounts are now filtered out; and the open-tasks panel
reported its page size as the total.

### Removed

`getFocusList`, its `FocusList` DTO and the `cockpitFocus` bundle are deleted from the
repo and the org. The unified list supersedes them, and leaving an uncalled
`@AuraEnabled` method or an orphan bundle behind is how `strategyAllocationHub` ended up
permanently red in the Jest run.

### Status

304 Jest tests pass across 11 suites; lint and prettier clean. The same single unrelated
suite (`strategyAllocationHub`) still fails to load. Apex: nine slice-3 tests plus the
retargeted unified-list tests are written and deployed but still cannot run here, for the
Account-DML reason in the slice 1 section.

---

## Slice 5 — the design rethink

Everything up to slice 4 implemented the supplied mockups and fixed what reviewers found.
This slice asked a different question: is the thing usable? Measured against real books,
it was not, and the reason was structural rather than cosmetic.

### The ranking did not discriminate

| Advisor | Rows | Deadline passed | Never | Overdue | Healthy |
|---|---|---|---|---|---|
| Jonas Abraham | 333 | 65 | 18 | 249 | **1** |
| Second advisor | 450 | 30 | 74 | 333 | 13 |
| Nina Wiik | 500 | 0 | 160 | 340 | **0** |

A "needs attention first" queue is useless when 100% needs attention. Worse, the contact
gap across Jonas's 242 households is: **over 2 years 39 · 1–2 years 124 · 6–12 months 60
· never 18 · 3–6 months 0 · under 3 months 1**. And there is no forward-looking work at
all — **0 tasks due in the next 14 days, 0 mandates closing in 30** — against 114 tasks
already overdue and 65 mandates past close.

So the signal the whole view was sorted on is constant, and the useful information is in
what varies: money, recency at the year scale, and dated commitments.

### What changed

**Recency cohorts replace the overdue flag.** Never · Over 2y · 1–2y · 6–12m · Recent,
shown as a clickable distribution bar that is both the summary and the filter. Within a
cohort rows order by **value**, because when every gap is 400-plus days, 410 against 405
is noise but 50M against 500k is not. For a mandate, staleness is time past its close
date, so it lands on the same scale.

The effect is the point. The list used to open on *"Alexander Borodin Household · Never
contacted"* — alphabetical, inside a wall of red. It now opens on:

> **Never contacted · Fredrik & Helena Sölve Household · NOK 102,016,000**

**One filter surface.** There were three overlapping ones — KPI cards, control-bar pills,
and the list's type chips — plus scope, view-as and search. The KPI strip is now
read-only, the pills are gone, and the list's own bar carries both type and cohort.

**Two views, not three.** The Watchlist is retired: "longest without contact" is the
Over-2y cohort, one click away. `cockpitWatchlist` is deleted from repo and org.

**KPIs that move.** Book value (NOK 6.6bn), open pipeline (482M), tasks overdue (114),
mandates past close (65), and contacted this quarter — shown as **1 / 242**, deliberately
a fraction, because "1" alone reads like an achievement. The old strip led with "Overdue
contacts 241", a number that never moves.

### Status

289 Jest tests across 10 suites; lint and prettier clean. The one unrelated failing suite
(`strategyAllocationHub`) is unchanged. Apex still cannot be tested in this org.

### Honest caveat

This redesign makes a neglected book *legible*; it does not make it less neglected. Most
of what it surfaces is real: 18 households never contacted, one of them worth 102M.
Whether that reflects the business or the sandbox's thin activity data is a question for
whoever owns the data, not something the cockpit can answer.

---

## Slice 6 — the week's work, and the cockpit's first write

Two findings drove this slice, both measured:

1. **`LastStageChangeInDays` and `DaysInStage_*` are populated on ~98% of open
   opportunities** and had never been used. "Stuck in First Meeting/Whiteboard for 368
   days" is a sharper statement than "368 days overdue", and it was sitting there.
2. **Almost nothing is being logged: 2 Tasks created org-wide in the last 7 days**, 333
   in 30. So the wall of red is not only a display problem — the book *looks* neglected
   partly because contact is not being recorded. A read-only cockpit can rank that
   forever without reducing it.

### Four views, each answering a different question

| View | Question | Shape |
|---|---|---|
| **This week** (default) | What do I do now? | Finite queue, grouped by reason |
| **Ranked** | Who has waited longest? | Dense table with rank, value, last activity |
| **Browse** | Find me a record | Cohort-filtered list + detail |
| **Board** | How is the pipeline shaped? | Three columns |

### The queue

`getWorkQueue` returns a capped, grouped set — Biggest money at risk · Clients you have
never spoken to · Leads going cold · Tasks you owe — ordered **by money at risk** inside
each group. An empty group is omitted rather than rendered empty, and an empty queue says
so rather than showing a blank panel. Measured on Jonas Abraham's book: 22 items, 3
groups, ~3.2s, 10 SOQL. It reads:

> **Peter Eric Benson** · Stuck in First Meeting/Whiteboard for 368 days · 234 d past close · 100 M
> **Fredrik & Helena Sölve Household** · Never contacted · 102 M

### The write-back

`logTouchpoint` creates a completed Task against the selected record — `WhoId` for a lead,
because a Lead cannot be a `WhatId`. It is the only non-cacheable method, runs
`AccessLevel.USER_MODE` with an explicit `isCreateable` check, and on success the queue,
the KPIs and the panel all refresh.

Verified end to end in the org against the 102M household: contact status went from
`never` to `ok`, and the test Task was deleted afterwards (this is a live org, not a
scratch one).

That loop is the point. Every other slice made the neglect easier to see; this one is the
first that can reduce it.

### The ranked table is back

It was deleted in slice 5 as redundant. That was wrong — it is the densest scan of the
book, and it returns improved: rank, value, days-since as a coloured pill, and the **name**
of the last logged activity rather than just how long ago.

### Status

319 Jest tests across 13 suites; lint and prettier clean. One unrelated suite
(`strategyAllocationHub`) still fails to load. Apex gains tests for the queue grouping,
money-at-risk ordering, the lead `WhoId` path and the contact-clock reset — deployed, and
still unrunnable in this org for the Account-DML reason in slice 1.

### What I would challenge next

The detail panel is still five stacked panels inherited from the first mockup. Nobody has
asked whether those are the five things an advisor needs when they land on a household,
and I have not measured which ones get used.

---

## Slice 7 — reviewing the detail panel

The panel had never been questioned: five sections inherited from the first mockup,
rendered at equal weight. Measured across all 242 of Jonas Abraham's households:

| Section | Has content |
|---|---|
| Members and accounts | **242 (100%)** |
| Assets and liabilities | 120 (49%) |
| Open mandates | 49 (20%) |
| Financial accounts | 45 (18%) |
| Open tasks *on the household itself* | **0 (0%)** |

So three of five sections are empty for a typical household, taking the same space and
weight as the two that are not. Most of the panel was absence.

### What changed

**Sections with content lead; the empty ones collapse to a line.** A typical household
now renders 3 panels and a single muted "Nothing recorded: open mandates · recent
activity". The advisor still knows those were checked — which matters when spotting gaps
is the job — without three dead panels competing for attention.

**The reason you clicked travels with you.** Selecting *"Stuck in First Meeting for 368
days"* in the queue used to land on a panel that never mentioned it. The reason now rides
along as a badge, so the context survives the click.

**A one-line summary above the numbers**, composed client-side so money and dates keep
their formatting: *"Last contact 342 days ago (Email: Inbetalningsuppgifter) · 2 member
rows · kr 102,0 mill. · no open mandates · 6 open tasks"*.

**"Next meeting" is gone**, replaced by open account count. Sixteen future Events exist
org-wide, so that stat read empty forever — the same mistake the KPI strip used to make.

### A real deep dive, with one deliberate exception

`getSectionRows` returns a section's **full, paged** set rather than whatever the summary
happened to include. "Show all 37" appears only when the server genuinely holds more than
is on screen, so it can never fetch a smaller set than is already shown.

**Activity is deliberately excluded from the deep dive.** The summary timeline reads
`ActivityHistories`, which reaches rows archived after 365 days — 44% of this org's Tasks
— but cannot be paged. Paging Task and Event directly would mean "Show all" returning
*fewer* rows than the ten already visible for any household whose history is old. An
expansion that loses rows is worse than no expansion, so the timeline keeps its ten and
states what it excludes.

### Status

322 Jest tests across 13 suites; lint and prettier clean. One unrelated suite
(`strategyAllocationHub`) still fails to load. Verified in the org: the richest household
renders 3 panels with content and 2 collapsed, and the assets deep dive returns its full
set while activity correctly declines.

---

## Slice 8 — the screen was too busy

The queue view rendered roughly **fourteen bordered boxes, three levels deep**: five KPI
cards, a control bar, the queue card, a permanent log panel, the detail card, and panel
cards nested inside that. Two headings competed at the top. And the most prominent
control on the page did nothing.

### The search box was broken, not just misplaced

`getWorkQueue` takes no search term, so typing in the search box while the queue was
showing — the default view — had no visible effect at all. Rather than hide the control
or wire a second search, **typing now takes you to Browse**, the view where searching the
whole book is what search means. The box stays put and always does the same thing.

### What else changed

- **Logging is a dialog, not furniture.** It was a permanent panel in the right-hand
  column that mostly read "pick something from the queue". It is now a **Log touchpoint**
  button in the detail header, opening a focused modal that takes focus, validates, and
  closes on Escape. Logging is an action; it should not occupy a column.
- **The queue runs full width until you select something.** No empty panel sitting beside
  it waiting to be filled.
- **Panels became sections.** Detail panels lost their own borders and are separated by
  rules inside the one card. That alone removes five nested rectangles.
- **One heading.** "Advisor 360 Cockpit" is hidden in the queue view, which states its own
  headline — two stacked titles is noise.
- **The KPI strip goes compact in the queue view** — book value, pipeline and overdue
  tasks on one quiet line — and keeps its five cards on Ranked, Browse and Board, where
  no headline is doing that job.

### Status

326 Jest tests across 13 suites; lint and prettier clean. The one unrelated suite
(`strategyAllocationHub`) still fails to load.

### Still open

- **Keyboard navigation** was offered and not taken. Triage of 25 items still needs the
  mouse for every item.
- **Apex remains untested in this org** — the Account-DML stall from slice 1 is unchanged,
  and it now covers a write path (`logTouchpoint`) as well as the reads.

---

## Slice 9 — the account model was wrong, and tasks were dead ends

Two changes, one of them structural.

### Tasks open in the panel, and can be dealt with there

A task in the queue could not be selected — `canPeek` excluded it, and `getRecordDetail`
had no task branch. So the one group in the queue that is pure, finished-or-not work was
the one you could do nothing with.

A task now opens in the panel like anything else — due date, overdue-by, status, owner,
notes and the record it hangs off — with **Update task** opening a dialog that does the
four things an advisor actually does to an overdue task: reschedule, re-word, reassign,
or mark complete. Status values come from the org's own picklist rather than a hard-coded
list. `updateTask` sends only what changed.

Verified in the org: a task due 2023-04-19 was renamed, pushed to 2026-11-25 and
annotated, then restored.

### Households are context, not a follow-up target

The cockpit had been built around households throughout. That was wrong, and the data
says so plainly:

| | Households | Person accounts |
|---|---|---|
| Owned by Jonas Abraham | 242 | **614** |
| With `LastActivityDate` set | **2** | **369** |
| `FF_AllAssetsTotalHH__c` populated | yes | **never** |

You follow up a person or a company. The household is where the money and the
relationships live. So:

- **The follow-up list is now people, businesses, leads and mandates** — 981 records for
  Jonas against the 333 it showed before. Recency comes straight off the account's own
  `LastActivityDate`, with no roll-up at all.
- **People and businesses inherit their household's AUM for ranking**, because that is
  the one money figure populated in this org — `FinServ__AUM__c` is set on 25 of 614
  person accounts. A member of a 102M household outranks a member of a 2M one.
- **Households got their own view**, showing AUM, member count, recency and the last
  logged activity.

The ranking lands where it should. The follow-up list now opens on the Eskilsson family —
five people and companies inside a **655M** household, none ever contacted, consecutive at
the top. Previously that household appeared as one row among 333.

### Views

**This week · Follow up · Households · Board.** "Ranked" became "Households" and now has a
job that is actually distinct from the follow-up list, rather than being a second view of
the same records.

### Status

336 Jest tests across 14 suites; lint and prettier clean. One unrelated suite
(`strategyAllocationHub`) still fails to load.

### Known

- The follow-up list caps at 500 accounts of 890; the cap is stated in the UI, and the
  ordering is by `LastActivityDate` ascending so the stalest are never the ones dropped.
- Apex is still untested in this org, and now covers two write paths. Both were verified
  by hand against live records and restored afterwards, which is weaker than a test suite.

---

## Slice 10 — key data on person and business accounts

The account panel showed almost nothing about the account itself: a type chip, the
household name, and four figures. No address, no phone, no agreement status.

### Built from measured fill rates, not a wish list

On Jonas Abraham's accounts:

| Field | Person (614) | Business (276) |
|---|---|---|
| `Type` | **100%** | **100%** |
| `Location__c` (responsible department) | **100%** | **100%** |
| `clientContractStatus__c` | 94% | 92% |
| `PersonBirthdate` / age | 69% | — |
| Mobile / email / phone | 63 / 61 / 60% | phone **7%** |
| `AccountSource` | 34% | — |
| City (billing, shipping or mailing) | 19–26% | ~1–8% |
| `BillingStreet` | 9% | 1% |
| `Website` | — | 2% |
| `Industry` | — | 8% |

So the panel now carries a **Contact** section (mobile, email, phone, address) and an
**Account details** section (client type, agreement, responsible department, segment,
source, occupation, born / industry, owner, client since). Both collapse when empty,
which for a business account's contact details is the normal case rather than a failure.

Street addresses are 9% populated, so the address falls back through billing city,
shipping city and mailing city rather than showing nothing when a street is missing.

### Two traps avoided

- **`FinServ__AUM__c` is non-null on every account but greater than zero on 25 of 614
  people and 7 of 276 businesses.** Showing it raw would print a confident "kr 0" on
  almost every panel. The stat uses the account's own figure only when it is above zero,
  and otherwise shows the household's, labelled as such.
- **`Segment__c` is "Core" on 607 of 614 person accounts.** It earns a chip only when it
  is something else; otherwise it sits in the details list where a constant is harmless.

`Type` is the opposite case and earns its place: Primary Prospect 500 · Related Prospect
60 · Customer 25 · Other 19 — a real distribution that answers "is this a client or a
prospect" at a glance.

### Status

336 Jest tests across 14 suites; lint and prettier clean. Apex gains three tests for the
account panels. Verified in the org on a real person (mobile, email, phone, Stockholm,
LinkedIn Lead Gen source) and a real business (industry, 655M household, contact section
correctly collapsed).

---

## Slice 11 — what one page load actually costs

### Every load fetched all four views

Measured on the largest book (Nina Wiik, 657 households):

| Call | Time |
|---|---|
| `getKpis` | 3,140 ms |
| `getWorkQueue` | 2,919 ms |
| `getUnifiedList` (follow-up) | 255 ms |
| `getUnifiedList` (households) | 3,084 ms |
| `getBoard` | 3,052 ms |
| **Total** | **12.4 s · 66 SOQL · 20,302 rows** |

They run in parallel, so wall clock was about three seconds rather than twelve — but five
concurrent Apex requests and 20,000 rows were being spent on a screen showing one view.

Each list now takes its scope through a gate. An LWC wire does not fire while a parameter
is undefined, so the view in front of the advisor loads immediately and the others warm
quietly 1.2 seconds later. The queue view's first paint costs two calls instead of five;
switching is still instant because the rest have arrived by then.

### A real bug: the selection outlived its view

Selecting a task in the queue and switching to Households left the **task panel** sitting
beside the households table — the detail wire is keyed on the record, and nothing cleared
it. Changing view now drops the selection.

### Dates read like dates

"Almost 2 years ago" rather than "686 d since contact", with the exact figure in the
tooltip. At gaps of 400-plus days the precise day count was noise, and every list carried
it. Tasks read "due in 3 days" or "4 months ago — overdue".

### The queue greets a person

"Good evening, Rina: 22 things need you this week", with a progress bar showing what has
been logged against what the queue asked for. Capping the queue is what makes it
finishable; showing progress is what makes that visible. When viewing another advisor's
book it greets them, not you.

### Status

340 Jest tests across 14 suites; lint and prettier clean. One unrelated suite
(`strategyAllocationHub`) still fails to load.

### Still open

- **Keyboard navigation** — offered twice, declined twice. Triage is mouse-driven.
- **Apex untested in this org.** Unchanged since slice 1, and now covering two write
  paths. This is the one gap I would close before other advisors see it.
- **Account data quality** — 9% of person accounts have a street address, 7% of business
  accounts a phone number. Not something the cockpit can fix.

---

## Slice 12 — Household 360

A fifth view, built from a supplied mockup: **pick a household on the left, see all of it
on the right.** The Households table stays; this is the workspace for one family, not a
scan of the book.

### Components

| Bundle | Role |
|---|---|
| `cockpitHouseholdList` | Left list. Instant client-side name filter and recency-cohort chips, one `<button>` per row, `aria-current` on the selected one, stencils on first load. |
| `cockpitHousehold360` | Right panel. Owns `getHouseholdOverview`, the header, four figures and four cards, and the task-completion write. Public `refresh()`. |
| `cockpitOppCard` | One open opportunity: stage progress, path ahead, inline **Move stage** and **Update close date**. |

The container gains a separate `householdId` (persisted) rather than reusing
`focusRecordId`, so this view never fires the heavier generic detail read. It opens on the
first household in the list. The list has its own `getUnifiedList` wire without the shared
search and cohort filter, gated on its own flag so other views opening do not re-run it.

### One read, typed per card

`getHouseholdOverview` returns members and financial accounts (the same builder as the
detail panel, both member edges), open opportunities, open tasks, upcoming meetings and a
merged timeline — about 18 SOQL. **"Linked to the household" means the household and every
member**: activity lives on members, and an opportunity on a member without
`FinServ__Household__c` would otherwise vanish. Tasks and events match on `AccountId` as
well as `WhatId`, so a task logged against a member's opportunity still lands on the
family. The header's last contact is read off the timeline's own rows, so the two cannot
disagree. Pipeline and counts come from aggregates, so the 25-row caps never shrink the
headline. The household list badge still counts opportunities via `mandatesByHousehold`
(household link and household-owned), so on a family with member-only opportunities the
panel can show more than the badge.

### Writes go through LDS, not new Apex

- **Stages come from the org per record type** (`getPicklistValues`). This org runs three
  opportunity record types on different sales processes — a hard-coded funnel would offer
  stages a deal cannot take. Closed stages are destinations in the picker, not steps in
  the bar.
- **Stage, close date and task completion use `updateRecord`**, so FLS and validation
  rules apply exactly as on the record page. A validation message shows inline in the card;
  ticking a task uses the org's first closed `TaskStatus`.
- After any write the panel re-reads itself and raises `datachange`; the container
  refreshes lists and KPIs. Log call writes against the household via the existing dialog.

### Where the mockup and the org disagree

- **"KYC due"** — still no KYC data; the chip is the financial account's own status.
- **"Tasks & compliance"** is **Tasks & meetings**: open tasks plus booked Events. The org
  holds 16 future Events, so "None booked" is the normal answer.
- **Lead and Opp filters on the left** are not built: the list is households only, as asked.

### Status

173 Jest tests across 14 cockpit suites; lint and prettier clean. Four Apex tests added
(overview, null id, timeline ordering, activity kinds) — deployed-only, unrunnable here for
the slice 1 reason. The new queries were exercised read-only by anonymous Apex against a
real household (5 open opportunities) under `WITH USER_MODE`.

---

## Slice 13 — one home for households

### The Households table is retired

Household 360 replaces it. Two views listing the same households, one as a table and one
as a workspace, was one too many. The view option, its wire and the `cockpitRankedTable`
bundle are gone from the repo. **The bundle is still in fulltest** until a destructive
deploy removes it; nothing references it, so it is inert there.

A session that remembered the table opens on Household 360 rather than falling back to
the queue. The views are now **This week · Follow up · Household 360 · Board**.

### Every household route leads to Household 360

- A household card on the **Board** opens Household 360 directly, rather than Follow up,
  which does not list households at all.
- A household opened in the **queue's** detail panel offers **Open in Household 360**.
- The search placeholder no longer promises households: search lands on Follow up, which
  lists people, companies, leads and opportunities. Households filter inside their view.
- The book-wide KPI strip is one quiet line in Household 360, as in the queue — five
  book-level cards would compete with the household's own four.

### Where the wow factor earns its place

- **What to do next.** One suggestion per household, in a fixed order of severity —
  never contacted → a deal past its close date → overdue tasks → stale contact with
  nothing booked → *all caught up* — and a button that does it: Log call, open that
  deal's close-date editor (scrolled to, expanded if hidden), focus the oldest overdue
  task, or Book meeting. One suggestion, not a list: a list would be a second dashboard.
- **Contact health at a glance.** The avatar's ring (and a dot on each list avatar) is
  red, amber or green on the same thresholds as everywhere else.
- **Where the money sits.** Each account balance carries a share bar against the
  household's listed balances.
- **A real timeline** — one rail, with the kind pills as stations.
- **Overdue count** in the tasks card header; amount leads each opportunity card.
- **Motion with restraint.** A new household's cards rise in a beat apart, only when the
  system allows motion. The content is keyed per household, which also means an editor
  left open on one family's opportunity never carries over to the next.

### Status

176 Jest tests across 13 cockpit suites; lint and prettier clean.

## Slice 14 — AI household briefing

### What it is

A card under the Household 360 header, below *What to do next*. Nothing runs until the
advisor presses **Generate summary**. The briefing comes back as a headline, a health
chip (Healthy · Needs attention · At risk) with its reason, and up to four short sections:
*At a glance*, *Watch out for*, *Suggested next steps*, *Talking points*. Empty sections
are left out. **Copy** puts a plain-text version on the clipboard for meeting notes;
**Regenerate** asks again. A briefing is kept per household for the page session (up to
30, in memory only, not sessionStorage, because it is client data).

### The chain

```
cockpitHouseholdSummary (LWC)
  → AdvisorCockpitSummaryService.generateHouseholdSummary   (Apex: starts the flow, nothing else)
    → Household_AI_Summary_Generate                         (autolaunched flow, input householdId)
      → Household_AI_Summary                                (flex prompt template, input Household)
        → Household_AI_Summary_Data                         (template-triggered prompt flow: fetches the data)
      ← promptResponse → flow output `summary` (or `errorMessage`)
  ← JSON string → parsed and rendered by the LWC
```

- **Why Apex at all:** an LWC cannot start an autolaunched flow by itself. The class
  checks the household is visible in USER_MODE, starts the flow, and returns its output.
  It never builds or calls the prompt, so the prompt, its data and the model stay
  editable in Prompt Builder and Flow Builder.
- **Run mode:** the calling flow runs *System Mode with Sharing*. A flow started from Apex
  would otherwise run without sharing; the USER_MODE check in Apex covers the household
  itself.
- **The flows are hand-written.** The flow-generation service returned an ordinary
  autolaunched flow, not a `PromptFlow`, for the data flow, and failed on the
  prompt-template action for the calling flow, because the template did not exist yet.
  Both follow the structure of the AML flows already running in fulltest
  (`AML_PROMPT_Transaction_Data`, `AML_Transcript_Analyzer_Subflow`). Open them in Flow
  Builder before changing them.

### Collapsing

The card title is a disclosure button (`aria-expanded`). Collapsed, the card shrinks to
its header plus one line: the health chip and headline when there is a briefing,
"Writing the briefing…" while one is in flight (generation keeps running), or a prompt
to expand. The choice is a preference about the card rather than client data, so it is
kept in localStorage and applies to every household and every visit.

### What the prompt flow reads

The household and both member edges (FSC primary-group contacts → their person
accounts, and companies with `RelatedHouseholdAccount__c` = the household), then:
open financial accounts (on the household or any member), open opportunities (household
link or member), open tasks, the latest 25 completed tasks and 10 past meetings from the
last 12 months, and upcoming meetings.

**Not seen: archived activity.** Flow cannot read `ActivityHistories`, so contact older
than about a year is invisible to the prompt. The template is told to say "no contact
logged in the last 12 months" and never "never contacted". The header's *Last contact*
figure, which does read archived rows, stays the authority.

### Output contract

The template returns one raw JSON object:
`{headline, health: good|attention|critical, healthReason, snapshot[], watchouts[], nextSteps[], talkingPoints[]}`.
The LWC reads from the first `{` to the last `}`, so stray fences or a leading sentence are
tolerated, caps each list at 5, and shows a non-JSON reply as plain text rather than
dropping it. A reply that lands after the advisor switched household is discarded.

Model: `sfdc_ai__DefaultVertexAIGemini30Flash`, the same as the active AML templates.

### Access

- `Advisor_Cockpit_User` now grants `AdvisorCockpitSummaryService`.
- Running a prompt template needs **Prompt Template User** (`EinsteinGPTPromptTemplateUser`)
  or equivalent. Neither of today's two cockpit users holds it, though both are System
  Administrators; confirm on first use and assign it if the button reports a permission error.

### Status

187 Jest tests across 14 cockpit suites (11 new); lint and prettier clean. Dry-run
deploy of all 7 components succeeded (`0AfVc00000GzGGMKA3`). The new Apex tests stub the
flow (Apex tests cannot call the model) and, like the rest of the suite, cannot run in
fulltest because of the Account-DML stall.

## Slice 15 — dates, new tasks, and "Linked to"

### What changed

- **Change a due date / reschedule a meeting in place.** Every open task and upcoming
  meeting in *Tasks & meetings* has a date button that opens an inline editor (Enter
  saves, Escape cancels). Tasks save `ActivityDate` through LDS `updateRecord`, like the
  completion tick. Meetings go through `AdvisorCockpitService.rescheduleEvent`, which
  reads the current start and end and moves both, so the meeting keeps its length (an
  all-day event moves by day). Sending the start alone would be rejected whenever the new
  start lands after the old end.
- **New task from Household 360.** *New task* now opens `cockpitTaskCreate` in the
  cockpit instead of navigating away. Subject is required, due defaults to a week out,
  and *Assigned to* defaults to you. It saves through `AdvisorCockpitService.createTask`,
  which leaves Status and Priority to the org defaults.
- **"Linked to" is required in both dialogs.** `cockpitLinkPicker` is a group of radio
  chips: the household, each member and each linked company (from the new
  `HouseholdOverview.links`). Log call and New task will not save until one is chosen.
  A call with Kari is logged on Kari, not on the household. The quick log shows the picker
  only when it is opened from Household 360; from the queue it still logs against the
  selected record.
- **How a task is linked** (`linkTask`, shared by both writes): a Lead goes on `WhoId`; any
  account goes on `WhatId`; a person account also sets `WhoId` to its person contact, so
  the task shows on the person as well as the account.

### Status

214 Jest tests across 16 cockpit suites; lint and prettier clean. Dry-run deploy of the
9 components succeeded (`0AfVc00000GzShJKAV`). The new Apex methods use `WITH USER_MODE`
and `AccessLevel.USER_MODE`; their tests cannot run in fulltest (Account-DML stall).

## Slice 16 — back to the standard Salesforce look (Household 360)

### Why

Household 360 showed about ten blocks at once (header, four figures, next step, AI card,
four full cards). It also carried its own visual language — gradient strip, avatar
health rings, share bars, a timeline rail, entrance animation — that ignored the org's
theme, density setting and dark mode. This slice moves it onto standard components and
shows less at once.

### What changed

- **Header** is the standard record page header (`slds-page-header`): household icon,
  name, a health badge, members · owner · location, and the four figures as header
  fields. *Log call* and *New task* are buttons; *Book meeting*, *New opportunity* and
  *Open household record* sit in a `lightning-button-menu`.
- **Body is one card with five tabs** (`lightning-tabset`), counts in the tab names:
  - **Overview** — What to do next (standard scoped notification), the AI briefing, and
    *At a glance*: one line per area, each with a *View* link to its tab.
  - **Accounts** — `lightning-datatable`, sortable; balance as currency. Share bars gone.
  - **Opportunities** — `lightning-datatable` with a row menu (Show path, Move stage,
    Update close date, Open record). The selected deal (default: soonest close) opens
    below with the standard path (`lightning-progress-indicator type="path"`) over its
    own sales process's open stages.
  - **Activity** — standard object icons per kind, newest first, archived included.
  - **Tasks & meetings** — SLDS tables; tick to complete and inline date edits as before.
- **The last tab is remembered** for the session (`advisorCockpit360.h360Tab`).
  *What to do next* and *At a glance* switch to the right tab and focus the target row.
- **Household list** is a `lightning-card` with search, a single cohort dropdown instead
  of chips, and a standard badge with a status icon per row. The selected row is a
  neutral surface with the brand bar on the left (never an accent container colour —
  dark in SLDS 2).
- **AI briefing** is a plain bordered box with standard buttons and badges; the sparkle
  icon and the "AI-generated" footer mark it as model output.
- **Removed:** gradient strip, avatar rings and dots, balance share bars, timeline rail,
  card entrance animation.
- All remaining CSS uses `--slds-g-*` hooks with fallbacks. SLDS linter: 0 errors; the
  remaining warnings are layout widths/percentages that have no hook.

### Status

224 Jest tests across 16 cockpit suites; ESLint and Prettier clean. Front end only — no
Apex, flow or prompt changes. Next (Phase 2): KPI strip, This week, Follow up, detail
panel and the dialogs (`LightningModal`); then the remaining hex colours in the
container's banner.

### Follow-up: sections instead of tabs, with soft framing

Advisors preferred seeing the sections side by side, so the tabs are replaced by the
four sections from the mockup, still built on standard markup:

- **Four `slds-card` sections** in a two-column grid (one column under ~48rem):
  Members & accounts, Open opportunities, Activity timeline, Tasks & meetings.
- **Soft framing:** each card header has its own tint from the SLDS palette hooks
  (`--slds-g-color-palette-{blue,green,purple,orange}-95`, edge `-90`), which carry their
  own dark-mode values. The four header figures sit on soft blue tiles. The household
  list uses the same tinted card header.
- **Less at once:** each section shows its first rows (accounts 4, deals 2, activity 5,
  tasks 4 + meetings 3) with a standard "View all (n)" / "Show fewer" footer. Sections
  reset to their short form when another household is picked. *What to do next* opens a
  section if the row it points at is past the cap.
- **Opportunities** are shown as one card per deal (path, Move stage, Update close date),
  with **+ New** in the section header; the opportunity table is gone.
- *At a glance* and the remembered tab are removed — the sections themselves are the
  overview.

225 Jest tests across 16 suites; ESLint and Prettier clean; SLDS linter 0 errors.

### Follow-up: grouped into buckets

In fulltest the section grid auto-fit to three columns on a wide screen, so the four
cards landed as a ragged staircase with half-cut tables. The sections are now grouped:

- **Three framed buckets** (soft grey surface, rounded, titled, one-line summary):
  **Focus** (What to do next + AI briefing), **Clients & pipeline** (Members & accounts |
  Open opportunities), **Follow-up & activity** (Tasks & meetings | Activity timeline).
- Each bucket holds exactly two cards, so it is never more than two columns; cards in a
  row are the same height and their "View all" footers line up. They stack below ~45rem.
- **Members & accounts** is a plain SLDS table (Member · Account · Status badge ·
  Balance), largest balance first — the datatable was too cramped at half width.
- **Tasks & meetings** puts "linked to · assigned" (and a meeting's place) under the
  subject instead of in its own column, so nothing is cut off.
- **What to do next** is tinted by tone (red / amber / blue / green palette hooks, with a
  coloured left bar) instead of the flat grey scoped notification.

227 Jest tests; ESLint and Prettier clean; SLDS linter 0 errors (warnings are column
widths with no hook).

### Follow-up: framing fixes

- Section cards no longer clip (`overflow: hidden` cut the header icons at the rounded
  corner); each tinted header rounds its own top corners and has fixed padding.
- **Household list** is framed like a bucket: soft grey panel with a border, the
  households in a white bordered list inside it, selected row in a soft blue tint
  (`palette-blue-95`) with the brand bar. The light border on a white panel alone was
  too faint to see.
- The household **header** gets the same border as the buckets, so every block on the
  page has the same edge.

### Follow-up: open text and layout issues

- **KPI strip, compact line:** now its own framed bar with inner padding (it had zero
  left padding and started on the page edge); label and help icon are an inline-flex
  pair, so the icon no longer sits over the uppercase label. Minimum label size 0.75rem.
- **Clients & pipeline summary** counts members too: "1 member · no accounts · no open
  opps" instead of "0 accounts · 0 open opps" above a table listing the member.
- **Members & accounts:** a member without a financial account shows its role ("Main
  Member") in grey under the name, and "No financial account" in grey; the Status
  column only ever holds a financial-account status. LWC-only (reads `chipVariant`).
- **Follow-up & activity summary:** "no activity logged" instead of "last activity none
  logged".
- **View-as banner:** "ViewingAnnika" — the template compiler trims the spaces around the
  name; the gaps are now CSS margins.

## Slice 17 — the rest of the cockpit in the standard look (phases 2 and 3)

### Why

Slice 16 brought Household 360 to the standard Salesforce look with soft framing. The
other views, the side panel and the dialogs still had the old custom styling: hard-coded
Tailwind-style hex colours, a shared `--c360-*` alias set, and dialogs drawn from scratch.

### What changed

- **One framing language everywhere:** soft grey panel (`surface-container-2`) with a
  border and `radius-border-3`; white cards and lists inside; soft-tinted headers from
  the palette (`palette-*-95` fill, `palette-*-90` edge); selected rows in
  `palette-blue-95` with the `accent-1` bar; filter pills neutral, chosen one in
  `accent-container-1` / `on-accent-1` (the same as the view switcher).
- **This week:** framed panel with icon and greeting; one white card per group, each
  with its own header tint (blue / green / purple / orange by position, kept when the
  group is filtered alone); "Open" is a standard neutral button; type tags are SLDS
  badges.
- **Follow up:** framed like the Household 360 list, with a "Follow up" header; status
  tags are SLDS badges in the feedback families (error / warning / success); avatars
  and cohort edges use soft palette tints.
- **Side panel (record detail):** soft-blue header; figures on tiles; reason and nudge
  as callouts with a coloured left bar. Fixed a latent bug: the panel's chips, count
  badges and avatar had no styles at all (LWC CSS is scoped and the classes were only
  defined in other bundles), so they rendered as plain text. They are SLDS badges now.
- **Board:** each column a card with its own header tint (prospects purple, households
  blue, mandates green); records as white cards on grey, lifting on hover.
- **KPI strip, control bar, view-as banner:** same frame; banner on the warning hooks.
- **Dialogs** (Log call, New task, Update task, Open record): the SLDS modal blueprint
  (`slds-modal`, header / content / footer, `slds-backdrop`), standard neutral and brand
  buttons. Focus trap, Escape and focus return are unchanged. `LightningModal` was not
  adopted: the blueprint gives the same look without rewriting how the container opens
  dialogs and every dialog test.
- **Linter auto-fix was not kept as-is.** It picked `accent-container-1` (the dark fill)
  for white chips, one `surface-inverse-1` for every avatar, and wrote hooks that are not
  in the SLDS index (`accent-light-*`, `accent-dark-*`, `font-line-height-*`). Every
  stylesheet above was rewritten by hand instead.
- 23 decorative `lightning-icon`s got `alternative-text=""` (all sit beside visible text).
- The root's `--c360-*` alias set is gone; nothing used it any more.

### Status

231 Jest tests (3 new: group tints, modal blueprint, badge chips); ESLint and Prettier
clean. SLDS linter: 0 errors in every cockpit bundle; remaining warnings are layout sizes
with no hook. SLDS quality analyzer (with the hooks index): 0 critical findings, no
invented hooks; 24 advisory warnings (deliberate native buttons/inputs, file-level hook
pairing false positives).
