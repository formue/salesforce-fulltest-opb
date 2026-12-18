# Advisor 360 Cockpit: documentation

> **Status:** live in fulltest · **Last updated:** 2026-12-18 · **Source:** `force-app/main/default` · **Deploy manifest:** `manifest/advisorCockpit-package.xml` (51 components) · **Change log:** `ADVISOR_COCKPIT.md` (slices 0–34)

---

## 1. At a glance

**What it is:** one Lightning component where a wealth advisor can:
- see their book of customers, households, leads and opportunities
- work through the week's follow-ups
- open any household and see everything about that family on one screen, including an AI briefing on request
- log calls, create and edit tasks and events, and move deals, without leaving the cockpit

**Who uses it:**
- **Advisors**, for the records they own and the records where they're on the account or opportunity team.
- **Department managers**, who can also "view as" an advisor in their department. They still read with their own access.

**Where it's placed:** **Advisor 360 Cockpit** (`advisorCockpit360`) on a Lightning **App page** or **Home page**. In App Builder, **Display** is *Modal* (default: a card with an **Open cockpit** button that opens the cockpit full screen) or *Standard* (the cockpit sits on the page).

**Why it exists:** in this org, client activity is logged on household *members*, not on the household, and about 45% of older activity is archived. On standard pages almost every household looks "never contacted". The cockpit adds up member activity per household and reads archived activity too, so advisors see who really needs attention.

**Look and feel:** standard SLDS 2 components and design tokens, one colour per record type, softly tinted section headers. Follows the org's theme, density and dark mode.

---

## 2. What the advisor sees

### Page header (same on every tab)

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ (icon) Advisor 360 Cockpit                       ┌Book  ┐┌Open    ┐┌Tasks  ┐┌Opps  ┐┌Contacted┐ │
│        Annika Lundberg's book [My records+team] (i)│value ││pipeline││overdue││past  ││(3 mo)   │ │
│        [Households 218] [Persons 669] [Business 178]└──────┘└────────┘└───────┘└──────┘└─────────┘ │
├ Tabs: This week (n) · Overview (n) · Pipeline (n) ──────────────────────────────────────┤
│ Search · View as · Book ▾ · Filters ▾ · Refresh                                         │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

| Part | What it does |
|---|---|
| **Title row** | Whose book it is, a scope badge, and count chips for Households, Person Accounts and Business Accounts with the owned/team split. |
| **Five figure tiles** | Book value · Open pipeline · Tasks overdue · Opportunities past close · Contacted (3 months), split into calls, events and emails. One "About these figures" info button explains them. Tiles show "—" while loading, so the header never jumps. Below about 1,024 px the tiles move under the title. |
| **Tabs** | This week · Overview · Pipeline, with counts. The last tab used is remembered. |
| **Search** | Searches the whole book on the server and shows matches in the Overview. |
| **View as** | Managers only. "My own book" first, then the advisors in their department A–Z, with type-to-search. A yellow banner shows while it's active. |
| **Book** | *My records* · *My records + team* (default) · *Team only*. |
| **Filters** | Team role (Advisor, Lawyer, Accountant…) and how records open (new tab or this tab). |
| **Loading strip** | A blue bar with a checklist of what's loading ("This week's work ✓ · Book figures …") and a seconds counter. |

**On every row:** the record's Salesforce icon, an **Owner** or **Team · role** badge ("Team via Kari Dale · Advisor" when a household is in the book through a member), and hover actions **Log call** and **New task**.

### This week

- **Groups** (in priority order): **Opportunities** (past their close date), **Customers you have never spoken to**, **Annual reviews due** (expired or due within 45 days), **Leads going cold**, **Tasks past their due date**, **Birthdays — next 4 weeks**.
- **Columns** (default): each group is a column in its record type's colour. Buttons show or hide each column; a button is greyed out when the column is empty, and the last column can't be switched off. Selecting a record moves its column to the left third and opens the side panel on the right two thirds, with **Back to all columns**.
- **List:** the groups stacked as cards, with a group dropdown (Birthdays included). Groups collapse, and the choice is remembered.
- **Header:** a greeting, a count of things that need you, and a progress bar.

### Overview

- **Four columns:** **Leads · Households · Accounts · Opportunities**, side by side and level, reaching the bottom of the window or modal. Each scrolls on its own, 30 rows at a time with **Show 30 more**.
- **Column buttons:** show 1–4 columns. Empty columns are hidden and their button greyed out. Remembered across visits.
- **Filters:** Account type (*Customers · Prospects · Other*), last contact (*Not contacted in 3 / 6 / 12 months · Any*), annual review (*Expired · due in 45 / 60 / 90 days · Not recorded*), and Sort (*Needs contact · Annual review due soonest · Value · Name*). Account type narrows Accounts; last contact and annual review narrow Accounts and Households.
- **Selecting a record:** its column moves to the left third. Leads, accounts and opportunities open the **side panel** on the right two thirds; households open the **full Household 360 view**. **Back to overview** returns to the columns.

### Household 360 (opened from the Overview)

- **Sticky header:** name, health badge, relation, members, owner, location. **Log call**, **New task**, and a menu with **New event**, **New opportunity** and **Open household record**.
- **Tiles:** Last contact (with one line per type), Assets, Open pipeline, Next event, Annual review (with **Book annual review**, which opens a new event with Type = *Annual Review*).
- **Focus:** *What to do next* (one suggestion, coloured by urgency, with a button that does it) and the **AI household briefing**.
- **Customers & pipeline:** Members & accounts (table) and Open opportunities (cards with stage path, **Move stage**, **Update close date**).
- **Follow-up & activity:** Tasks & events (tick to complete, change dates in place, **Prepare** on upcoming events) and the Activity timeline (filters: All · Calls · Events · Tasks · Opportunities; archived activity included).
- Each section shows its first rows with **View all (n)**, and each section can be collapsed.

### Pipeline

One column per stage, in the org's stage order, with count, total amount and weighted amount (amount × probability). Clicking a card opens the side panel.

### Side panel

For a selected Person or Business Account, Lead, Opportunity or Task: figures, "why this came up", sections with **Show all**, and actions **Log call · New task · New event · Edit task · Open**. For a household it offers **Open household**.

### What an advisor can change

| Action | How it's saved |
|---|---|
| **Log a touchpoint** (Call · Meeting · Email) | Standard record form in the cockpit pop-up. Call and Email save a completed task with that subtype; Meeting saves an event that ended now (30 min). Always on a Person or Business Account, a lead or an opportunity, **never on the household**. A household's single member is picked automatically. |
| **New task / New event / Edit** | Same pop-up (`LightningModal` + standard record form). Field permissions, picklists and validation rules apply as on the record page. |
| **Complete a task, change its due date** | LDS `updateRecord` |
| **Move an event** | Apex `rescheduleEvent` (keeps its length) |
| **Change a deal's stage or close date** | LDS `updateRecord`; only stages from the deal's own sales process are offered |
| **Open a record** | Console app: sub-tab. Elsewhere: a real link plus "Open in new tab / here" with **Remember my choice**. Inside the modal, the modal closes and the record opens on the page behind. |

### Colour per record type

| Households | Person Accounts | Business Accounts | Leads | Opportunities | Tasks | Events |
|---|---|---|---|---|---|---|
| blue | indigo | teal | purple | green | orange | pink |

Red is only used for warnings.

---

## 3. Architecture

```text
Lightning page (App or Home)
 └─ advisorCockpit360 ........... placed in App Builder (Display = Modal | Standard)
     ├─ cockpitWorkspaceModal ... full-screen modal (Modal mode)
     └─ cockpitWorkspace ........ the cockpit: state, data loading, navigation, pop-ups
         ├─ cockpitKpiStrip · cockpitControlBar · cockpitAdvisorPicker
         ├─ This week ..... cockpitWorkQueue
         ├─ Overview ...... cockpitOverview
         │                    ├─ cockpitRecordDetail (leads, accounts, opportunities)
         │                    └─ cockpitHousehold360 (households)
         │                         ├─ cockpitOppCard
         │                         └─ cockpitHouseholdSummary ─► AI chain
         ├─ Pipeline ...... cockpitPipeline
         └─ Pop-ups ....... cockpitActivityModal (+ cockpitLinkPicker) · cockpitNavConfirm
                  │
                  ▼
 AdvisorCockpitService ─┬─ AdvisorCockpitScope ....... whose records, Owner or Team
                        ├─ AdvisorCockpitDepartment .. who a manager may view as
                        ├─ AdvisorCockpitCache ....... 15-minute session cache
                        └─ AdvisorCockpitActivity .... every read of past activity
                  │
                  ▼
 Salesforce data: Account, AccountContactRelation, AccountTeamMember, Opportunity,
 OpportunityTeamMember, Lead, Task, Event, FSC financial accounts and assets

AI chain: cockpitHouseholdSummary → AdvisorCockpitSummaryService
          → Household_AI_Summary_Generate (autolaunched flow)
          → Household_AI_Summary (prompt template)
          → Household_AI_Summary_Data (prompt flow that fetches the data)
```

**Design rule:** `cockpitWorkspace` holds the state and makes most server calls; child components display data and send events up ("selected", "log call", "new task"). Only Household 360, the side panel and the AI briefing load their own data, because only they use it.

---

## 4. Components

### Apex classes

| Class | What it does |
|---|---|
| `AdvisorCockpitService` | The cockpit's server side: every read behind the tabs, figures and side panel, `rescheduleEvent`, `clearCache`. `with sharing`, all queries `WITH USER_MODE`. |
| `AdvisorCockpitScope` | Whose records are in the book (*My records*, *My records + team*, *Team only*, optional team role), and the Owner/Team relation on each record. The book's household set is cached for 15 minutes. |
| `AdvisorCockpitDepartment` | Which advisors a manager may view as: users whose role sits below the manager's role in the role hierarchy. |
| `AdvisorCockpitCache` | Session cache (`local.AdvisorCockpit`) for the last-contact rollup and the household set. Reads in batches of 10 keys (the platform limit). Cleared on every write and on Refresh. Falls back to the database if the cache isn't available. |
| `AdvisorCockpitActivity` | Every read of past activity. In the org: `ActivityHistories` (includes archived). In Apex tests: Task and Event, because the `ActivityHistories` subquery crashes the platform in test context. |
| `AdvisorCockpitSummaryService` | Checks the household is visible, starts the AI summary flow and returns the result. Never calls the prompt directly. |

### Apex test classes (select all 12 when deploying)

| Class | What it tests | Tests |
|---|---|---|
| `AdvisorCockpitRecencyTest` | Last contact per household and member, contact types, recency filters | 18 |
| `AdvisorCockpitDetailTest` | Side panel per record type, "Show all" paging, the Task panel | 15 |
| `AdvisorCockpitHousehold360Test` | Household 360 overview, links, timeline | 9 |
| `AdvisorCockpitQueueTest` | This week's groups, annual reviews, birthdays | 6 |
| `AdvisorCockpitBookTest` | KPIs, book counts, view as, department limit, `getViewerContext` | 10 |
| `AdvisorCockpitScopeTest` | Owner/team scope, member hop, role filter, relation labels, cached household set, bulk | 21 |
| `AdvisorCockpitDepartmentTest` | Role-hierarchy walk | 5 |
| `AdvisorCockpitPipelineTest` | Stage columns, order, totals, weighted amounts, cap | 5 |
| `AdvisorCockpitCacheTest` | Store, serve, expire, clear, more than 10 keys, text entries | 8 |
| `AdvisorCockpitActivityTest` | Task and Event read used in tests | 7 |
| `AdvisorCockpitActivityArchiveTest` | The real `ActivityHistories` read | 1 |
| `AdvisorCockpitSummaryServiceTest` | Visibility check and flow call for the AI briefing | 5 |
| `AdvisorCockpitServiceTestKit` | **Helper, no tests.** Shared setup for the service test classes. | – |
| `AdvisorCockpitTestFactory` | **Helper, no tests.** Test users, households, members, deals, roles; inserts as a user with `Bypass_Triggers__c`. | – |

**Latest full run in fulltest:** 110 of 110 passed. **Coverage:** Activity 98% · Department 97% · Scope 93% · Cache 86% · Service 80% · Summary 80%.

### Lightning Web Components (23)

| Component | What it does |
|---|---|
| `advisorCockpit360` | **The only component in App Builder.** Modal (default) or Standard. In Modal mode it starts loading when **Open cockpit** is hovered or focused. |
| `cockpitWorkspace` | The cockpit itself: tab, Book, filters, view as, selection; staged data loading; navigation; pop-ups; page header and loading checklist. |
| `cockpitWorkspaceModal` | Full-screen `LightningModal` holding `cockpitWorkspace`. |
| `cockpitControlBar` | Tabs with counts, search, View as, Book, Filters, Refresh. Asks for the advisor list and roles only when needed. |
| `cockpitKpiStrip` | The five figure tiles in the header row. |
| `cockpitAdvisorPicker` | Searchable, alphabetical View as picker. |
| `cockpitWorkQueue` | This week: Columns or List, column buttons, birthdays. |
| `cockpitOverview` | Overview: four columns, column buttons, filters, and the 1/3 + 2/3 selected-record layout. |
| `cockpitHousehold360` | Household 360: header, tiles, Focus, sections, inline edits, Prepare, timeline filters. |
| `cockpitOppCard` | One opportunity: amount, stage path, Move stage, Update close date. |
| `cockpitHouseholdSummary` | AI briefing: generate, sections, step buttons, copy, collapse. |
| `cockpitPipeline` | Stage columns with count, total and weighted amount. |
| `cockpitRecordDetail` | Side panel for a selected record. |
| `cockpitActivityModal` | Task and event pop-up: new, edit and Log a touchpoint. |
| `cockpitLinkPicker` | "Who was it with?" chips: members and linked companies (never the household). |
| `cockpitNavConfirm` | "Open in new tab / here" with Remember my choice. |
| `cockpitRowActions` | Hover buttons on rows: Log call, New task. |
| `cockpitRelationBadge` | Owner / Team · role badge. |
| `cockpitTypeBadge` | Record-type badge in that type's colour. |
| `cockpitEmptyState` | SLDS illustration plus a short line. |
| `cockpitSkeleton` | Placeholder rows while loading (no shimmer for reduced motion). |
| `cockpitTone` | **CSS only:** the colour for each record type. |
| `cockpitFormat` | **Shared JavaScript:** formatting, record icons and colours, contact types, annual review status, stage line, filters and sorting, column-height helper, remembered collapse, dialog focus. |

### Other metadata

| Component | Type | What it does |
|---|---|---|
| `Household_AI_Summary_Generate` | Autolaunched flow | Takes `householdId`, calls the prompt template |
| `Household_AI_Summary` | Prompt template | Writes the briefing as JSON (model `sfdc_ai__DefaultVertexAIGemini30Flash`) |
| `Household_AI_Summary_Data` | Prompt flow | Fetches members, financial accounts, opportunities, tasks and events for the template |
| `AdvisorCockpit` | Platform Cache partition | 1 MB session cache |
| `Advisor_Cockpit_View_Any_Advisor` | Custom permission | Turns on View as, limited to the manager's department |
| `Advisor_Cockpit_User` | Permission set | Apex access and field read access for every advisor |
| `Advisor_Cockpit_Manager` | Permission set | The View as custom permission only |
| `Account.Next_Portfolio_Review_Date__c` | Custom field | Not used by the cockpit any more; deployed because the permission set refers to it |

---

## 5. Deep dive

### 5.1 `AdvisorCockpitService` methods

Most reads take **`scope`** (`mine`, `team`, `teamonly`, optionally `|Role`, e.g. `team|Lawyer`) and **`advisorId`** (blank = own book; another advisor only with the custom permission **and** in the caller's department, otherwise it quietly falls back to the caller's own book; checked in Apex).

| Method | Used by | Returns |
|---|---|---|
| `getKpis` | Header, tab counts | Five figures, contact split by type, owned/team counts per account type |
| `getViewerContext` | Header | Your name and whether View as is allowed (no query) |
| `getWorkQueue` | This week | The groups in priority order, each ordered by value |
| `getBirthdays` | This week | Person Accounts with a birthday in the next 28 days |
| `getUnifiedList` | Overview (and its Households column) | Leads, accounts, households, opportunities with last contact per type, recency group, annual review, stage, segment, relation; up to 500 rows with a total |
| `getPipeline` | Pipeline | Stages with count, total and weighted amount; up to 500 cards |
| `getHouseholdOverview` | Household 360 | Header figures, members and accounts, deals, tasks, events, timeline, link options |
| `getHouseholdLinks` | Pop-up | A household's members and companies for "Who was it with?" |
| `getRecordDetail` / `getSectionRows` | Side panel | Panel per record type; "Show all" in pages of 50 |
| `getAdvisors` | View as | Advisors in the caller's department, with household counts |
| `getTeamRoles` | Filters | Team roles the advisor holds, with counts |
| `rescheduleEvent` | Household 360 | Moves an event, keeping its length (write) |
| `clearCache` | Refresh, after saves | Retires the user's cache entries (write) |
| `logTouchpoint` | No caller | Superseded by the pop-up; kept for a later cleanup |

All errors go through one helper that throws an `AuraHandledException` with `setMessage`, so components show the text and logs show the real cause.

### 5.2 Business rules

| Rule | How it works |
|---|---|
| **Household = household + members** | Members via FSC `AccountContactRelation` (`FinServ__PrimaryGroup__c = true`) or `Account.RelatedHouseholdAccount__c`. Either link counts. |
| **Team** | `AccountTeamMember` / `OpportunityTeamMember`. A household is in the book if the advisor is on a member's team. Owned wins over team. Leads have no teams. |
| **What counts as contact** | Call (subtype Call, or Type *Customer Call* / *Prospect Call*), Email (Email, ListEmail), any Event. Plain tasks don't count. |
| **Last contact** | Latest contact of any type, archived included. Per-type dates cover the last 365 days. |
| **Recency groups** | Never · over 12 months · 6–12 · 3–6 · under 3 months. "Not contacted in N months" includes never contacted. |
| **Annual review** | `Doc_Expires_In__c` (days until trading is blocked). Households use the soonest expiry across themselves and their members. Red when expired, amber within 45 days, grey when not recorded. |
| **Birthdays** | `PersonBirthdate`, falling back to `Date_of_Birth__c`. 29 Feb → 28 Feb in other years. 1 January is skipped as a likely placeholder. |
| **Account segment** | Type *Customer* → Customers; *Prospect / Primary Prospect / Related Prospect* → Prospects; anything else → Other. |
| **Logging** | Never on a household; always on the member, company, lead or opportunity. |

### 5.3 Performance

- **Staged reads:** each read starts in its own browser tick, so Lightning sends separate requests that the server runs side by side (instead of one batch run one after another). The active tab's list goes first.
- **On demand:** the advisor list loads when the picker is reached for; team roles when Filters opens; the task/event form setup after the active tab has loaded.
- **Cache:** last contact and the book's household set are kept for 15 minutes. Measured on a large team book, repeat reads: figures 3.7 s → 0.14 s, This week 4.3 s → 0.51 s, household list 5.4 s → 0.67 s. The first open of a session is about 4–5 s.
- **Modal mode:** nothing loads until the button is hovered or pressed.
- **Trade-off:** a contact logged *outside* the cockpit appears within 15 minutes, or at once with Refresh. Saves made in the cockpit appear straight away.

### 5.4 AI briefing

1. `generateHouseholdSummary(householdId)` checks visibility, then starts `Household_AI_Summary_Generate`.
2. The flow calls `Household_AI_Summary`, which gets its data from `Household_AI_Summary_Data`.
3. Output: JSON with `headline`, `health`, `healthReason`, `snapshot[]`, `watchouts[]`, `nextSteps[]` (`{text, action}` with action `call`, `event`, `task`, `closeDate` or `none`) and `talkingPoints[]`. Invalid JSON is shown as plain text.
4. Flows can't read archived activity, so the prompt says "no contact in the last 12 months", never "never contacted".
5. The prompt is edited in Prompt Builder, the data in Flow Builder; neither needs Apex.

### 5.5 Browser storage

| Where | What |
|---|---|
| `localStorage` | Last tab, This week layout and columns, Overview columns, collapsed sections, AI card collapsed, how records open |
| `sessionStorage` | Book, selection, View as advisor |
| Never stored | Client data and AI briefings (kept in memory for the page session only) |

---

## 6. Security

- **Access:** every read and write runs with the user's own sharing and field permissions (`with sharing`, `USER_MODE`). The cockpit never shows a record the user couldn't open directly.
- **View as:** needs `Advisor_Cockpit_View_Any_Advisor` and is limited to roles below the manager's, both enforced in Apex. Peers in the same role are not included.
- **AI:** household visibility is checked first. The briefing sends client data to the model, so it needs compliance sign-off and a check of the Einstein Trust Layer settings before go-live.
- **Permission set scope:** field permissions in `Advisor_Cockpit_User` apply across Salesforce (reports, list views, API), not only in the cockpit. Review the field list with the data owner.

---

## 7. Deployment

### Full deploy (first time, e.g. production)

Use `manifest/advisorCockpit-package.xml` (51 components):

| Type | Count |
|---|---|
| Apex classes (6) + test classes (12) + test helpers (2) | 20 |
| Lightning Web Components | 23 |
| Flows | 2 |
| Prompt template | 1 |
| Platform Cache partition | 1 |
| Custom field | 1 |
| Custom permission | 1 |
| Permission sets | 2 |

- **Test level:** *Run specified tests* with **all 12** test classes. Coverage counts only from the selected classes. Don't select the two helpers.
- **Order:** validation-only deploy first, then quick deploy.

### Production must already have

- Financial Services Cloud with Person Accounts
- Einstein generative AI and Prompt Builder
- At least 1 MB free Platform Cache (without it the cockpit works, just slower)
- The Account, Lead and Opportunity fields that `Advisor_Cockpit_User` grants read access to (e.g. `RelatedHouseholdAccount__c`, `clientContractStatus__c`, `Doc_Expires_In__c`, `Date_of_Birth__c`)
- `User.Bypass_Triggers__c` with an `AccountTrigger` value (used by the test factory)
- Event Type value *Annual Review*
- A role hierarchy that matches departments

### After the deploy

1. Assign `Advisor_Cockpit_User` to advisors, `Advisor_Cockpit_Manager` to department managers, and *Prompt Template User* to anyone using the AI briefing.
2. Check advisors have edit access to Task, Event, Opportunity and Account from their profile.
3. Add **Advisor 360 Cockpit** to an App or Home page, choose Display, and activate the page.
4. Check both flows are active and the prompt template is published.

---

## 8. Testing and known limitations

- **Jest:** 350 tests across 21 cockpit suites pass. ESLint and Prettier are clean; the SLDS linter reports no errors.
- **Apex:** 110 of 110 pass in fulltest across the 12 test classes.
- **Known limitations:**
  - Sandbox activity mostly stops about a year ago, so most households look overdue.
  - Assets are recorded on about 24% of households; annual review dates on about 28% of households.
  - Lists are capped at 500 rows per read, with a "Showing X of Y" note.
  - `Doc_Expires_In__c`'s description says 13 months, its formula counts 12; the cockpit follows the formula.
  - In fulltest, 22 old Apex test-run records are stuck as "Processing"; only Salesforce Support can clear them.
  - `logTouchpoint` in Apex has no caller and can be removed in a cleanup.

---

## 9. Change history

| Slice | What it added |
|---|---|
| 0–11 | KPIs, member activity rolled up to households, board, search, view as, side panel, This week, logging, task editing |
| Review | Correctness fixes, keyboard access, locale formatting |
| 12–15 | Household 360, What to do next, AI briefing, date edits, required "Linked to" |
| 16–17 | Standard SLDS 2 look across the cockpit |
| 18–20 | Owned vs team scope, one KPI band, colour per record type, Pipeline replaces Board, tab counts, row actions |
| 21–22 | Sticky header, empty states, skeletons, Prepare, AI step buttons, role filter, console tabs, runnable Apex tests, Platform Cache, real tabs, Book dropdown |
| 23 | Owner/team on every record, book counts, contact types, recency filters, annual review, birthdays |
| 24–26 | Task/event pop-up in the cockpit, A–Z View as, Log a touchpoint in the same pop-up, collapsible sections |
| 27–28 | Overview tab; Follow up removed |
| 29 | Modal or Standard display; Customers / Prospects filter |
| 30 | Apex tests split by area; `AdvisorCockpitActivity`; View as limited to department |
| 31 | 45-day annual review, logging only on members, new names, birthdays in the filter |
| 32 | Staged loading, loading checklist, Overview column buttons |
| 33 | Cache fix (batches of 10), cached household set, Household 360 moved into the Overview |
| 34 | This week Columns/List, columns fill the modal, Overview header like This week, figures in the header row |
