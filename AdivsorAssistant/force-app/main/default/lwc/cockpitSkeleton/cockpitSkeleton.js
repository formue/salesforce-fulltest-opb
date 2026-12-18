import { LightningElement, api } from "lwc";

/**
 * Loading placeholder for every cockpit list: grey rows with an icon, a title line, a
 * detail line and a value, the same shape as a real row. `columns` lays the items out as
 * cards side by side for Pipeline; `panel` stacks taller blocks for the side panel and
 * Household 360.
 */
export default class CockpitSkeleton extends LightningElement {
  /** How many placeholder rows to draw. */
  @api rows = 5;
  /** `rows` (default), `columns` or `panel`. */
  @api variant = "rows";

  get items() {
    const n = Math.max(1, Math.min(12, Number(this.rows) || 5));
    return Array.from({ length: n }, (_, i) => i);
  }

  get rootClass() {
    const v = ["columns", "panel"].includes(this.variant)
      ? this.variant
      : "rows";
    return `c360-skel c360-skel_${v}`;
  }
}
