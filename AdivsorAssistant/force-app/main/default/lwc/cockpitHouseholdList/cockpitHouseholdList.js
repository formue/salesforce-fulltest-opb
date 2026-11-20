import { LightningElement, api } from "lwc";
import { contactHealth, fmtMoney, fmtRelativeDays } from "c/cockpitFormat";

const LABELS = {
  title: "Households",
  filter: "Filter households",
  filterPlaceholder: "Filter by name…",
  cohortLegend: "Time since last contact",
  sorted: "Longest without contact first",
  loading: "Loading households",
  empty: "No households in scope",
  noMatch: "No household matches this filter",
  all: "Any time since contact",
  never: "Never contacted",
  showing: "Showing {0} of {1}",
  count: "{0} households",
  one: "1 household"
};

const COHORTS = [
  { key: "never", label: "Never contacted" },
  { key: "over2y", label: "Over 2 years" },
  { key: "y1to2", label: "1–2 years" },
  { key: "m6to12", label: "6–12 months" },
  { key: "recent", label: "Recent" }
];

const SKELETON = [1, 2, 3, 4, 5, 6];

/**
 * The left-hand list of the Household 360 view: pick a household, see it on the right.
 *
 * Presentational. It filters client-side by name and by recency cohort, because the
 * list is already loaded and narrowing it should be instant — a server round trip per
 * keystroke is what made the old search cost seconds of Apex. It owns no selection
 * state: it raises `householdselect` and the container decides.
 *
 * Standard Salesforce look: a lightning-card, a search box and one dropdown, and per row
 * the name, a quiet status badge and one line of detail.
 */
export default class CockpitHouseholdList extends LightningElement {
  @api list;
  @api loading = false;
  @api error;
  @api selectedId;

  filterText = "";
  cohort = "";

  get labels() {
    return LABELS;
  }

  get skeleton() {
    return SKELETON;
  }

  get allRows() {
    return this.list?.rows || [];
  }

  /** Cohorts count what is loaded, so an option never promises rows it cannot show. */
  get cohortOptions() {
    const counts = {};
    for (const r of this.allRows) {
      const key = r.cohort || "recent";
      counts[key] = (counts[key] || 0) + 1;
    }
    const all = {
      value: "",
      label: `${LABELS.all} (${this.allRows.length})`
    };
    const rest = COHORTS.filter((c) => counts[c.key]).map((c) => ({
      value: c.key,
      label: `${c.label} (${counts[c.key]})`
    }));
    return [all, ...rest];
  }

  get sortedText() {
    const n = this.allRows.length;
    const count = n === 1 ? LABELS.one : LABELS.count.replace("{0}", n);
    return n ? `${count} · ${LABELS.sorted}` : LABELS.sorted;
  }

  get rows() {
    const needle = this.filterText.trim().toLowerCase();
    return this.allRows
      .filter((r) => !this.cohort || (r.cohort || "recent") === this.cohort)
      .filter((r) => !needle || (r.name || "").toLowerCase().includes(needle))
      .map((r) => {
        const selected = r.id === this.selectedId;
        const never = r.attentionDays === null || r.attentionDays === undefined;
        const health = contactHealth(never ? "never" : r.attentionVariant);
        return {
          id: r.id,
          name: r.name,
          valueText: fmtMoney(r.value),
          metaText: [r.subtitle, r.badge].filter(Boolean).join(" · "),
          attentionText: never
            ? LABELS.never
            : fmtRelativeDays(r.attentionDays),
          attentionTitle: r.attentionLabel,
          statusIcon: health.icon,
          statusVariant: health.variant,
          ariaCurrent: selected ? "true" : "false",
          cssClass: selected
            ? "c360-hl-row c360-hl-row_selected"
            : "c360-hl-row"
        };
      });
  }

  get hasRows() {
    return this.rows.length > 0;
  }

  /** First load only: once rows exist, a refresh dims them instead (container's job). */
  get showSkeleton() {
    return this.loading && this.allRows.length === 0;
  }

  get showEmpty() {
    return !this.loading && !this.error && this.allRows.length === 0;
  }

  get showNoMatch() {
    return this.allRows.length > 0 && !this.hasRows;
  }

  get showingText() {
    const shown = this.list?.shown;
    const total = this.list?.householdCount;
    if (!shown || !total || shown >= total) {
      return "";
    }
    return LABELS.showing
      .replace("{0}", String(shown))
      .replace("{1}", String(total));
  }

  handleFilter(event) {
    this.filterText = event.target.value || "";
  }

  handleCohort(event) {
    this.cohort = event.detail.value || "";
  }

  handleSelect(event) {
    const id = event.currentTarget.dataset.id;
    this.dispatchEvent(new CustomEvent("householdselect", { detail: { id } }));
  }
}
