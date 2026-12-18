import { LightningElement, api } from "lwc";
import {
  contactHealth,
  fmtCount,
  fmtMoney,
  isModifiedClick,
  recordKind,
  stageInfo
} from "c/cockpitFormat";

const LABELS = {
  title: "Pipeline",
  loading: "Loading the pipeline",
  error: "The pipeline could not be loaded",
  empty: "No open opportunities in this scope",
  emptyBody: "Deals you own or are on the team of appear here, by stage.",
  summary: "{0} open opportunities · {1} · weighted {3} · {2} stages",
  summaryOne: "{0} open opportunities · {1} · weighted {3} · 1 stage",
  weighted: "· weighted {0}",
  weightedHelp:
    "Amount × probability: what the stage is worth if deals close at their odds",
  capped: "Showing the {0} largest of {1} open opportunities",
  stageTotal: "{0} in this stage",
  noAccount: "No customer linked",
  noClose: "No close date",
  closesToday: "Closes today",
  closesIn: "Closes in {0} days",
  overdueClose: "{0} days overdue",
  columns: "Opportunities by stage"
};

/**
 * Open opportunities in one column per stage — the one view nothing else in the cockpit
 * gives: where the deals are, and how much sits in each stage.
 *
 * Replaces the Board, whose three columns repeated Follow up and Household 360. Columns
 * come from Apex already in the org's stage order, holding only stages with deals.
 * Every column and card is in the opportunity colour (green in every tab).
 *
 * Presentational: clicking a card selects it into the side panel beside the columns; the
 * container owns the data and the selection. Moving a stage stays in the side panel and
 * Household 360 — there is no drag and drop here.
 */
export default class CockpitPipeline extends LightningElement {
  /** Stage columns and cards from `getPipeline`. */
  @api pipeline;
  /** True until the first result arrives; shows placeholder rows. */
  @api loading = false;
  /** A load error to show instead of the columns. */
  @api error;
  /** The deal open in the side panel, marked on its card. */
  @api selectedId;

  get labels() {
    return LABELS;
  }

  get kind() {
    return recordKind("mandate");
  }

  get hasError() {
    return !!this.error;
  }

  get stages() {
    return this.pipeline?.stages || [];
  }

  // A refresh keeps the old columns on screen (the container dims them), so only a first
  // load shows the spinner.
  get showSpinner() {
    return this.loading && !this.pipeline;
  }

  get showEmpty() {
    return !this.showSpinner && !this.error && this.stages.length === 0;
  }

  get showColumns() {
    return !this.showSpinner && !this.error && this.stages.length > 0;
  }

  get hasTotal() {
    return this.pipeline?.total !== null && this.pipeline?.total !== undefined;
  }

  get totalText() {
    return fmtCount(this.pipeline?.total);
  }

  get summaryText() {
    const p = this.pipeline;
    if (!p) {
      return "";
    }
    const n = this.stages.length;
    // The totals cover every open deal in scope, not just the cards on screen.
    return (n === 1 ? LABELS.summaryOne : LABELS.summary)
      .replace("{0}", fmtCount(p.total ?? p.shown ?? 0))
      .replace("{1}", fmtMoney(p.totalAmount || 0))
      .replace("{3}", fmtMoney(p.weightedAmount || 0))
      .replace("{2}", String(n));
  }

  get cappedText() {
    const p = this.pipeline;
    if (!p || !p.total || !p.shown || p.shown >= p.total) {
      return "";
    }
    return LABELS.capped
      .replace("{0}", fmtCount(p.shown))
      .replace("{1}", fmtCount(p.total));
  }

  get columns() {
    return this.stages.map((s) => ({
      key: s.key || "none",
      label: s.label,
      countText: fmtCount(s.count),
      amountText: fmtMoney(s.amount || 0),
      weightedText:
        s.weightedAmount === null || s.weightedAmount === undefined
          ? ""
          : LABELS.weighted.replace("{0}", fmtMoney(s.weightedAmount)),
      countLabel: LABELS.stageTotal.replace("{0}", fmtCount(s.count)),
      cards: (s.cards || []).map((c) => this.card(c))
    }));
  }

  card(c) {
    const late =
      c.daysToClose !== null &&
      c.daysToClose !== undefined &&
      c.daysToClose < 0;
    const selected = c.id === this.selectedId;
    // The column already names the stage, so the card keeps only its probability bar and
    // the time in stage — the parts of the stage line that differ card to card.
    const stage = stageInfo(c.stage, c.probability, c.daysInStage);
    return {
      key: c.id,
      id: c.id,
      url: c.url,
      title: c.name,
      sub: c.accountName || LABELS.noAccount,
      // A deal with no amount shows none, not "0 kr"; stage totals still count it.
      valueText: c.amount ? fmtMoney(c.amount) : "",
      health: contactHealth(late ? "critical" : "ok"),
      statusText: closeTextFor(c),
      stage,
      relation: c.relation,
      relationLabel: c.relationLabel,
      ariaCurrent: selected ? "true" : "false",
      rowClass: selected ? "c360-pl-row c360-pl-row_selected" : "c360-pl-row"
    };
  }

  /**
   * A plain click selects the deal into the side panel. A modified click is left to the
   * browser, so the card still opens the record in a new tab like any link.
   */
  handleCardClick(event) {
    if (isModifiedClick(event)) {
      return;
    }
    event.preventDefault();
    const { id, reason } = event.currentTarget.dataset;
    this.dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "mandate", id, reason }
      })
    );
  }
}

function closeTextFor(c) {
  if (c.daysToClose === null || c.daysToClose === undefined) {
    return LABELS.noClose;
  }
  if (c.daysToClose === 0) {
    return LABELS.closesToday;
  }
  return c.daysToClose < 0
    ? LABELS.overdueClose.replace("{0}", String(Math.abs(c.daysToClose)))
    : LABELS.closesIn.replace("{0}", String(c.daysToClose));
}
