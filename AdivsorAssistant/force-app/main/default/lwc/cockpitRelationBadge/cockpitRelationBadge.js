import { LightningElement, api } from "lwc";

const ICON = {
  owner: "utility:user",
  team: "utility:groups"
};

/**
 * Why a record is in the advisor's book: "Owner", "Team · <role>", or for a household
 * reached through a member's team row, "Team via Kari Dale · <role>".
 *
 * Shown on every record in every scope, so it is always visible which records the
 * advisor owns and which they are on the team of. Owner and team differ by icon, words
 * and border (solid vs dashed), never by colour alone — colour already means record type
 * in every tab, so a blue Owner would read as a household.
 *
 * A single-record header passes `prefix` ("You", or the advisor viewed as) so it reads
 * "Annika: Team · Lawyer".
 */
export default class CockpitRelationBadge extends LightningElement {
  /** `owner` or `team`. Nothing renders without it. */
  @api relation;
  /** The badge text from Apex, e.g. "Team · Advisor". */
  @api label;
  /** Whose relation it is, for headers: "You" or the advisor's name. */
  @api prefix;
  /**
   * Kept for callers that still pass it. Owner is now always drawn, so this no longer
   * changes anything.
   */
  @api showOwner = false;
  /** A smaller, quieter badge for dense lists. */
  @api compact = false;

  get show() {
    return !!this.relation && !!this.label;
  }

  get isTeam() {
    return this.relation === "team";
  }

  get text() {
    return this.prefix ? `${this.prefix}: ${this.label}` : this.label;
  }

  get badgeClass() {
    return `slds-badge c360-rel c360-rel_${this.isTeam ? "team" : "owner"}${
      this.compact ? " c360-rel_compact" : ""
    }`;
  }

  get iconName() {
    return ICON[this.relation] || ICON.owner;
  }
}
