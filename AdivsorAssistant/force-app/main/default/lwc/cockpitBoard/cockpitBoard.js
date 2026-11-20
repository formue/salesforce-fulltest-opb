import { LightningElement, api } from "lwc";
import { fmtMoney, initialsOf, isModifiedClick } from "c/cockpitFormat";

const LABELS = {
  prospects: "Prospects",
  households: "Households",
  mandates: "Open mandates",
  prospectsHint: "Leads you own that have not been converted",
  householdsHint: "Worst contact recency first",
  mandatesHint: "Open opportunities, soonest close first",
  emptyProspects: "No prospects",
  emptyHouseholds: "No households in scope",
  emptyMandates: "No open mandates",
  noMatch:
    "No match in the {0} loaded — refine the column or open the list view",
  noMatchAll: "Nothing matches your search",
  never: "Never contacted",
  noClose: "No close date",
  noAccount: "No client linked",
  capped: "Showing {0} of {1}",
  overdueBy: "{0} days since contact",
  daysOld: "{0} days old",
  closesIn: "Closes in {0} days",
  overdueClose: "{0} days overdue",
  closesToday: "Closes today"
};

const PROSPECT_STATUS_LABEL = {
  never: "No activity logged",
  critical: "Stale",
  overdue: "Ageing",
  ok: "Active"
};

const STATUS_LABEL = {
  never: "Never",
  critical: "Critical",
  overdue: "Overdue",
  ok: "Recent"
};

/**
 * Three-column lifecycle board: prospects, households, mandates. Presentational — the
 * container owns the data, the search term and the filter; this renders what it is given.
 */
export default class CockpitBoard extends LightningElement {
  @api board;
  @api loading = false;
  @api error;
  @api searchTerm = "";
  @api activeFilter = "";

  get labels() {
    return LABELS;
  }

  get hasError() {
    return !!this.error;
  }

  // Guard on the data itself, not just the loading flag: a wire can settle with no
  // payload, and the template must never dereference an absent board.
  get showColumns() {
    return !this.loading && !this.error && !!this.board;
  }

  get prospectTotal() {
    return this.board?.prospectTotal ?? 0;
  }

  get householdTotal() {
    return this.board?.householdTotal ?? 0;
  }

  get mandateTotal() {
    return this.board?.mandateTotal ?? 0;
  }

  matches(haystack) {
    const term = (this.searchTerm || "").trim().toLowerCase();
    if (!term) {
      return true;
    }
    return (haystack || "").toLowerCase().includes(term);
  }

  passesFilter(status) {
    if (this.activeFilter === "overdue") {
      return (
        status === "overdue" || status === "critical" || status === "never"
      );
    }
    if (this.activeFilter === "never") {
      return status === "never";
    }
    return true;
  }

  get households() {
    const rows = (this.board?.households || [])
      .filter((r) => this.matches(r.name))
      .filter((r) => this.passesFilter(r.status));
    return rows.map((r) => ({
      ...r,
      key: r.householdId,
      statusLabel: STATUS_LABEL[r.status] || r.status,
      statusClass: `slds-badge c360-chip c360-chip_${r.status}`,
      recencyText: r.lastContact
        ? LABELS.overdueBy.replace("{0}", String(r.daysSinceContact))
        : LABELS.never,
      mandateText:
        r.mandateCount > 0
          ? `${r.mandateCount} · ${fmtMoney(r.mandateValue)}`
          : null,
      initials: initialsOf(r.name)
    }));
  }

  get prospects() {
    // The overdue/never filters count households, so applying them here would make a
    // card reading "18" filter a column of thousands. Search only, like mandates.
    const rows = (this.board?.prospects || []).filter((r) =>
      this.matches(`${r.name} ${r.company || ""}`)
    );
    return rows.map((r) => ({
      ...r,
      key: r.id,
      statusClass: `slds-badge c360-chip c360-chip_${r.contactStatus}`,
      statusLabel: PROSPECT_STATUS_LABEL[r.contactStatus] || r.contactStatus,
      ageText: LABELS.daysOld.replace("{0}", String(r.daysOld ?? 0)),
      isHot: r.rating === "Hot",
      initials: initialsOf(r.name)
    }));
  }

  get mandates() {
    // The overdue/never filters describe contact recency, which a mandate has no notion
    // of, so mandates are filtered by search only rather than silently emptied.
    const rows = (this.board?.mandates || []).filter((r) =>
      this.matches(`${r.name} ${r.accountName || ""}`)
    );
    return rows.map((r) => ({
      ...r,
      key: r.id,
      amountText: fmtMoney(r.amount),
      closeText: closeTextFor(r),
      closeClass:
        r.daysToClose !== null && r.daysToClose < 0
          ? "slds-badge c360-chip c360-chip_critical"
          : "slds-badge c360-chip c360-chip_ok",
      hasAccount: !!r.accountUrl
    }));
  }

  /**
   * Plain click opens the record in the focus panel; ctrl/cmd/shift/middle-click is left
   * to the browser so the cards keep working as links.
   */
  handleCardClick(event) {
    if (isModifiedClick(event)) {
      return;
    }
    event.preventDefault();
    this.dispatchEvent(
      new CustomEvent("recordselect", {
        detail: {
          type: event.currentTarget.dataset.type,
          id: event.currentTarget.dataset.id
        }
      })
    );
  }

  get householdCapped() {
    return cappedText(this.board?.householdTotal, this.board?.households);
  }

  get prospectCapped() {
    return cappedText(this.board?.prospectTotal, this.board?.prospects);
  }

  get mandateCapped() {
    return cappedText(this.board?.mandateTotal, this.board?.mandates);
  }

  get householdEmpty() {
    return emptyFor(
      this.households,
      this.board?.households,
      LABELS.emptyHouseholds,
      this.board?.householdTotal
    );
  }

  get prospectEmpty() {
    return emptyFor(
      this.prospects,
      this.board?.prospects,
      LABELS.emptyProspects,
      this.board?.prospectTotal
    );
  }

  get mandateEmpty() {
    return emptyFor(this.mandates, this.board?.mandates, LABELS.emptyMandates);
  }
}

function closeTextFor(r) {
  if (r.daysToClose === null || r.daysToClose === undefined) {
    return LABELS.noClose;
  }
  if (r.daysToClose === 0) {
    return LABELS.closesToday;
  }
  return r.daysToClose < 0
    ? LABELS.overdueClose.replace("{0}", String(Math.abs(r.daysToClose)))
    : LABELS.closesIn.replace("{0}", String(r.daysToClose));
}

function cappedText(total, loaded) {
  if (!total || !loaded || total <= loaded.length) {
    return "";
  }
  return LABELS.capped
    .replace("{0}", String(loaded.length))
    .replace("{1}", String(total));
}

/**
 * Distinguish "nothing here" from "nothing matched". Search runs client-side over the
 * rows actually loaded, so when a column is capped the no-match message must say so —
 * otherwise it confidently denies the existence of a client that is simply not loaded.
 */
function emptyFor(visible, all, emptyLabel, total) {
  if (visible.length > 0) {
    return "";
  }
  if (!all || all.length === 0) {
    return emptyLabel;
  }
  return total && total > all.length
    ? LABELS.noMatch.replace("{0}", String(all.length))
    : LABELS.noMatchAll;
}
