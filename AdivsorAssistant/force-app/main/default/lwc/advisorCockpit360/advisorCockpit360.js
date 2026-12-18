import { LightningElement, api } from "lwc";
import { NavigationMixin } from "lightning/navigation";
import CockpitWorkspaceModal from "c/cockpitWorkspaceModal";
import getKpis from "@salesforce/apex/AdvisorCockpitService.getKpis";
import getWorkQueue from "@salesforce/apex/AdvisorCockpitService.getWorkQueue";

const MODE_STANDARD = "standard";

/** sessionStorage/localStorage throw in some contexts; a warm-up must never break render. */
const read = (store, key) => {
  try {
    return window[store]?.getItem(key);
  } catch {
    return null;
  }
};

/**
 * The book the cockpit will open on, from the same remembered choices `cockpitWorkspace`
 * reads (keys and rules mirror its STORAGE and `effectiveScope`): My records + team by
 * default, narrowed by the owner/team filter and a team role.
 */
function openingBook() {
  const scope = read("sessionStorage", "advisorCockpit360.scope") || "team";
  const relation =
    read("sessionStorage", "advisorCockpit360.relation") || "all";
  const role = read("sessionStorage", "advisorCockpit360.teamRole") || "";
  let effective = "mine";
  if (scope === "team" && relation !== "owner") {
    const base = relation === "team" ? "teamonly" : "team";
    effective = role ? `${base}|${role}` : base;
  }
  const view =
    read("sessionStorage", "advisorCockpit360.view") ||
    read("localStorage", "advisorCockpit360.startView") ||
    "queue";
  return {
    scope: effective,
    advisorId: read("sessionStorage", "advisorCockpit360.advisor") || "",
    view
  };
}

const LABELS = {
  title: "Advisor 360 Cockpit",
  sub: "Your week, your book, every household and your pipeline in one view.",
  open: "Open cockpit"
};

/**
 * The component placed in App Builder. Its Display setting chooses how the cockpit
 * (`cockpitWorkspace`) appears:
 *
 * - Modal (the default): a small card with one button. The cockpit opens in a full-size
 *   standard modal and loads nothing until then, so the page itself costs no Apex.
 * - Standard: the cockpit fills this component's place on the page, as it always did.
 *
 * In the modal, opening a record closes the cockpit with that record's page reference,
 * and this component — still on the page — navigates to it.
 */
export default class AdvisorCockpit360 extends NavigationMixin(
  LightningElement
) {
  /** `Modal` or `Standard`, from App Builder. Anything unrecognised is a modal. */
  @api displayMode = "Modal";

  /** True while the modal is open, so a second click cannot open another one. */
  isOpen = false;
  /** The warm-up runs once per page; the reads it starts are cached for the session. */
  warmed = false;

  get labels() {
    return LABELS;
  }

  get isStandard() {
    return (this.displayMode || "").toLowerCase() === MODE_STANDARD;
  }

  /**
   * The pointer or keyboard reached Open cockpit: start the heaviest reads now, so part
   * of the wait is over by the time the modal draws. They are the same cacheable calls,
   * with the same parameters, that the cockpit makes — so it finds them answered — and
   * the server's contact rollup is warm even if a choice changes on the way. Started a
   * tick apart so they run side by side rather than as one batch. Errors are ignored:
   * the cockpit makes the real call and shows any error itself.
   */
  handleWarm() {
    if (this.warmed) {
      return;
    }
    this.warmed = true;
    const book = openingBook();
    getKpis({ scope: book.scope, advisorId: book.advisorId }).catch(
      () => undefined
    );
    if (book.view === "queue") {
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      window.setTimeout(() => {
        getWorkQueue({ scope: book.scope, advisorId: book.advisorId }).catch(
          () => undefined
        );
      }, 30);
    }
  }

  async handleOpen() {
    if (this.isOpen) {
      return;
    }
    this.isOpen = true;
    let result;
    try {
      result = await CockpitWorkspaceModal.open({
        size: "full",
        label: LABELS.title,
        description: LABELS.sub
      });
    } finally {
      this.isOpen = false;
    }
    if (result?.pageReference) {
      this[NavigationMixin.Navigate](result.pageReference);
    }
  }
}
