import { LightningElement, api } from "lwc";
import generateHouseholdSummary from "@salesforce/apex/AdvisorCockpitSummaryService.generateHouseholdSummary";
import { errorMessage } from "c/cockpitFormat";
import locale from "@salesforce/i18n/locale";

const LABELS = {
  title: "AI household briefing",
  intro:
    "A 30-second read on this family: relationship health, what they hold, what's open and what to raise next.",
  generate: "Generate summary",
  regenerate: "Regenerate",
  copy: "Copy",
  copied: "Summary copied",
  copyFailed: "Copy isn't available here",
  tryAgain: "Try again",
  failed: "The summary couldn't be generated",
  ready: "Summary ready for {0}",
  generatedAt:
    "Generated {0} from Salesforce data. AI can make mistakes, so check before you act.",
  snapshot: "At a glance",
  watchouts: "Watch out for",
  nextSteps: "Suggested next steps",
  talkingPoints: "Talking points",
  plainTitle: "Summary",
  collapse: "Collapse the AI briefing",
  expand: "Expand the AI briefing",
  peekIdle: "A short AI briefing on this household, on request.",
  peekLoading: "Writing the briefing…",
  peekError: "The summary couldn't be generated. Expand to try again.",
  stepAction: {
    call: "Log call",
    event: "New event",
    task: "New task",
    closeDate: "Update close date"
  },
  stepActionFor: "{0}: {1}",
  health: {
    good: "Healthy",
    attention: "Needs attention",
    critical: "At risk"
  }
};

/** The steps the flow actually takes, shown while it works, so a 5–10 s wait reads as progress. */
const STEPS = [
  "Gathering members and accounts",
  "Reading pipeline, tasks and events",
  "Reviewing the last 12 months of contact",
  "Writing the briefing"
];
const STEP_MS = 1800;
const MAX_ITEMS = 5;
/** Enough for a working session; the oldest briefing is dropped first. */
const CACHE_SIZE = 30;

const SECTIONS = [
  { key: "snapshot", icon: "utility:people" },
  { key: "watchouts", icon: "utility:warning" },
  { key: "nextSteps", icon: "utility:task" },
  { key: "talkingPoints", icon: "utility:comments" }
];

const BADGE = "slds-badge slds-badge_lightest c360-ai-health";
const HEALTH_CLASS = {
  good: `${BADGE} c360-ai-health_good`,
  attention: `${BADGE} c360-ai-health_attention`,
  critical: `${BADGE} c360-ai-health_critical`
};

/**
 * Summaries generated this session, per household. Module-level, so switching to another
 * family and back keeps the briefing without another model call. Deliberately not in
 * sessionStorage: it is client data, and it should not outlive the page.
 */
const cache = new Map();

/**
 * Collapsed or not is a preference about the card, not about any client, so it is kept
 * across sessions in localStorage. Storage can throw (private windows, previews), and a
 * preference must never break render.
 *
 * Collapsed is the default: the briefing is on request, so until someone asks for one it
 * is a single line with its Generate button, not a card competing with the household.
 * Only an explicit "expanded" choice ("0") opens it by default.
 */
const COLLAPSE_KEY = "c360.aiBriefing.collapsed";
const readCollapsed = () => {
  try {
    return window.localStorage?.getItem(COLLAPSE_KEY) !== "0";
  } catch {
    return true;
  }
};
const writeCollapsed = (collapsed) => {
  try {
    window.localStorage?.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
  } catch {
    /* ignore */
  }
};

/** Exposed for tests: forget every cached summary. */
export function clearSummaryCache() {
  cache.clear();
}

function strings(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((v) => typeof v === "string" && v.trim())
    .map((v) => v.trim())
    .slice(0, MAX_ITEMS);
}

/** What a next step can ask for; anything else is a plain bullet. */
const STEP_ACTIONS = ["call", "event", "task", "closeDate"];

/**
 * Next steps arrive as objects ({text, action}) from the current template, and as plain
 * strings from briefings generated before it. Both become the same shape, so an older
 * cached briefing still renders, just without buttons.
 */
function steps(value) {
  if (!Array.isArray(value)) {
    return { texts: [], actions: [] };
  }
  const texts = [];
  const actions = [];
  for (const v of value) {
    const text =
      typeof v === "string" ? v : typeof v?.text === "string" ? v.text : "";
    if (!text.trim() || texts.length >= MAX_ITEMS) {
      continue;
    }
    texts.push(text.trim());
    actions.push(STEP_ACTIONS.includes(v?.action) ? v.action : null);
  }
  return { texts, actions };
}

/**
 * Turn the model's reply into the briefing's shape. The template asks for raw JSON, but
 * models sometimes wrap it in fences or a sentence, so read from the first "{" to the
 * last "}". A reply that still isn't JSON is shown as plain text rather than lost.
 */
export function parseSummary(raw) {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) {
    return null;
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      const json = JSON.parse(text.slice(start, end + 1));
      const next = steps(json.nextSteps);
      const parsed = {
        headline: typeof json.headline === "string" ? json.headline.trim() : "",
        health: HEALTH_CLASS[json.health] ? json.health : null,
        healthReason:
          typeof json.healthReason === "string" ? json.healthReason.trim() : "",
        snapshot: strings(json.snapshot),
        watchouts: strings(json.watchouts),
        nextSteps: next.texts,
        stepActions: next.actions,
        talkingPoints: strings(json.talkingPoints)
      };
      const hasBody = SECTIONS.some((s) => parsed[s.key].length);
      if (parsed.headline || hasBody) {
        return parsed;
      }
    } catch {
      // Not JSON after all: fall through to plain text.
    }
  }
  return { plain: text.replace(/```(json)?/g, "").trim() };
}

/**
 * On-request AI briefing for one household in Household 360.
 *
 * Nothing runs until the advisor presses the button: each summary is a model call, and
 * most visits to a household don't need one. The press goes to a thin Apex method that
 * starts the Household_AI_Summary_Generate flow; the flow runs the Household AI Summary
 * prompt template, which grounds itself through the Household_AI_Summary_Data prompt
 * flow. The reply comes back as JSON and is rendered as four short sections rather than
 * a wall of model text.
 */
export default class CockpitHouseholdSummary extends LightningElement {
  /** Shown in the card and the copied text, so a briefing names its family. */
  @api householdName;

  status = "idle";
  summary;
  generatedAt;
  error;
  stepIndex = 0;
  announcement = "";
  copyNote = "";
  collapsed = readCollapsed();

  _householdId;
  _timer;
  _requestSeq = 0;

  @api
  get householdId() {
    return this._householdId;
  }
  set householdId(value) {
    if (value === this._householdId) {
      return;
    }
    this._householdId = value;
    // A reply still in flight belongs to the previous family: bump the sequence so it is
    // ignored when it lands.
    this._requestSeq++;
    this.stopSteps();
    this.copyNote = "";
    const hit = value ? cache.get(value) : undefined;
    if (hit) {
      this.summary = hit.summary;
      this.generatedAt = hit.generatedAt;
      this.status = "ready";
    } else {
      this.summary = undefined;
      this.generatedAt = undefined;
      this.status = "idle";
    }
    this.error = undefined;
  }

  disconnectedCallback() {
    this.stopSteps();
  }

  get labels() {
    return LABELS;
  }

  // ── States ────────────────────────────────────────────────────────────────

  get isIdle() {
    return this.status === "idle";
  }

  get isLoading() {
    return this.status === "loading";
  }

  get isReady() {
    return this.status === "ready" && !!this.summary;
  }

  get isError() {
    return this.status === "error";
  }

  get cardClass() {
    return this.collapsed
      ? `c360-ai c360-ai_${this.status} c360-ai_collapsed`
      : `c360-ai c360-ai_${this.status}`;
  }

  // ── Collapse ──────────────────────────────────────────────────────────────

  get expanded() {
    return !this.collapsed;
  }

  /** Generate stays reachable while collapsed, so a briefing is one click, not two. */
  get showActions() {
    return this.expanded || this.isIdle;
  }

  get ariaExpanded() {
    return String(!this.collapsed);
  }

  get toggleTitle() {
    return this.collapsed ? LABELS.expand : LABELS.collapse;
  }

  get showIntro() {
    return this.isIdle && !this.collapsed;
  }

  /** The one line a collapsed card shows: the headline when there is one. */
  get peek() {
    if (!this.collapsed) {
      return null;
    }
    if (this.isLoading) {
      return LABELS.peekLoading;
    }
    if (this.isError) {
      return LABELS.peekError;
    }
    if (this.isReady) {
      const s = this.summary;
      return s.plain ? s.plain.split(/\n/)[0] : s.headline || LABELS.title;
    }
    return LABELS.peekIdle;
  }

  get peekHealthLabel() {
    return this.collapsed && this.isReady ? this.healthLabel : null;
  }

  handleToggle() {
    this.collapsed = !this.collapsed;
    writeCollapsed(this.collapsed);
  }

  // ── Loading ───────────────────────────────────────────────────────────────

  get steps() {
    return STEPS.map((label, i) => ({
      key: `s${i}`,
      label,
      cssClass:
        i < this.stepIndex
          ? "c360-ai-step c360-ai-step_done"
          : i === this.stepIndex
            ? "c360-ai-step c360-ai-step_active"
            : "c360-ai-step",
      done: i < this.stepIndex
    }));
  }

  startSteps() {
    this.stopSteps();
    this.stepIndex = 0;
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._timer = setInterval(() => {
      // Park on the last step: the flow decides when it is done, not the timer.
      if (this.stepIndex < STEPS.length - 1) {
        this.stepIndex++;
      }
    }, STEP_MS);
  }

  stopSteps() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = undefined;
    }
  }

  // ── Result ────────────────────────────────────────────────────────────────

  get isStructured() {
    return !!this.summary && !this.summary.plain;
  }

  get healthClass() {
    return HEALTH_CLASS[this.summary?.health] || null;
  }

  get healthLabel() {
    return LABELS.health[this.summary?.health] || null;
  }

  get sections() {
    const s = this.summary;
    if (!s || s.plain) {
      return [];
    }
    return SECTIONS.filter((sec) => s[sec.key].length).map((sec) => ({
      key: sec.key,
      icon: sec.icon,
      title: LABELS[sec.key],
      cssClass: `c360-ai-sec c360-ai-sec_${sec.key}`,
      items: s[sec.key].map((text, i) => {
        const action =
          sec.key === "nextSteps" ? (s.stepActions || [])[i] || null : null;
        const label = action ? LABELS.stepAction[action] : null;
        return {
          key: `${sec.key}-${i}`,
          text,
          action,
          actionLabel: label,
          actionTitle: label
            ? LABELS.stepActionFor.replace("{0}", label).replace("{1}", text)
            : null
        };
      })
    }));
  }

  get plainParagraphs() {
    const p = this.summary?.plain;
    return p
      ? p
          .split(/\n+/)
          .filter((line) => line.trim())
          .map((text, i) => ({ key: `p${i}`, text }))
      : [];
  }

  get generatedText() {
    if (!this.generatedAt) {
      return "";
    }
    const time = new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit"
    }).format(this.generatedAt);
    return LABELS.generatedAt.replace("{0}", time);
  }

  // ── Actions ───────────────────────────────────────────────────────────────

  /**
   * "Prepare for meeting": open the card and make sure a briefing is on it — the cached
   * one when there is one, a fresh one otherwise. Public so Household 360 can call it
   * from an upcoming event.
   */
  @api
  prepare() {
    this.collapsed = false;
    if (!this.isReady && !this.isLoading) {
      this.handleGenerate();
    }
  }

  /** A next step's button: the host decides what "Log call" or "New task" opens. */
  handleStepAction(event) {
    const { action, text } = event.currentTarget.dataset;
    this.dispatchEvent(
      new CustomEvent("stepaction", { detail: { action, text } })
    );
  }

  handleGenerate() {
    const householdId = this._householdId;
    if (!householdId || this.isLoading) {
      return;
    }
    const seq = ++this._requestSeq;
    // Asking for a briefing means wanting to read it: open the card for this one, without
    // changing the remembered preference.
    this.collapsed = false;
    this.status = "loading";
    this.error = undefined;
    this.copyNote = "";
    this.announcement = "";
    this.startSteps();

    generateHouseholdSummary({ householdId })
      .then((raw) => {
        if (seq !== this._requestSeq) {
          return;
        }
        const summary = parseSummary(raw);
        if (!summary) {
          throw new Error("The AI returned an empty summary.");
        }
        const generatedAt = new Date();
        cache.delete(householdId);
        cache.set(householdId, { summary, generatedAt });
        if (cache.size > CACHE_SIZE) {
          cache.delete(cache.keys().next().value);
        }
        this.summary = summary;
        this.generatedAt = generatedAt;
        this.status = "ready";
        this.announcement = LABELS.ready.replace(
          "{0}",
          this.householdName || ""
        );
      })
      .catch((err) => {
        if (seq !== this._requestSeq) {
          return;
        }
        this.error = errorMessage(err);
        // Keep an earlier briefing visible beneath the error when there is one.
        this.status = this.summary ? "ready" : "error";
        this.announcement = `${LABELS.failed}: ${this.error}`;
      })
      .finally(() => {
        if (seq === this._requestSeq) {
          this.stopSteps();
        }
      });
  }

  /** Plain text for pasting into meeting notes. */
  get plainText() {
    const s = this.summary;
    if (!s) {
      return "";
    }
    if (s.plain) {
      return s.plain;
    }
    const lines = [];
    if (this.householdName) {
      lines.push(this.householdName);
    }
    if (s.headline) {
      lines.push(s.headline);
    }
    if (this.healthLabel) {
      lines.push(
        `${this.healthLabel}${s.healthReason ? `: ${s.healthReason}` : ""}`
      );
    }
    for (const sec of this.sections) {
      lines.push("", sec.title);
      sec.items.forEach((item) => lines.push(`- ${item.text}`));
    }
    return lines.join("\n");
  }

  handleCopy() {
    const text = this.plainText;
    const clipboard =
      typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!text || !clipboard || !clipboard.writeText) {
      this.copyNote = LABELS.copyFailed;
      return;
    }
    clipboard
      .writeText(text)
      .then(() => {
        this.copyNote = LABELS.copied;
      })
      .catch(() => {
        this.copyNote = LABELS.copyFailed;
      });
  }
}
