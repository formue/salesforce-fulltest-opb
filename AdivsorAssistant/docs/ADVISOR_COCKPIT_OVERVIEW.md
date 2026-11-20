# Advisor 360 Cockpit: component documentation

> **Status:** live in fulltest · **Last updated:** 2026-11-20 · **Source:** `force-app/main/default` (LWC, Apex, flows, prompt template, permission sets)

---

## 1. At a glance

**What it is:** one Lightning page where a wealth advisor can:
- see their whole book
- work through the week's follow-ups
- open any household and see everything about that family on one screen, including an AI-written briefing on request

**Who it's for:**
- **Advisors**, for their own book.
- **Team leads**, who can also look at another advisor's book. They still see it with their own access.

**Where it lives:** the **Advisor 360 Cockpit** component (`advisorCockpit360`), placed on a Lightning **App page** or **Home page**. It isn't offered on record pages, because it shows the user's book, not the record being viewed.

**What problem it solves:** in this org, client activity is logged on household *members*, not on the household itself. About 45% of older activity is also archived. On a standard Salesforce page, almost every household therefore looks "never contacted". The cockpit adds up member activity at household level and reads archived activity too, so advisors see who really needs attention.

**Look and feel:** standard Salesforce (SLDS 2) components and design tokens, with soft-coloured section headers. It follows the org's theme, display density and dark mode.

---

## 2. What the advisor sees

### The four views

| View | Question it answers | What it shows |
|---|---|---|
| **This week** (default) | "What do I do now?" | A short queue grouped by reason: biggest money at risk, never contacted, leads going cold, tasks you owe. Each group is its own card with a coloured header and is ordered by value. A greeting and a progress bar sit on top. |
| **Follow up** | "Find me someone" | People, companies, leads and opportunities, with type and recency filters. Search results land here. |
| **Household 360** | "Tell me everything about this family" | Households on the left. The full picture of the selected household on the right, grouped into three sections. |
| **Board** | "What does my pipeline look like?" | Three columns with their own header colours: prospects (purple), households (blue), mandates (green). |

**At the top of every view:**
- **KPI strip:** book-level figures. In This week and Household 360 it shrinks to one framed line.
- **Control bar:** search, **Mine / My team**, the view switcher and refresh.
- **View as another advisor:** a picker in the control bar, for team leads only. While it's in use, a yellow banner reads "Viewing **name** — read with your own access, not theirs", with a **Back to my book** button.

### Household 360 in detail

```
┌ Households ──────────┐ ┌ [icon] Arvid Dale Household · health badge      Log call | New task | ▾ ┐
│ (soft blue header)   │ │ members · owner · location                                             │
│ 🔍 Filter by name    │ │ [Last contact] [Assets under mgmt] [Open pipeline] [Next meeting]      │
│ Time since contact ▾ │ └────────────────────────────────────────────────────────────────────────┘
│ ┌──────────────────┐ │ ┌ ◎ FOCUS ───────────────────────────────────────────────────────────────┐
│ │ Household rows   │ │ │ What to do next (tinted red / amber / blue / green)        [Button]    │
│ │ · status badge   │ │ │ AI household briefing (on request, collapsible)                        │
│ │ · members        │ │ └────────────────────────────────────────────────────────────────────────┘
│ │ · assets         │ │ ┌ $ CLIENTS & PIPELINE                  1 member · 2 accounts · 1 open opp ┐
│ │                  │ │ │ ┌ Members & accounts (blue) ─┐  ┌ Open opportunities (green)  + New ┐ │
│ │ selected row:    │ │ │ │ Member · Account · Status ·│  │ deal cards with stage path,       │ │
│ │ soft blue + bar  │ │ │ │ Balance                    │  │ Move stage, Update close date     │ │
│ │                  │ │ │ └──────── View all (n) ──────┘  └──────────── View all (n) ─────────┘ │
│ │                  │ │ └────────────────────────────────────────────────────────────────────────┘
│ │                  │ │ ┌ ⚡ FOLLOW-UP & ACTIVITY          4 open · 4 overdue · no activity logged ┐
│ │                  │ │ │ ┌ Tasks & meetings (orange) ─┐  ┌ Activity timeline (purple) ───────┐ │
│ └──────────────────┘ │ │ └──────── View all (n) ──────┘  └──────────── View all (n) ─────────┘ │
└──────────────────────┘ └────────────────────────────────────────────────────────────────────────┘
```

**Household list (left):**
- Households appear in a framed panel. The ones that have gone longest without contact come first, then the ones with the most assets.
- Each row shows the household name, a status badge (for example "Never contacted"), the number of members and the assets.
- The name filter and the "time since contact" dropdown filter at once, with no server call.
- The selected household has a soft blue background and a blue bar on the left.

**Header:** a standard Salesforce record header with:
- the household icon, the name and a health badge
- members, owner and location
- four figures on soft tiles: Last contact (red when stale), Assets under management, Open pipeline and Next meeting

**Buttons in the header:**
- **Log call** and **New task** are buttons.
- **Book meeting**, **New opportunity** and **Open household record** are in the dropdown.

**Focus section**
- **What to do next** shows one suggestion, tinted by how urgent it is, with a button that does it. It picks the first of these that applies:
  1. Never contacted → **Log call** (red)
  2. A deal past its close date → opens that deal's close-date editor (amber)
  3. Overdue tasks → jumps to the oldest one (amber)
  4. Contact is stale and nothing is booked → **Book meeting** (blue)
  5. Otherwise → "All caught up" (green)

  If the row it points at is hidden behind "View all", the section opens first.
- **AI household briefing:**
  - **Generate summary** returns a headline, a health chip (Healthy / Needs attention / At risk) and up to four sections: *At a glance*, *Watch out for*, *Suggested next steps* and *Talking points*.
  - **Copy** puts the briefing on the clipboard as plain text. **Regenerate** asks the model again.
  - Click the title to collapse the card. A folded card still shows the health chip and the headline, and the cockpit remembers whether it was folded.

**Clients & pipeline section**
- **Members & accounts** is a table with the columns Member, Account, Status and Balance. The largest balance comes first.
  - A member with no financial account shows their role (for example "Main Member") and "No financial account" in grey.
  - The Status column only ever shows an account status.
- **Open opportunities** shows one card per deal, with:
  - the amount
  - the standard stage path for that deal's own sales process
  - **Move stage** and **Update close date**
  - **+ New** in the section header

**Follow-up & activity section**
- **Tasks & meetings:**
  - upcoming meetings and open tasks, each with its subject and date
  - who the item is linked to and who it's assigned to, in grey under the subject
  - tick a task to complete it, and click a date to change it in place
- **Activity timeline:** calls, meetings, emails, tasks, opportunities opened and leads converted, newest first. Archived activity is included.

**Showing less at once:** each section starts with its first rows: 4 accounts, 2 deals, 5 activities, 4 tasks and 3 meetings. A **View all (n)** / **Show fewer** link at the bottom shows the rest. When you pick another household, every section starts short again.

### What an advisor can change from the cockpit

| Action | Where | How it saves |
|---|---|---|
| Log a call or touchpoint | Side panel, Household 360 | Apex `logTouchpoint`. Creates a completed Task. In Household 360, **Linked to** is required. One-tap types: Call, Meeting, Email, Voicemail. |
| Create a task | Household 360 → **New task** | Apex `createTask`. Subject is required. The due date starts a week out, the assignee starts as you, and **Linked to** is required. |
| Update a task (subject, due date, assignee, status) | Side panel → Update task | Apex `updateTask`. Sends only the fields that changed. |
| Complete a task or change its due date | Tasks & meetings | Standard Salesforce record save (LDS `updateRecord`) |
| Move a meeting | Tasks & meetings | Apex `rescheduleEvent`. Start and end move together, so the meeting keeps its length. All-day meetings move by whole days. |
| Change an opportunity's stage or close date | Opportunity card | LDS `updateRecord`. Only stages from that deal's own sales process are offered. |
| Open a record in Salesforce | Anywhere | A confirmation dialog: open in a new tab, or open here. |

**How "Linked to" works:**
- **Choices:** the household, each member and each linked company.
- **Where it's saved:** a lead goes on the task's *Name* field (`WhoId`), and an account goes on *Related To* (`WhatId`).
- **Person accounts:** both fields are set, so the task shows on the person and on their account.

---

## 3. How it's built (high level)

```mermaid
flowchart LR
  U[Advisor] --> C[advisorCockpit360<br/>container]
  C --> V1[This week<br/>cockpitWorkQueue]
  C --> V2[Follow up<br/>cockpitUnifiedList]
  C --> V3[Household 360<br/>cockpitHouseholdList +<br/>cockpitHousehold360]
  C --> V4[Board<br/>cockpitBoard]
  C --> D[cockpitRecordDetail<br/>side panel]
  C --> S[AdvisorCockpitService<br/>Apex]
  V3 --> S
  V3 --> AI[cockpitHouseholdSummary]
  AI --> SS[AdvisorCockpitSummaryService<br/>Apex]
  SS --> F1[Household_AI_Summary_Generate<br/>autolaunched flow]
  F1 --> PT[Household_AI_Summary<br/>prompt template]
  PT --> F2[Household_AI_Summary_Data<br/>prompt flow]
  S --> DB[(Accounts · ACR · Opportunities<br/>Tasks · Events · Financial accounts)]
  F2 --> DB
```

*Confluence only renders Mermaid if a Mermaid macro is installed. Otherwise, use this text version:*

```text
Advisor
  └─ advisorCockpit360 (container: state, data loading, navigation, dialogs)
       ├─ KPI strip ......... cockpitKpiStrip
       ├─ Control bar ....... cockpitControlBar
       ├─ This week ......... cockpitWorkQueue
       ├─ Follow up ......... cockpitUnifiedList
       ├─ Household 360 ..... cockpitHouseholdList + cockpitHousehold360
       │                         ├─ cockpitOppCard (one per opportunity)
       │                         ├─ cockpitHouseholdSummary ─► AI chain
       │                         └─ cockpitTaskCreate / cockpitLinkPicker
       ├─ Board ............. cockpitBoard
       ├─ Side panel ........ cockpitRecordDetail
       └─ Dialogs ........... cockpitQuickLog · cockpitTaskEdit · cockpitNavConfirm
            │
            ▼
  AdvisorCockpitService (Apex, with sharing, USER_MODE) ─► Salesforce data
```

**Design principle:** the container holds all the state and makes all the server calls for the views. The child components only display data and send events back up, for example "this record was selected" or "log a call". This keeps the child components simple to test and reuse.

---

## 4. Components (deep dive)

### Lightning Web Components

| Component | Role |
|---|---|
| `advisorCockpit360` | **The container, and the only component you can add in App Builder.** Holds the scope, view, search, view-as advisor and selection. Loads data for the active view only, runs the write dialogs, and confirms every navigation out of the cockpit. Shows the view-as banner. |
| `cockpitKpiStrip` | Book-level figures: full tiles in Follow up and Board, one framed line in This week and Household 360. Help text is written for advisors, not admins. |
| `cockpitControlBar` | Search (runs 350 ms after typing stops), Mine / My team, view switcher, refresh and the view-as picker. Starts loading a view as soon as the user reaches for its button. |
| `cockpitWorkQueue` | "This week": a greeting, a progress bar and one card per group, each with its own header colour. Rows are buttons you can select with the keyboard. |
| `cockpitUnifiedList` | "Follow up": a framed list with type filters, status badges and a "Showing X of Y" note when the list is capped. |
| `cockpitBoard` | Three-column pipeline board. Clicking a household card opens it in Household 360. |
| `cockpitRecordDetail` | Side panel for the selected record (account, lead, opportunity or task). It has a soft-blue header, figures on tiles, a "why this came up" note and badges. Sections with content come first, and "Show all" loads the full list for a section. |
| `cockpitHouseholdList` | The Household 360 list on the left: filter, time-since-contact dropdown and status badges. |
| `cockpitHousehold360` | The Household 360 panel on the right: header, the three sections, "View all" limits, date edits and new tasks. |
| `cockpitOppCard` | One open opportunity: amount, stage path, Move stage and Update close date. |
| `cockpitHouseholdSummary` | The AI briefing card: generate, progress steps, the briefing sections, copy, regenerate and collapse. |
| `cockpitQuickLog` | The "Log call" dialog. One-tap types; Ctrl/Cmd+Enter saves. |
| `cockpitTaskCreate` | The "New task" dialog. |
| `cockpitTaskEdit` | The "Update task" dialog: change the date, wording, assignee or status. Status values come from the org's picklist. |
| `cockpitLinkPicker` | The required "Linked to" choice: the household, each member and each linked company. |
| `cockpitNavConfirm` | The "Open in new tab / Open here" dialog shown before you leave the cockpit. |
| `cockpitFormat` | Shared helpers: money and dates in the user's language and currency, relative dates ("almost 2 years ago"), initials, error text, and keeping keyboard focus inside dialogs. |

**Dialogs:** all four use the standard Salesforce dialog layout (SLDS modal: header, content, footer with standard buttons, and a dimmed background).
- Tab stays inside the dialog.
- Escape closes it.
- Focus goes back to the button that opened it.

### Apex

**`AdvisorCockpitService`** is declared `with sharing`. Every query uses `WITH USER_MODE`, and every write uses `AccessLevel.USER_MODE`.

| Method | Type | Used by |
|---|---|---|
| `getKpis` | read (cached) | KPI strip |
| `getWorkQueue` | read (cached) | This week |
| `getUnifiedList` | read (cached) | Follow up, household list |
| `getBoard` | read (cached) | Board |
| `getAdvisors` | read (cached) | View-as picker |
| `getRecordDetail` | read (cached) | Side panel |
| `getSectionRows` | read | Side panel "Show all" |
| `getHouseholdOverview` | read (cached) | Household 360: members, accounts, opportunities, tasks, meetings, timeline and "Linked to" choices |
| `logTouchpoint` | write | Log call |
| `createTask` | write | New task |
| `updateTask` | write | Update task |
| `rescheduleEvent` | write | Move a meeting |

**`AdvisorCockpitSummaryService.generateHouseholdSummary`** checks that the user can see the household, starts the summary flow and returns its result. It never builds or calls the prompt itself.

### The AI briefing chain

```mermaid
sequenceDiagram
  autonumber
  participant L as cockpitHouseholdSummary
  participant A as AdvisorCockpitSummaryService
  participant F as Household_AI_Summary_Generate (flow)
  participant T as Household_AI_Summary (prompt template)
  participant D as Household_AI_Summary_Data (prompt flow)
  L->>A: generateHouseholdSummary(householdId)
  A->>A: check household is visible to the user
  A->>F: start flow with householdId
  F->>T: call prompt template (Household)
  T->>D: fetch household data
  D-->>T: members, accounts, opps, tasks, meetings
  T-->>F: JSON briefing
  F-->>A: summary (or errorMessage)
  A-->>L: JSON → rendered sections
```

**Data the prompt gets:**
- the household and its members: the FSC primary-group contacts, plus companies linked through `RelatedHouseholdAccount__c`
- open financial accounts and open opportunities
- open tasks, the last 25 completed tasks and the last 10 past meetings, all from the last 12 months
- upcoming meetings

**Output format:** `{headline, health, healthReason, snapshot[], watchouts[], nextSteps[], talkingPoints[]}`. If the model returns something that isn't valid JSON, the card shows it as plain text instead of dropping it.

**Model:** `sfdc_ai__DefaultVertexAIGemini30Flash`, the same as the AML templates.

**Who can change what:** the prompt is edited in Prompt Builder, and the data it reads is edited in Flow Builder. Neither needs an Apex change.

---

## 5. How the data is linked

```mermaid
flowchart LR
  HH[Household<br/>Account · IndustriesHousehold]
  P[Person account<br/>member]
  B[Business account<br/>linked company]
  HH -- "AccountContactRelation<br/>FinServ__PrimaryGroup__c = true" --- P
  HH -- "RelatedHouseholdAccount__c<br/>(text field holding the Id)" --- B
  P --> O[Opportunities]
  P --> T[Tasks / Events]
  HH --> FA[Financial accounts]
  P --> FA
```

- **Household → members** uses two links, and both count:
  - FSC `AccountContactRelation` (primary group), for people
  - `RelatedHouseholdAccount__c`, for people and companies

  A member counts for a household if either link points at it.
- **"Linked to the household" means the household plus every member,** because most activity and opportunities are recorded on members.
- **Archived activity is included.** The cockpit reads `ActivityHistories`, which reaches tasks and events more than a year old that normal queries can't see.
  - The AI prompt flow can't read archived activity, so the prompt is told to say "no contact in the last 12 months", never "never contacted".
  - The header's **Last contact** figure is the one to trust.
- **Assets** come from `FinServ__TotalInvestments__c` on the household. Only about 24% of households have it filled in.

---

## 6. Security and access

| Topic | How it works |
|---|---|
| Record access | Every read and write runs with the user's own sharing and field permissions (`with sharing`, USER_MODE). The cockpit never shows a record the user couldn't open directly. |
| View as another advisor | Only changes *whose* records are shown. The data is still read with the viewer's own access, so it isn't impersonation. It needs the custom permission `Advisor_Cockpit_View_Any_Advisor`, which is checked in Apex as well as in the page. |
| Opportunity and task edits | Use standard record saves, so field permissions and validation rules apply exactly as they do on the record page. Errors show in the card. |
| AI | The household's visibility is checked before the flow runs, and the calling flow runs in system mode *with sharing*. Briefings are kept in memory only and never stored in the browser. |
| Browser storage | Scope, view, advisor and selection are kept in `sessionStorage`, for this browser session only. Whether the AI card is collapsed is kept in `localStorage`, because it's a display preference, not client data. |

**Permission sets:**

| Permission set | Who | Grants |
|---|---|---|
| `Advisor_Cockpit_User` | Every advisor | Access to the Apex classes, and read access to the fields the cockpit uses. Without it, the page shows zeros. |
| `Advisor_Cockpit_Manager` | Team leads | Only the view-as custom permission. No extra record access. |
| Prompt Template User (`EinsteinGPTPromptTemplateUser`) | Anyone using the AI briefing | Permission to run prompt templates |

Advisors also need edit access to Opportunity and Task, from their profile or another permission set, to change stages, dates and tasks.

---

## 7. Look and feel

- **Standard components:** record header, cards, badges, tables, button menus, the stage path and SLDS modals. Advisors already know them from the rest of Salesforce.
- **One framing style everywhere:**
  - soft grey panels with a border and rounded corners, with white cards and lists inside
  - section headers tinted from Salesforce's own colour palette (blue, green, purple, orange)
  - the selected row in soft blue with a blue bar on the left
- **Theme-aware:** every colour and spacing value is a Salesforce design token (`--slds-g-*`). The cockpit follows the org's theme, display density and dark mode, with no hard-coded colours left.
- **Accessibility:**
  - Rows and actions can be reached with the keyboard.
  - Dialogs keep focus inside them.
  - The side panel announces "Loaded {name}" once, instead of reading the whole panel.
  - Text is at least 0.75 rem with AA contrast.
  - Decorative icons are hidden from screen readers.
- **Quality checks:**
  - The SLDS linter reports 0 errors in every cockpit component. The remaining warnings are fixed sizes, such as column widths, that Salesforce has no design token for.
  - The SLDS quality check reports 0 critical findings.

---

## 8. Performance

- **Only the visible view loads.** Other views start loading when the user reaches for their button, so the first screen costs 2 Apex calls instead of 5.
- **Reads are cached** (`cacheable=true`). After a write, the cockpit refreshes every affected list, so nothing is left showing stale data like "never contacted".
- **Household 360 has its own data call,** so the heavier side-panel query never runs in that view.
- **Each section shows only its first rows,** which keeps the page short and fast to draw.
- **The AI briefing runs only when the button is pressed.** Briefings are kept per household for the page session, up to 30.
- **Measured on the largest book (657 households):** the This week view takes about 3 s to appear. Adding up member activity per household is the main cost on the server. Possible next steps are Platform Cache and merging the KPI and queue calls.

---

## 9. Setup

1. **Deploy:**
   - the `AdvisorCockpitService` and `AdvisorCockpitSummaryService` classes and their test classes
   - all `advisorCockpit360` and `cockpit*` LWC bundles
   - the flows `Household_AI_Summary_Data` and `Household_AI_Summary_Generate`
   - the prompt template `Household_AI_Summary`
   - the permission sets `Advisor_Cockpit_User` and `Advisor_Cockpit_Manager`
   - the custom permission `Advisor_Cockpit_View_Any_Advisor`
   - the field `Account.Next_Portfolio_Review_Date__c`
2. **Assign** `Advisor_Cockpit_User` to every advisor, `Advisor_Cockpit_Manager` to team leads, and Prompt Template User to anyone using the AI briefing.
3. **Place** the **Advisor 360 Cockpit** component on an App or Home page in Lightning App Builder, and activate the page.
4. **Check** that both flows are active and the prompt template is published.

---

## 10. Testing and known limitations

- **Front end:** 231 Jest tests across 16 cockpit suites. ESLint and Prettier are clean.
- **Apex:** the tests are written and deploy, but **they can't run in fulltest**. Any test that inserts an Account stalls on the org's Account automation. Run them in a scratch org, or add a real trigger bypass to the org's Account handlers. The server logic has been checked by hand against real records.
- **Sandbox data:** activity in fulltest mostly stops about a year ago, so most households look overdue. Judge the cockpit on the order of the lists, not on the overdue count.
- **Known gaps:**
  - Team scope widens households only, not prospects or pipeline.
  - Most households have no assets recorded.
  - The household list's opportunity count can be lower than the panel's, because it counts only opportunities linked directly to the household.
  - The **Open** confirmation appears every time. Opening records as console sub-tabs depends on which app advisors use.
  - The old `cockpitRankedTable` component is still in fulltest. Nothing uses it, and a delete deploy can remove it.

---

## 11. Change history

| Slice | What it added |
|---|---|
| 0–1 | Discovery; first KPIs; member activity added up to the household; `Advisor_Cockpit_User` |
| 2–4 | Board, search, view as another advisor, record detail panel, navigation confirmation |
| 5–8 | Redesign; This week queue; first write (log touchpoint); decluttering |
| 9–11 | Account-based Follow up list, task editing, account details, faster loading |
| Review | Correctness fixes, keyboard access, Save & next, locale-aware formatting |
| 12–13 | Household 360; Households table removed; What to do next |
| 14 | AI household briefing (flow → prompt template → prompt flow), collapsible |
| 15 | Due-date and meeting edits, New task dialog, required "Linked to" |
| 16 | Household 360 in the standard Salesforce look: three framed sections, soft headers, "View all" limits, framed household list, text fixes |
| 17 | The rest of the cockpit in the same look: This week, Follow up, side panel, Board, KPI strip and SLDS-layout dialogs; all colours now design tokens |
