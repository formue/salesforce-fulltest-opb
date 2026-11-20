import { LightningElement, api } from "lwc";
import { fmtMoney, fmtRelativeDays, fmtRelativeDue } from "c/cockpitFormat";

const LABELS = {
  greeting: "{0} things need you this week",
  greetingNamed: "{0}, {1}: {2} things need you this week",
  morning: "Good morning",
  afternoon: "Good afternoon",
  evening: "Good evening",
  progress: "Logged this week",
  progressOf: "{0} of {1} dealt with",
  sub: "Leads, households and opportunities ranked by money at risk, in one queue",
  loading: "Loading your week",
  error: "The queue could not be loaded",
  clear: "Nothing needs you this week",
  clearHelp:
    "No mandates past close, no uncontacted households, no overdue tasks in this scope.",
  open: "Open",
  all: "All"
};

const TYPE_CLASS = {
  mandate: "slds-badge c360-tag c360-tag_mandate",
  household: "slds-badge c360-tag c360-tag_household",
  prospect: "slds-badge c360-tag c360-tag_lead",
  task: "slds-badge c360-tag c360-tag_task"
};

/**
 * Soft header tints for the group cards, the same palette as the Household 360 sections.
 * Groups are keyed by their display title, so the tint follows position, not wording.
 */
const GROUP_TONES = ["blue", "green", "purple", "orange"];

/**
 * A finite week's work, grouped by why each item is here.
 *
 * The ranked list answers "who is most neglected" — in this org that is everyone, so it
 * never becomes something a person can finish. This answers "what do I do now".
 */
export default class CockpitWorkQueue extends LightningElement {
  @api queue;
  @api loading = false;
  @api error;
  @api selectedId;
  @api activeGroup = "";
  /** Whose week this is, so the queue greets a person rather than a role. */
  @api advisorName;

  get labels() {
    return LABELS;
  }

  get headline() {
    const total = String(this.queue?.total ?? 0);
    const first = (this.advisorName || "").trim().split(/\s+/)[0];
    if (!first) {
      return LABELS.greeting.replace("{0}", total);
    }
    const hour = new Date().getHours();
    const part =
      hour < 12
        ? LABELS.morning
        : hour < 18
          ? LABELS.afternoon
          : LABELS.evening;
    return LABELS.greetingNamed
      .replace("{0}", part)
      .replace("{1}", first)
      .replace("{2}", total);
  }

  get hasItems() {
    return (this.queue?.groups || []).length > 0;
  }

  get showEmpty() {
    return !this.loading && !this.error && !this.hasItems;
  }

  /**
   * Progress against what the queue asked for, not a raw count. Capping the queue is
   * what makes it finishable; showing progress is what makes that visible.
   */
  get progressText() {
    const done = this.queue?.doneThisWeek ?? 0;
    const total = this.queue?.total ?? 0;
    return LABELS.progressOf
      .replace("{0}", String(done))
      .replace("{1}", String(done + total));
  }

  get progressStyle() {
    const done = this.queue?.doneThisWeek ?? 0;
    const total = done + (this.queue?.total ?? 0);
    const pct = total ? Math.round((done / total) * 100) : 0;
    return `width:${pct}%`;
  }

  /** Group chips, so a long queue can be narrowed to one kind of work. */
  get groupChips() {
    const groups = this.queue?.groups || [];
    const all = {
      key: "",
      label: LABELS.all,
      count: this.queue?.total ?? 0,
      isActive: !this.activeGroup,
      cssClass: !this.activeGroup
        ? "c360-chipbtn c360-chipbtn_active"
        : "c360-chipbtn"
    };
    return [all].concat(
      groups.map((g) => ({
        key: g.title,
        label: g.title,
        count: g.count,
        isActive: g.title === this.activeGroup,
        cssClass:
          g.title === this.activeGroup
            ? "c360-chipbtn c360-chipbtn_active"
            : "c360-chipbtn"
      }))
    );
  }

  get groups() {
    const all = this.queue?.groups || [];
    return all
      .filter((g) => !this.activeGroup || g.title === this.activeGroup)
      .map((g) => ({
        ...g,
        key: g.title,
        // Position in the full queue, so a group keeps its tint when filtered alone.
        cssClass: `c360-qgroup c360-qgroup_${
          GROUP_TONES[all.indexOf(g) % GROUP_TONES.length]
        }`,
        items: (g.items || []).map((i) => ({
          ...i,
          key: i.id,
          reasonText: `${g.title} — ${i.ageLabel}`,
          ageText:
            (i.recordType === "task"
              ? fmtRelativeDue(i.ageDays)
              : fmtRelativeDays(i.ageDays)) || i.ageLabel,
          ageTitle: i.ageLabel,
          typeClass: TYPE_CLASS[i.recordType] || TYPE_CLASS.household,
          valueText: fmtMoney(i.value),
          hasValue: i.value !== null && i.value !== undefined,
          isSelected: i.id === this.selectedId,
          ariaCurrent: i.id === this.selectedId ? "true" : "false",
          cssClass:
            i.id === this.selectedId
              ? "c360-qitem c360-qitem_selected"
              : "c360-qitem"
        }))
      }));
  }

  handleGroup(event) {
    this.dispatchEvent(
      new CustomEvent("groupfilter", {
        detail: { group: event.currentTarget.dataset.key }
      })
    );
  }

  handleSelect(event) {
    const { id, type, reason } = event.currentTarget.dataset;
    // The reason travels with the selection: landing on a panel that never mentions why
    // you clicked loses the context exactly when you are deciding what to do.
    this.dispatchEvent(
      new CustomEvent("recordselect", { detail: { id, type, reason } })
    );
  }

  handleOpen(event) {
    event.stopPropagation();
    const { id, label } = event.currentTarget.dataset;
    this.dispatchEvent(
      new CustomEvent("navrequest", {
        detail: { intent: "record", recordId: id, label }
      })
    );
  }
}
