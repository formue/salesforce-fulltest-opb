# Agentforce AML Intelligence — analyst guide

Reference for the `amlIntelligenceTabs` Lightning web component (Flow screen).

This content used to live inside the component as a collapsible "User Guide"
strip, roughly 700 lines of the template. It was moved here so the screen shows
the analysis rather than its own documentation. Two things in it are genuinely
not discoverable from the UI — **text selection pops the Flag/Pin buttons**, and
**what the tab colours mean** — so keep those sections current if the component
changes.

## How to use

1. **Generate** — click "Run All", or run an individual section from its tab.
2. **Review & annotate** — read the results, add notes, pin key findings, flag
   concerns.
3. **Act** — save the analysis, draft a case, or override the risk score.

Save and Draft Case stay locked until every configured section has completed.

## Tab states

| Colour | State          | Meaning                       |
| ------ | -------------- | ----------------------------- |
| Green  | Complete       | Analysis has been generated   |
| Orange | Running        | AI is processing this section |
| Grey   | Pending / Idle | Waiting, or not yet started   |

An amber dot on a completed tab means it has content you have not reviewed yet.

## Text selection

Selecting text anywhere in a result pops a small floating toolbar:

- **Flag** — adds the selected text to the case cart, for inclusion in AML case
  drafts. Manage flags from the Flags panel (remove individually or clear all).
- **Pin** — bookmarks the selection as a key finding. Review all pins in the
  Pins panel.

Only one context panel (Pins, Flags, Audit Log) is open at a time.

## Features

### AI analysis

- **Multi-tab analysis** — five independent sections: Core Snapshot, Recent
  Activity, Financial Profile, Transactions, Risk Summary. Run individually or
  as a batch.
- **Pro Mode (multi-pass)** — self-consistency validation with a configurable
  number of passes per section and consensus-judge synthesis.
- **Analysis chat** — ask questions about the generated analysis; the AI uses
  all tab results as context.

### Review & annotate

- **Analyst notes** — private notes per tab, saved with the analysis for the
  audit trail.
- **Pin key findings** — bookmark important text from any tab.
- **Flag to case** — flag concerning text for AML case drafts.
- **Collapsible sections** — AI output is parsed into expandable sections;
  expand or collapse them individually or all at once.

### Data & compliance

- **Save / update analysis** — save all results, notes, pins and flags to an
  AML Analyzer record. Create a new record or update an existing one.
- **Load previous analysis** — pick a saved analysis from the dropdown to review
  without re-running the AI.
- **Risk score override** — manually adjust the AI risk score; a justification
  is mandatory and is recorded.
- **Session audit log** — every analyst action is logged with a timestamp and
  included in the save payload.

### Comparison & orientation

- **Side-by-side view** — compare two tabs at once in selectable panels.
- **Tab dependencies** — Risk Summary lists the tabs it depends on and their
  completion status, so an empty Risk tab explains itself.
- **Review checklist** — tracks which tabs you actually reviewed (3+ seconds on
  the tab) and warns before saving if any are unreviewed.
- **Generation timestamps** — each tab shows when it was last generated, so
  fresh and stale results are distinguishable.
- **Completion sound** — plays when all tabs finish; toggle it in the toolbar.

## Risk score thresholds

The score runs 0–100, where 0 is critical risk and 100 is standard validation.
Click the gauge for the full scorecard:

- 🔴 **0–39 Critical** — manual check mandatory
- 🟡 **40–69 Moderate** — enhanced diligence required
- 🟢 **70–100 Standard validation**

Deductions come from identity data, behavioural risk, ledger movements, asset
risk and source-of-wealth evidence.
