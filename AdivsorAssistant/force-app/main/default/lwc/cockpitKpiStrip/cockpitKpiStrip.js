import { LightningElement, api } from "lwc";
import { fmtMoney } from "c/cockpitFormat";

// All user-facing text in named constants so slice 7 can lift it into Custom Labels
// mechanically — the repo has no labels/ directory yet. Help text is in advisor language,
// not field API names (it used to read "Sum of FF_AllAssetsTotalHH__c").
const LABELS = {
  bookValue: "Book value",
  pipeline: "Open pipeline",
  overdueTasks: "Tasks overdue",
  pastClose: "Mandates past close",
  thisQuarter: "Contacted this quarter",
  households: "Households",
  bookValueHelp: "Total assets across the households in scope",
  pipelineHelp: "Total value of your open opportunities",
  overdueTasksHelp: "Open tasks whose due date has passed",
  pastCloseHelp: "Open opportunities past their close date",
  thisQuarterHelp: "Households you have logged contact with in the last 90 days"
};

/**
 * KPI cards. Read-only: filtering lives in one place now, the list's own bar.
 *
 * Every figure here varies. The strip used to lead with "Overdue contacts", which reads
 * 249 of 250 in this org — a number that never moves is decoration, not information.
 * "Contacted this quarter" is shown as a fraction for the same reason: 1 on its own
 * looks like an achievement, 1 / 242 does not.
 */
export default class CockpitKpiStrip extends LightningElement {
  @api kpis;
  @api loading = false;
  /** One quiet line instead of five cards, where a headline already does that job. */
  @api compact = false;

  get labels() {
    return LABELS;
  }

  get stripClass() {
    return this.compact ? "c360-kpis c360-kpis_compact" : "c360-kpis";
  }

  /** The compact line carries only the figures a headline does not already state. */
  get compactCards() {
    return this.cards.filter((c) =>
      ["bookValue", "pipeline", "overdueTasks"].includes(c.key)
    );
  }

  get shownCards() {
    return this.compact ? this.compactCards : this.cards;
  }

  get cards() {
    const k = this.kpis || {};
    const households = k.householdCount ?? 0;
    const recent = k.contactedThisQuarter ?? 0;
    return [
      {
        key: "bookValue",
        label: LABELS.bookValue,
        value: fmtMoney(k.bookValue || 0),
        accent: "c360-kpi_blue",
        help: LABELS.bookValueHelp
      },
      {
        key: "pipeline",
        label: LABELS.pipeline,
        value: fmtMoney(k.openPipeline || 0),
        accent: "c360-kpi_green",
        help: LABELS.pipelineHelp
      },
      {
        key: "overdueTasks",
        label: LABELS.overdueTasks,
        value: String(k.overdueTasks ?? 0),
        accent: "c360-kpi_amber",
        help: LABELS.overdueTasksHelp
      },
      {
        key: "pastClose",
        label: LABELS.pastClose,
        value: String(k.mandatesPastClose ?? 0),
        accent: "c360-kpi_red",
        help: LABELS.pastCloseHelp
      },
      {
        key: "thisQuarter",
        // Shown as a fraction on purpose: "1" alone reads like a win.
        label: LABELS.thisQuarter,
        value: `${recent} / ${households}`,
        accent: "c360-kpi_teal",
        help: LABELS.thisQuarterHelp
      }
    ].map((c) => ({ ...c, cssClass: `c360-kpi ${c.accent}` }));
  }
}
