import { LightningElement, api } from "lwc";
import {
  fmtMoney,
  fmtRelativeDays,
  initialsOf,
  isModifiedClick
} from "c/cockpitFormat";

const LABELS = {
  title: "Follow up",
  all: "All",
  people: "People",
  businesses: "Businesses",
  leads: "Leads",
  opps: "Opps",
  sorted: "Stalest first, most valuable first within each",
  cohortLegend: "Last contact",
  allCohorts: "Any",
  loading: "Loading records",
  empty: "Nothing in scope yet",
  noMatch: "No match — try a different search",
  error: "The list could not be loaded",
  capped: "Showing {0} of {1}",
  filters: "Record type"
};

const COHORT_LABEL = {
  never: "Never",
  over2y: "Over 2y",
  y1to2: "1–2y",
  m6to12: "6–12m",
  recent: "Recent"
};

const AVATAR = {
  household: "c360-avatar c360-avatar_sm c360-avatar_household",
  person: "c360-avatar c360-avatar_sm c360-avatar_person",
  business: "c360-avatar c360-avatar_sm c360-avatar_business",
  prospect: "c360-avatar c360-avatar_sm c360-avatar_lead",
  mandate: "c360-avatar c360-avatar_sm c360-avatar_mandate"
};

/**
 * One ranked list across households, leads and opportunities.
 *
 * The ordering comes from Apex, where "needs attention" is reduced to a single
 * comparable number per type; this component only renders it. The type chips filter the
 * list but always show every type's count, so an advisor can see what switching reveals.
 */
export default class CockpitUnifiedList extends LightningElement {
  @api list;
  @api loading = false;
  @api error;
  @api selectedId;
  @api typeFilter = "";
  @api cohortFilter = "";
  @api searchTerm = "";

  get labels() {
    return LABELS;
  }

  get chips() {
    const l = this.list || {};
    const defs = [
      { key: "", label: LABELS.all, count: l.totalCount },
      { key: "person", label: LABELS.people, count: l.personCount },
      { key: "business", label: LABELS.businesses, count: l.businessCount },
      { key: "prospect", label: LABELS.leads, count: l.prospectCount },
      { key: "mandate", label: LABELS.opps, count: l.mandateCount }
    ];
    return defs.map((d) => ({
      ...d,
      hasCount: d.count !== null && d.count !== undefined,
      isActive: d.key === this.typeFilter,
      cssClass:
        d.key === this.typeFilter
          ? "c360-chipbtn c360-chipbtn_active"
          : "c360-chipbtn"
    }));
  }

  /**
   * The cohort bar is the main way into the book. "Overdue" was true of 249 of 250
   * households, so it told an advisor nothing; the spread across these five tells them
   * where to start.
   */
  get cohortChips() {
    const counts = this.list?.cohorts || [];
    const total = counts.reduce((n, c) => n + (c.count || 0), 0);
    const any = {
      key: "",
      label: LABELS.allCohorts,
      count: total,
      isActive: !this.cohortFilter,
      cssClass: !this.cohortFilter
        ? "c360-cohort c360-cohort_active"
        : "c360-cohort"
    };
    return [any].concat(
      counts.map((c) => ({
        key: c.key,
        label: COHORT_LABEL[c.key] || c.key,
        count: c.count,
        isActive: c.key === this.cohortFilter,
        isEmpty: !c.count,
        cssClass:
          c.key === this.cohortFilter
            ? `c360-cohort c360-cohort_active c360-cohort_${c.key}`
            : `c360-cohort c360-cohort_${c.key}`
      }))
    );
  }

  get rows() {
    return (this.list?.rows || []).map((r) => ({
      ...r,
      key: r.id,
      initials:
        r.recordType === "mandate"
          ? "★"
          : r.recordType === "business"
            ? "▦"
            : initialsOf(r.name),
      avatarClass: AVATAR[r.recordType] || AVATAR.household,
      amountText: fmtMoney(r.amount),
      hasAmount: r.amount !== null && r.amount !== undefined,
      hasBadge: !!r.badge,
      attentionClass: `slds-badge c360-tag c360-tag_${r.attentionVariant || "ok"}`,
      // Relative to read, exact on hover: "almost 2 years ago" scans, "686 d" does not.
      attentionText: fmtRelativeDays(r.attentionDays) || r.attentionLabel,
      attentionTitle: r.attentionLabel,
      isSelected: r.id === this.selectedId,
      ariaCurrent: r.id === this.selectedId ? "true" : "false",
      cssClass:
        r.id === this.selectedId ? "c360-item c360-item_selected" : "c360-item"
    }));
  }

  get hasRows() {
    return this.rows.length > 0;
  }

  get showEmpty() {
    return !this.loading && !this.error && !this.hasRows;
  }

  get emptyText() {
    return this.searchTerm ? LABELS.noMatch : LABELS.empty;
  }

  get cappedText() {
    const shown = this.list?.shown;
    if (!shown) {
      return "";
    }
    // Compare against the count for whatever is actually being listed. Suppressing this
    // under a filter or a search hid the cap in the two cases most likely to mislead:
    // 500 of 3,658 leads looked like the whole book.
    const l = this.list || {};
    // Count for whatever this filter actually lists. Households left this list when they
    // became their own view, so that branch only ever matched the fallback and showed
    // "300 of 981" with all 300 people already on screen.
    const byFilter = {
      person: l.personCount,
      business: l.businessCount,
      prospect: l.prospectCount,
      mandate: l.mandateCount
    };
    const scoped = byFilter[this.typeFilter] ?? l.totalCount;
    if (!scoped || shown >= scoped) {
      return "";
    }
    return LABELS.capped
      .replace("{0}", String(shown))
      .replace("{1}", String(scoped));
  }

  handleFilter(event) {
    this.dispatchEvent(
      new CustomEvent("typefilter", {
        detail: { typeFilter: event.currentTarget.dataset.key }
      })
    );
  }

  handleCohort(event) {
    this.dispatchEvent(
      new CustomEvent("cohortfilter", {
        detail: { cohortFilter: event.currentTarget.dataset.key }
      })
    );
  }

  /**
   * Plain click selects into the panel. A modified click is left alone so the row still
   * behaves as a link — that path bypasses the navigation prompt by design, because the
   * advisor has explicitly asked for a new tab and never leaves the cockpit.
   */
  handleSelect(event) {
    if (isModifiedClick(event)) {
      return;
    }
    event.preventDefault();
    const row = event.currentTarget.dataset;
    this.dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: row.type, id: row.id }
      })
    );
  }
}
