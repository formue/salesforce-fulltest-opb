import { LightningElement, api, wire } from "lwc";
import { getPicklistValues } from "lightning/uiObjectInfoApi";
import { updateRecord } from "lightning/uiRecordApi";
import STAGE_FIELD from "@salesforce/schema/Opportunity.StageName";
import { errorMessage, fmtDate, fmtMoney, fmtNumber } from "c/cockpitFormat";

/** The master record type, for an opportunity that somehow carries none. */
const MASTER_RT = "012000000000000AAA";

const LABELS = {
  moveStage: "Move stage",
  updateClose: "Update close date",
  stage: "Stage",
  closeDate: "Close date",
  save: "Save",
  cancel: "Cancel",
  pastClose: "{0} d past close",
  closesIn: "Closes in {0} d",
  closesToday: "Closes today",
  noClose: "No close date",
  inStage: "{0} d in stage",
  movedTo: "{0} moved to {1}.",
  closeMoved: "{0} now closes {1}.",
  unchanged: "Choose a different value to save."
};

/**
 * One open opportunity in the Household 360 view, with the two things an advisor does
 * to a stalled deal without leaving the page: move its stage, or move its close date.
 *
 * The stages come from the org per record type (`getPicklistValues`), not a hard-coded
 * funnel: this org runs three opportunity record types on different sales processes, and
 * a single list would offer stages a given deal cannot legally take. The write goes
 * through LDS `updateRecord`, so field-level security and validation rules apply exactly
 * as on the record page — and a validation message is shown inline, in the card, where
 * the advisor is looking.
 *
 * Household 360 shows one card per open deal in its Open opportunities section, the
 * first two at once and the rest behind "View all".
 */
export default class CockpitOppCard extends LightningElement {
  /** One open opportunity from `getHouseholdOverview`. */
  @api opp;

  stageValues = [];
  mode;
  draftStage;
  draftClose;
  saving = false;
  saveError;

  get labels() {
    return LABELS;
  }

  get recordTypeId() {
    return this.opp?.recordTypeId || MASTER_RT;
  }

  @wire(getPicklistValues, {
    recordTypeId: "$recordTypeId",
    fieldApiName: STAGE_FIELD
  })
  wiredStages({ data }) {
    // On an error the card still works: the bar falls back to the current stage alone
    // and the picker offers nothing, rather than the whole card failing.
    this.stageValues = data?.values || [];
  }

  /** Open stages in process order. Closed Won / Lost are destinations, not progress. */
  get openStages() {
    return this.stageValues.filter((v) => !v.attributes?.closed);
  }

  get currentIndex() {
    return this.openStages.findIndex((v) => v.value === this.opp?.stage);
  }

  /**
   * The standard path needs the deal's current stage among its open stages. A stage the
   * picklist no longer offers (or one we could not read) shows as plain text instead of
   * a path with nothing highlighted.
   */
  get hasPath() {
    return this.currentIndex >= 0;
  }

  get stageOptions() {
    return this.stageValues.map((v) => ({ label: v.label, value: v.value }));
  }

  get hasStageOptions() {
    return this.stageOptions.length > 0;
  }

  /** Close-date status as a standard badge: icon shape and words, not colour alone. */
  get closeChip() {
    const past = this.opp?.daysPastClose;
    if (past === null || past === undefined) {
      return { text: LABELS.noClose, icon: "utility:date_input", variant: "" };
    }
    if (past > 0) {
      return {
        text: LABELS.pastClose.replace("{0}", String(past)),
        icon: "utility:warning",
        variant: "error"
      };
    }
    if (past === 0) {
      return {
        text: LABELS.closesToday,
        icon: "utility:clock",
        variant: "warning"
      };
    }
    return {
      text: LABELS.closesIn.replace("{0}", String(-past)),
      icon: "utility:event",
      variant: ""
    };
  }

  /** The amount leads the card's figures: it is what an advisor reads first. */
  get amountText() {
    return fmtMoney(this.opp?.amount);
  }

  get metaText() {
    const o = this.opp || {};
    const parts = [
      o.closeDate ? `${LABELS.closeDate} ${fmtDate(o.closeDate)}` : null,
      o.accountName,
      o.daysInStage === null || o.daysInStage === undefined
        ? null
        : LABELS.inStage.replace("{0}", fmtNumber(o.daysInStage))
    ];
    return parts.filter(Boolean).join(" · ");
  }

  get isEditingStage() {
    return this.mode === "stage";
  }

  get isEditingClose() {
    return this.mode === "close";
  }

  get isEditing() {
    return !!this.mode;
  }

  get saveDisabled() {
    if (this.saving) {
      return true;
    }
    if (this.mode === "stage") {
      return !this.draftStage || this.draftStage === this.opp?.stage;
    }
    if (this.mode === "close") {
      return (
        !this.draftClose ||
        this.draftClose === String(this.opp?.closeDate || "").substring(0, 10)
      );
    }
    return true;
  }

  handleOpen() {
    this.dispatchEvent(
      new CustomEvent("navrequest", {
        detail: {
          intent: "record",
          recordId: this.opp.id,
          label: this.opp.name
        }
      })
    );
  }

  handleMoveStage(event) {
    this._opener = event.currentTarget;
    this.draftStage = this.opp?.stage;
    this.startEdit("stage");
  }

  handleUpdateClose(event) {
    this._opener = event.currentTarget;
    this.draftClose = String(this.opp?.closeDate || "").substring(0, 10);
    this.startEdit("close");
  }

  /**
   * Open the close-date editor from outside — the household's "What to do next" banner
   * points at this deal, so the advisor lands in the editor rather than hunting for it.
   */
  @api
  editCloseDate() {
    this.draftClose = String(this.opp?.closeDate || "").substring(0, 10);
    this.startEdit("close");
    // Closing the editor returns focus to this card's own button, not the banner.
    this._opener = { dataset: { action: "close" }, focus: () => {} };
  }

  /** Open the stage editor from outside — the opportunities table's row menu. */
  @api
  editStage() {
    this.draftStage = this.opp?.stage;
    this.startEdit("stage");
    this._opener = { dataset: { action: "stage" }, focus: () => {} };
  }

  startEdit(mode) {
    this.saveError = undefined;
    this.mode = mode;
    this._focusEditor = true;
  }

  handleStageDraft(event) {
    this.draftStage = event.detail.value;
  }

  handleCloseDraft(event) {
    this.draftClose = event.target.value;
  }

  handleEditorKeydown(event) {
    if (event.key === "Escape") {
      event.stopPropagation();
      this.handleCancel();
    }
  }

  handleCancel() {
    this.endEdit();
  }

  /** Back to the button that opened the editor, so keyboard users keep their place. */
  endEdit() {
    this.mode = undefined;
    this.saveError = undefined;
    const opener = this._opener;
    this._opener = undefined;
    if (opener && typeof opener.focus === "function") {
      // The buttons re-render once the editor closes; focus them after that render.
      this._refocus = opener.dataset?.action;
    }
  }

  handleSave() {
    if (this.saveDisabled) {
      return;
    }
    const fields = { Id: this.opp.id };
    let message;
    if (this.mode === "stage") {
      fields.StageName = this.draftStage;
      const label =
        this.stageValues.find((v) => v.value === this.draftStage)?.label ||
        this.draftStage;
      message = LABELS.movedTo
        .replace("{0}", this.opp.name)
        .replace("{1}", label);
    } else {
      fields.CloseDate = this.draftClose;
      message = LABELS.closeMoved
        .replace("{0}", this.opp.name)
        .replace("{1}", fmtDate(this.draftClose));
    }
    this.saving = true;
    this.saveError = undefined;
    updateRecord({ fields })
      .then(() => {
        this.endEdit();
        this.dispatchEvent(
          new CustomEvent("oppsaved", { detail: { id: this.opp.id, message } })
        );
      })
      .catch((e) => {
        // Inline, in the card: a validation rule's text is the most useful thing the
        // advisor can read at this point, and a toast would sit far from the field.
        this.saveError = errorMessage(e);
      })
      .finally(() => {
        this.saving = false;
      });
  }

  renderedCallback() {
    if (this._focusEditor) {
      this._focusEditor = false;
      const editor = this.template.querySelector(".c360-oc-editor__field");
      if (editor) {
        editor.focus();
      }
    } else if (this._refocus) {
      const btn = this.template.querySelector(
        `lightning-button[data-action="${this._refocus}"]`
      );
      this._refocus = undefined;
      if (btn) {
        btn.focus();
      }
    }
  }
}
