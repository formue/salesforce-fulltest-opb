import { LightningElement, api } from "lwc";
import { DASH, fmtMoney, toneClass } from "c/cockpitFormat";

// All user-facing text in named constants so it can be lifted into Custom Labels
// mechanically. Help text is in advisor language, not field API names.
const LABELS = {
  legend: "Key figures for the book on screen",
  bookValue: "Book value",
  pipeline: "Open pipeline",
  overdueTasks: "Tasks overdue",
  pastClose: "Opportunities past close",
  thisQuarter: "Contacted (3 months)",
  bookValueHelp: "Total assets across the households in scope",
  pipelineHelp: "Total value of the open opportunities in scope",
  overdueTasksHelp: "Open tasks assigned to you whose due date has passed",
  pastCloseHelp: "Open opportunities in scope past their close date",
  thisQuarterHelp:
    "Households with a call, event or email in the last 90 days, on the household or any member. Plain tasks do not count. The line below splits it by type; a household with both a call and an event counts under each.",
  split: "Calls {0} · Events {1} · Emails {2}",
  splitLabel: "{0} called, {1} met, {2} emailed",
  about: "About these figures",
  hideAbout: "Hide what these figures mean"
};

const fill = (template, ...values) =>
  values.reduce((t, v, i) => t.replace(`{${i}}`, String(v ?? 0)), template);

/**
 * The book's five key figures, the same on every tab.
 *
 * There used to be two modes — five large cards on Follow up and the Board, one quiet
 * line of three on This week and Household 360 — so the top of the page changed every
 * time the advisor switched tabs. Now there is one band, in the page header.
 *
 * Read-only: filtering lives in one place, the list's own controls. Every figure varies;
 * "Contacted this quarter" is a fraction because "1" alone reads like a win.
 */
export default class CockpitKpiStrip extends LightningElement {
  /** The book figures from `getKpis`. */
  @api kpis;
  /** True while the figures load; the tiles show "—" and keep their size. */
  @api loading = false;
  aboutOpen = false;

  get aboutText() {
    return this.aboutOpen ? LABELS.hideAbout : LABELS.about;
  }

  get aboutExpanded() {
    return this.aboutOpen ? "true" : "false";
  }

  toggleAbout() {
    this.aboutOpen = !this.aboutOpen;
  }

  get labels() {
    return LABELS;
  }

  /** Placeholders until the first figures arrive; a refresh dims instead (container). */
  get busy() {
    return this.loading && !this.kpis ? "true" : "false";
  }

  get cards() {
    const k = this.kpis;
    const show = (fn) => (k ? fn(k) : DASH);
    return [
      {
        key: "bookValue",
        label: LABELS.bookValue,
        value: show((v) => fmtMoney(v.bookValue || 0)),
        // Each bar takes the colour of the record type it counts, as in every tab.
        type: "household",
        help: LABELS.bookValueHelp
      },
      {
        key: "pipeline",
        label: LABELS.pipeline,
        value: show((v) => fmtMoney(v.openPipeline || 0)),
        type: "mandate",
        help: LABELS.pipelineHelp
      },
      {
        key: "overdueTasks",
        label: LABELS.overdueTasks,
        value: show((v) => String(v.overdueTasks ?? 0)),
        type: "task",
        help: LABELS.overdueTasksHelp
      },
      {
        key: "pastClose",
        label: LABELS.pastClose,
        value: show((v) => String(v.mandatesPastClose ?? 0)),
        type: "mandate",
        help: LABELS.pastCloseHelp
      },
      {
        key: "thisQuarter",
        label: LABELS.thisQuarter,
        value: show(
          (v) => `${v.contactedThisQuarter ?? 0} / ${v.householdCount ?? 0}`
        ),
        type: "household",
        help: LABELS.thisQuarterHelp,
        // How the contact was made: the total alone hides a book that is only emailed.
        detail:
          k && typeof k.calledThisQuarter === "number"
            ? fill(
                LABELS.split,
                k.calledThisQuarter,
                k.metThisQuarter,
                k.emailedThisQuarter
              )
            : "",
        detailLabel:
          k && typeof k.calledThisQuarter === "number"
            ? fill(
                LABELS.splitLabel,
                k.calledThisQuarter,
                k.metThisQuarter,
                k.emailedThisQuarter
              )
            : ""
      }
    ].map((c) => ({ ...c, cssClass: `c360-kpi ${toneClass(c.type)}` }));
  }
}
