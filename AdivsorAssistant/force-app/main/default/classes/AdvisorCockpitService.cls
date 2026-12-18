/**
 * Read-only data service for the Advisor 360 Cockpit.
 *
 * Scope
 * -----
 *   Mine     — records the viewing advisor owns.
 *   My team  — plus households, people, companies and opportunities the advisor is on
 *              the team of (AccountTeamMember / OpportunityTeamMember). A household is
 *              also reached through a team row on any of its members: only 8.7% of
 *              households carry a team row of their own, while 17,471 person accounts
 *              do. `teamonly` is My team filtered to the team records alone.
 *              Resolved in AdvisorCockpitScope, which also tags each record as owned or
 *              team (with the role), so the UI can show and filter on it.
 *
 * Viewing another advisor's book ("view as")
 * ------------------------------------------
 * `advisorId` re-points the OWNERSHIP FILTER at another user. It is NOT impersonation:
 * every query still runs as the caller, `with sharing` and in USER_MODE, so the result is
 * "that advisor's book, as much of it as I am allowed to see". A viewer can never see a
 * record through this that they could not already open directly. The control is gated on
 * the `Advisor_Cockpit_View_Any_Advisor` custom permission so it does not appear for
 * ordinary advisors, and limited to the caller's department — users whose role sits
 * below the caller's role (AdvisorCockpitDepartment). Both checks are enforced here, not
 * only in the UI.
 *
 * Contact recency
 * ---------------
 * Derived from activities at read time; there is no stamped Last_Client_Contact_Date__c.
 * Three facts from the slice 0 org spike drive the design (see ADVISOR_COCKPIT.md):
 *
 *   1. MAX(ActivityDate) is not legal SOQL on Task or Event, so no GROUP BY aggregate
 *      can produce a last-contact date.
 *   2. 44% of Tasks and 46% of Events in this org are archived and invisible to ordinary
 *      SOQL. The ActivityHistories child relationship still returns them, so it is the
 *      only read that sees households last contacted over a year ago — exactly the
 *      population the cockpit exists to surface. Every such read goes through
 *      AdvisorCockpitActivity.
 *   3. Activity is logged against members, not households: 3.7% of households carry any
 *      history directly, against 34% of person accounts. So recency is read over the
 *      household AND its members, and the latest date wins.
 *
 * Members are gathered along two edges, because neither alone is complete:
 *   - AccountContactRelation with FinServ__PrimaryGroup__c = true (the FSC path), and
 *   - Account.RelatedHouseholdAccount__c, which also carries 16,516 IndustriesBusiness
 *     accounts the contact-based path structurally cannot see. This is a TEXT field
 *     holding an Account Id, not a lookup — no referential integrity, so values are
 *     validated before use.
 *
 * The edges can disagree, so the member map is 1:N and a member's activity is credited to
 * every household it maps to. A household's own activity always counts for itself too,
 * even if it also appears as somebody's member.
 *
 * Mandates hang off PERSON ACCOUNTS, not households — 2,463 of 2,802 open opportunities,
 * against 8 on a household. They are therefore rolled up to the household through the
 * same member map as recency.
 *
 * Cost on the largest book (657 households -> 1,746 parents): ~4.1s, 4,281 of 50,000
 * query rows, chunked at 500 parents. The binding limit is the relationship query's
 * parent-row ceiling, not the row governor.
 */
public with sharing class AdvisorCockpitService {
  @TestVisible
  private static final Integer OVERDUE_DAYS = 60;
  @TestVisible
  private static final Integer CRITICAL_DAYS = 90;

  /** Parents per ActivityHistories query; the relationship parent-row ceiling binds. */
  private static final Integer PARENT_CHUNK = 500;
  /** How far ahead This week looks for annual reviews (REVIEW_SOON_DAYS in cockpitFormat). */
  private static final Integer REVIEW_HORIZON_DAYS = 45;
  /** Ceiling on deals tallied into the pipeline's stage totals; far above any book. */
  private static final Integer PIPELINE_TALLY_LIMIT = 10000;
  /** Rows in a detail panel's activity timeline. */
  private static final Integer ACTIVITY_LIMIT = 10;
  /** Rows per page when a panel is opened up. */
  private static final Integer SECTION_PAGE = 50;
  /** Rows per Household 360 card: enough to work from, bounded for a click-to-peek. */
  private static final Integer HH360_ROWS = 25;
  /** Entries in the Household 360 timeline, after merging every source. */
  private static final Integer HH360_TIMELINE = 15;
  /** Open opportunities on the Pipeline tab; the largest book holds 2,015. */
  private static final Integer PIPELINE_LIMIT = 500;
  /** Upcoming meetings shown; the org holds very few future Events at all. */
  private static final Integer HH360_EVENTS = 5;

  private static final String HOUSEHOLD_RT = 'IndustriesHousehold';
  private static final String BUSINESS_RT = 'IndustriesBusiness';
  private static final String VIEW_ANY_PERM = 'Advisor_Cockpit_View_Any_Advisor';

  public static final String SCOPE_MINE = AdvisorCockpitScope.SCOPE_MINE;
  public static final String SCOPE_TEAM = AdvisorCockpitScope.SCOPE_TEAM;
  /** My team, filtered to the records the advisor is on the team of but does not own. */
  public static final String SCOPE_TEAM_ONLY = AdvisorCockpitScope.SCOPE_TEAM_ONLY;

  /**
   * Recency cohorts.
   *
   * The binary "overdue" flag does not discriminate in this org: 249 of Jonas Abraham's
   * 250 households are overdue, and across 242 households the contact gap is 1-2 years
   * for 124 of them, over 2 years for 39, and under 3 months for exactly one. A queue
   * ranked on that signal is a wall of red. Cohorts split the book into parts an advisor
   * can actually work through, and value orders within a cohort — when every gap is
   * 400-plus days, 410 against 405 is noise, but 50M against 500k is not.
   */
  public static final String COHORT_NEVER = 'never';
  public static final String COHORT_OVER_12M = 'over12m';
  public static final String COHORT_6_12M = 'm6to12';
  public static final String COHORT_3_6M = 'm3to6';
  /** Contacted inside the last 3 months. */
  public static final String COHORT_RECENT = 'recent';

  private static final Map<String, Integer> COHORT_ORDER = new Map<String, Integer>{
    COHORT_NEVER => 0,
    COHORT_OVER_12M => 1,
    COHORT_6_12M => 2,
    COHORT_3_6M => 3,
    COHORT_RECENT => 4
  };
  private static final List<String> COHORT_KEYS = new List<String>{
    COHORT_NEVER,
    COHORT_OVER_12M,
    COHORT_6_12M,
    COHORT_3_6M,
    COHORT_RECENT
  };

  /**
   * Recency filters for customers: "not contacted in N months", never contacted included.
   * A filter can name a contact type after a pipe — `nc6m|call` is "no call in 6
   * months" — which keeps getUnifiedList's signature, and so its cached wire, unchanged.
   */
  public static final String RECENCY_3M = 'nc3m';
  public static final String RECENCY_6M = 'nc6m';
  public static final String RECENCY_12M = 'nc12m';
  private static final Map<String, Integer> RECENCY_DAYS = new Map<String, Integer>{
    RECENCY_3M => 90,
    RECENCY_6M => 180,
    RECENCY_12M => 365
  };

  /** What a contact was. A plain task (TaskSubtype `Task`) is work, not contact. */
  public static final String CONTACT_CALL = 'call';
  public static final String CONTACT_EMAIL = 'email';
  public static final String CONTACT_EVENT = 'event';
  public static final String CONTACT_OTHER = 'other';
  /** Plain tasks whose Type says they were a call or an email still count as one. */
  private static final Set<String> CALL_TYPES = new Set<String>{
    'Customer Call',
    'Prospect Call',
    'Follow_Up_Call_After_Pension_Email'
  };
  private static final Set<String> EMAIL_TYPES = new Set<String>{ 'Email' };
  /** What logTouchpoint is asked to log. */
  private static final String KIND_EMAIL = 'email';
  private static final String KIND_MEETING = 'meeting';
  /**
   * Tasks and Events stay in the ordinary tables for 365 days before they are archived,
   * so per-type dates are exact inside that window and read from Task and Event directly.
   * Every recency threshold is at most 12 months, so nothing beyond the window is needed:
   * a type with no row inside it was simply not used in the last 12 months.
   */
  @TestVisible
  private static final Integer TYPE_WINDOW_DAYS = 365;
  /** How far ahead the birthday list looks by default: four weeks to prepare. */
  private static final Integer BIRTHDAY_DAYS = 28;

  public static final String TYPE_HOUSEHOLD = 'household';
  public static final String TYPE_PERSON = 'person';
  public static final String TYPE_BUSINESS = 'business';
  /** Type filter: Person and Business Accounts together. */
  public static final String TYPE_ACCOUNT = 'account';
  public static final String TYPE_TASK = 'task';
  public static final String TYPE_PROSPECT = 'prospect';

  /** An account's segment, from Account.Type: customer, prospect or anything else. */
  public static final String SEGMENT_CUSTOMER = 'customer';
  public static final String SEGMENT_PROSPECT = 'prospect';
  public static final String SEGMENT_OTHER = 'other';
  private static final String CUSTOMER_TYPE = 'Customer';
  private static final Set<String> PROSPECT_TYPES = new Set<String>{
    'Prospect',
    'Primary Prospect',
    'Related Prospect'
  };
  public static final String TYPE_MANDATE = 'mandate';

  // ── View-as ───────────────────────────────────────────────────────────────

  /**
   * Whose book to show. Falls back to the caller whenever the requested advisor is blank,
   * invalid, outside the caller's department, or the caller lacks the gating permission.
   * It never throws, because a refused view-as should quietly show your own book, not
   * break the page. The department check lives here as well as in getAdvisors, so a
   * hand-crafted request for another advisor cannot get past the picker's list.
   */
  private static Id effectiveOwnerId(String advisorId) {
    Id self = UserInfo.getUserId();
    if (String.isBlank(advisorId) || !canViewAnyAdvisor()) {
      return self;
    }
    try {
      Id requested = (Id) advisorId.trim();
      if (requested == self) {
        return self;
      }
      return requested.getSobjectType() == User.SObjectType &&
        AdvisorCockpitDepartment.isInDepartment(requested)
        ? requested
        : self;
    } catch (Exception e) {
      return self;
    }
  }

  @TestVisible
  private static Boolean canViewAnyAdvisor() {
    return FeatureManagement.checkPermission(VIEW_ANY_PERM);
  }

  /**
   * Advisors the viewer may switch to: active users in the viewer's department (roles
   * below the viewer's own role) who own at least one household. Returns an empty list
   * without the permission, or when nobody sits below the viewer, so the UI simply has
   * nothing to show.
   */
  @AuraEnabled(cacheable=true)
  public static ViewAsOptions getAdvisors() {
    try {
      ViewAsOptions opts = new ViewAsOptions();
      opts.canViewAny = canViewAnyAdvisor();
      opts.advisors = new List<Option>();
      opts.currentUserId = UserInfo.getUserId();
      opts.currentUserName = UserInfo.getName();
      Set<Id> departmentRoleIds = opts.canViewAny
        ? AdvisorCockpitDepartment.subordinateRoleIds()
        : new Set<Id>();
      if (departmentRoleIds.isEmpty()) {
        return opts;
      }

      for (AggregateResult ar : [
        SELECT OwnerId oid, Owner.Name nm, COUNT(Id) n
        FROM Account
        WHERE
          RecordType.DeveloperName = :HOUSEHOLD_RT
          AND Owner.IsActive = TRUE
          AND Owner.UserRoleId IN :departmentRoleIds
        WITH USER_MODE
        GROUP BY OwnerId, Owner.Name
        ORDER BY COUNT(Id) DESC
        LIMIT 300
      ]) {
        Option o = new Option(
          (String) ar.get('nm'),
          String.valueOf(ar.get('oid'))
        );
        o.detail = ar.get('n') + ' households';
        opts.advisors.add(o);
      }
      return opts;
    } catch (Exception e) {
      throw auraError('Failed to load the advisor list: ' + e.getMessage());
    }
  }

  /**
   * Who is looking and whether View as is open to them, without the advisor list. The
   * page header and the view-as banner need only this, so it loads with the page; the
   * list itself (an aggregate over every household in the department) loads when the
   * picker is reached for. No query: a permission check and the running user's name.
   */
  @AuraEnabled(cacheable=true)
  public static ViewAsOptions getViewerContext() {
    try {
      ViewAsOptions opts = new ViewAsOptions();
      opts.canViewAny = canViewAnyAdvisor();
      opts.advisors = new List<Option>();
      opts.currentUserId = UserInfo.getUserId();
      opts.currentUserName = UserInfo.getName();
      return opts;
    } catch (Exception e) {
      throw auraError('Failed to load the cockpit user: ' + e.getMessage());
    }
  }

  // ── KPIs ──────────────────────────────────────────────────────────────────

  /**
   * The book figures for the page header: book value, open pipeline, tasks overdue,
   * opportunities past close and contact in the last 3 months by type, plus the owned and
   * team counts per record type and the tab counts. Read in user mode, for the user's own
   * book or — with the department permission — an advisor below them.
   */
  @AuraEnabled(cacheable=true)
  public static Kpis getKpis(String scope, String advisorId) {
    try {
      Id ownerId = effectiveOwnerId(advisorId);
      AdvisorCockpitScope book = AdvisorCockpitScope.of(scope, ownerId);
      Set<Id> hhIds = book.householdIds();
      Map<Id, LastContact> recency = lastContactByHousehold(hhIds);
      Id ownedId = book.ownedId;
      Id excludedOwnerId = book.excludedOwnerId;
      Set<Id> teamOppIds = book.teamOpportunityIds();

      Kpis k = new Kpis();
      k.householdCount = hhIds.size();
      k.overdueDays = OVERDUE_DAYS;
      k.criticalDays = CRITICAL_DAYS;
      k.asOf = Date.today();
      k.viewingOwnBook = (ownerId == UserInfo.getUserId());

      Date cutoff = Date.today().addDays(-OVERDUE_DAYS);
      Integer overdue = 0;
      Integer never = 0;
      for (Id hhId : hhIds) {
        LastContact lc = recency.get(hhId);
        Date d = lc == null ? null : lc.activityDate;
        if (d == null) {
          never++;
          overdue++;
        } else if (d < cutoff) {
          overdue++;
        }
      }
      k.overdueCount = overdue;
      k.neverContacted = never;
      k.contactedCount = hhIds.size() - never;

      // Figures that actually move. "Overdue contacts" reads 249 of 250 every day in
      // this org, which is decoration rather than information, so the strip leads with
      // book value, pipeline, dated commitments and the genuinely rare recent contact.
      // Households contacted in the last 3 months, and how: a household with a call
      // and an event counts once in the total and once under each type.
      Integer recent = 0;
      k.calledThisQuarter = 0;
      k.emailedThisQuarter = 0;
      k.metThisQuarter = 0;
      for (Id hhId : hhIds) {
        LastContact lc = recency.get(hhId);
        if (lc == null) {
          continue;
        }
        if (withinQuarter(lc.daysSince(null))) {
          recent++;
        }
        if (withinQuarter(lc.daysSince(CONTACT_CALL))) {
          k.calledThisQuarter++;
        }
        if (withinQuarter(lc.daysSince(CONTACT_EMAIL))) {
          k.emailedThisQuarter++;
        }
        if (withinQuarter(lc.daysSince(CONTACT_EVENT))) {
          k.metThisQuarter++;
        }
      }
      k.contactedThisQuarter = recent;

      // The book by type and relation, for the page header: how many households, Person
      // and Business Accounts are owned, and how many come from a team.
      k.householdsOwned = 0;
      k.householdsTeam = 0;
      for (Id hhId : hhIds) {
        AdvisorCockpitScope.Relation rel = book.householdRelation(hhId);
        if (rel != null && rel.kind == AdvisorCockpitScope.REL_TEAM) {
          k.householdsTeam++;
        } else {
          k.householdsOwned++;
        }
      }
      Set<Id> teamAccountsForCounts = book.teamAccountIds();
      for (AggregateResult ar : [
        SELECT IsPersonAccount person, COUNT(Id) n
        FROM Account
        WHERE
          OwnerId = :ownedId
          AND (IsPersonAccount = TRUE
          OR RecordType.DeveloperName = :BUSINESS_RT)
        WITH USER_MODE
        GROUP BY IsPersonAccount
      ]) {
        if ((Boolean) ar.get('person')) {
          k.personsOwned = (Integer) ar.get('n');
        } else {
          k.businessesOwned = (Integer) ar.get('n');
        }
      }
      if (!teamAccountsForCounts.isEmpty()) {
        for (AggregateResult ar : [
          SELECT IsPersonAccount person, COUNT(Id) n
          FROM Account
          WHERE
            Id IN :teamAccountsForCounts
            AND OwnerId != :ownerId
            AND (IsPersonAccount = TRUE
            OR RecordType.DeveloperName = :BUSINESS_RT)
          WITH USER_MODE
          GROUP BY IsPersonAccount
        ]) {
          if ((Boolean) ar.get('person')) {
            k.personsTeam = (Integer) ar.get('n');
          } else {
            k.businessesTeam = (Integer) ar.get('n');
          }
        }
      }
      k.personsOwned = k.personsOwned == null ? 0 : k.personsOwned;
      k.businessesOwned = k.businessesOwned == null ? 0 : k.businessesOwned;
      k.personsTeam = k.personsTeam == null ? 0 : k.personsTeam;
      k.businessesTeam = k.businessesTeam == null ? 0 : k.businessesTeam;

      k.bookValue = 0;
      if (!hhIds.isEmpty()) {
        for (AggregateResult ar : [
          SELECT SUM(FF_AllAssetsTotalHH__c) total
          FROM Account
          WHERE Id IN :hhIds
          WITH USER_MODE
        ]) {
          Decimal v = (Decimal) ar.get('total');
          k.bookValue = v == null ? 0 : v;
        }
      }

      k.overdueTasks = [
        SELECT COUNT()
        FROM Task
        WHERE
          IsClosed = FALSE
          AND OwnerId = :ownerId
          AND ActivityDate != NULL
          AND ActivityDate <= TODAY
        WITH USER_MODE
      ];
      k.mandatesPastClose = [
        SELECT COUNT()
        FROM Opportunity
        WHERE
          IsClosed = FALSE
          AND (OwnerId = :ownedId
          OR Id IN :teamOppIds)
          AND OwnerId != :excludedOwnerId
          AND CloseDate < TODAY
        WITH USER_MODE
      ];

      // Pipeline from open opportunities. Unlike AUM — non-zero on only 24% of
      // households — Amount is populated on 2,330 of 2,802 open opportunities, so this
      // is a money figure that can be shown honestly.
      for (AggregateResult ar : [
        SELECT COUNT(Id) n, SUM(Amount) total
        FROM Opportunity
        WHERE
          IsClosed = FALSE
          AND (OwnerId = :ownedId
          OR Id IN :teamOppIds)
          AND OwnerId != :excludedOwnerId
        WITH USER_MODE
      ]) {
        k.mandateCount = (Integer) ar.get('n');
        k.openPipeline = (Decimal) ar.get('total');
      }
      if (k.openPipeline == null) {
        k.openPipeline = 0;
      }

      // Leads have no team, so in team-only `ownedId` is null and this counts none.
      k.prospectCount = [
        SELECT COUNT()
        FROM Lead
        WHERE IsConverted = FALSE AND OwnerId = :ownedId
        WITH USER_MODE
      ];

      // Person and Business Accounts in scope, so the Overview tab can show its count
      // without loading the list: accounts + leads + opportunities.
      Set<Id> teamAccountIds = book.teamAccountIds();
      k.accountCount = [
        SELECT COUNT()
        FROM Account
        WHERE
          (OwnerId = :ownedId
          OR Id IN :teamAccountIds)
          AND OwnerId != :excludedOwnerId
          AND (IsPersonAccount = TRUE
          OR RecordType.DeveloperName = :BUSINESS_RT)
        WITH USER_MODE
      ];
      return k;
    } catch (Exception e) {
      throw auraError('Failed to load cockpit KPIs: ' + e.getMessage());
    }
  }

  // ── Team roles ────────────────────────────────────────────────────────────

  /**
   * The team roles the advisor on screen holds, with counts, for the My team Role filter.
   * View-as follows the same gate as every other read.
   */
  @AuraEnabled(cacheable=true)
  public static List<AdvisorCockpitScope.RoleCount> getTeamRoles(
    String advisorId
  ) {
    try {
      return AdvisorCockpitScope.rolesFor(effectiveOwnerId(advisorId));
    } catch (Exception e) {
      throw auraError('Failed to load the team roles: ' + e.getMessage());
    }
  }

  // ── Pipeline ──────────────────────────────────────────────────────────────

  /**
   * Open opportunities in scope, one column per stage — the view nothing else gives: where
   * the deals are, and how much sits in each stage.
   *
   * Columns follow the org's stage order (OpportunityStage.SortOrder) and only stages that
   * hold deals get one. Deals from different sales processes share the board, so a stage
   * only one process uses still gets its own column. Cards are ordered by amount, so the
   * biggest deal tops each column. Capped at PIPELINE_LIMIT; the UI says so when it is.
   */
  @AuraEnabled(cacheable=true)
  public static PipelineData getPipeline(String scope, String advisorId) {
    try {
      Id ownerId = effectiveOwnerId(advisorId);
      AdvisorCockpitScope book = AdvisorCockpitScope.of(scope, ownerId);
      Id ownedId = book.ownedId;
      Id excludedOwnerId = book.excludedOwnerId;
      Set<Id> teamOppIds = book.teamOpportunityIds();

      PipelineData p = new PipelineData();
      p.limitSize = PIPELINE_LIMIT;
      p.total = [
        SELECT COUNT()
        FROM Opportunity
        WHERE
          IsClosed = FALSE
          AND (OwnerId = :ownedId
          OR Id IN :teamOppIds)
          AND OwnerId != :excludedOwnerId
        WITH USER_MODE
      ];

      Map<String, PipelineStage> byStage = new Map<String, PipelineStage>();
      p.shown = 0;
      p.totalAmount = 0;
      p.weightedAmount = 0;
      // Every open deal in scope is tallied, so a stage's count, amount and weighted
      // amount are true even when only the largest PIPELINE_LIMIT get a card. Probability
      // cannot be grouped in SOQL and ExpectedRevenue is not available here, so the
      // weighting is summed in Apex over light rows.
      for (Opportunity o : [
        SELECT StageName, Amount, Probability
        FROM Opportunity
        WHERE
          IsClosed = FALSE
          AND (OwnerId = :ownedId
          OR Id IN :teamOppIds)
          AND OwnerId != :excludedOwnerId
        WITH USER_MODE
        LIMIT :PIPELINE_TALLY_LIMIT
      ]) {
        String key = String.isBlank(o.StageName) ? '' : o.StageName;
        if (!byStage.containsKey(key)) {
          byStage.put(key, new PipelineStage(key));
        }
        Decimal weighted = byStage.get(key).tally(o.Amount, o.Probability);
        p.totalAmount += o.Amount == null ? 0 : o.Amount;
        p.weightedAmount += weighted;
      }
      for (Opportunity o : [
        SELECT
          Id,
          Name,
          StageName,
          Amount,
          CloseDate,
          AccountId,
          Account.Name,
          OwnerId,
          Probability,
          LastStageChangeInDays
        FROM Opportunity
        WHERE
          IsClosed = FALSE
          AND (OwnerId = :ownedId
          OR Id IN :teamOppIds)
          AND OwnerId != :excludedOwnerId
        WITH USER_MODE
        ORDER BY Amount DESC NULLS LAST
        LIMIT :PIPELINE_LIMIT
      ]) {
        MandateRow r = new MandateRow(o);
        AdvisorCockpitScope.Relation rel = book.opportunityRelation(
          o.Id,
          o.OwnerId
        );
        r.relation = rel?.kind;
        r.relationLabel = rel?.label;
        String key = String.isBlank(o.StageName) ? '' : o.StageName;
        if (!byStage.containsKey(key)) {
          byStage.put(key, new PipelineStage(key));
        }
        byStage.get(key).add(r);
        p.shown++;
      }

      applyStageOrder(byStage);
      p.stages = byStage.values();
      p.stages.sort();
      return p;
    } catch (Exception e) {
      throw auraError('Failed to load the pipeline: ' + e.getMessage());
    }
  }

  /** The org's stage order and display labels; unknown stages sort last by name. */
  private static void applyStageOrder(Map<String, PipelineStage> byStage) {
    if (byStage.isEmpty()) {
      return;
    }
    Set<String> keys = byStage.keySet();
    for (OpportunityStage st : [
      SELECT ApiName, MasterLabel, SortOrder
      FROM OpportunityStage
      WHERE ApiName IN :keys
      WITH USER_MODE
    ]) {
      PipelineStage s = byStage.get(st.ApiName);
      if (s != null) {
        s.sortOrder = st.SortOrder;
        s.label = st.MasterLabel;
      }
    }
  }

  /**
   * Open-mandate count and value per household. Opportunities sit on person accounts in
   * this org, so they are rolled up through the same member map as recency.
   *
   * Deliberately NOT filtered by owner: the chip answers "does this household have open
   * mandates", which is true or false regardless of who owns them. Filtering by owner made
   * a teammate's funded household render a confident zero.
   */
  /**
   * Open-mandate count and value per household.
   *
   * Two legs, because neither alone is complete. Opportunity.FinServ__Household__c is a
   * direct indexed link populated on 2,773 of 2,802 open opportunities, and it is the
   * cheap path. But 8 open opportunities sit directly on a household account with that
   * field null, so a straight swap for the old member-map fan-out would silently drop
   * them. The second leg catches those.
   *
   * Deliberately NOT filtered by owner: the chip answers "does this household have open
   * mandates", which is true or false regardless of who owns them.
   */
  private static Map<Id, MandateRollup> mandatesByHousehold(
    Set<Id> householdIds
  ) {
    Map<Id, MandateRollup> out = new Map<Id, MandateRollup>();
    if (householdIds == null || householdIds.isEmpty()) {
      return out;
    }
    Set<Id> counted = new Set<Id>();

    for (List<Id> chunk : chunked(householdIds, PARENT_CHUNK)) {
      // Leg 1 — the direct household link.
      for (Opportunity o : [
        SELECT Id, Amount, FinServ__Household__c
        FROM Opportunity
        WHERE IsClosed = FALSE AND FinServ__Household__c IN :chunk
        WITH USER_MODE
      ]) {
        counted.add(o.Id);
        credit(out, o.FinServ__Household__c, o.Amount);
      }
      // Leg 2 — opportunities hanging straight off the household account.
      for (Opportunity o : [
        SELECT Id, Amount, AccountId
        FROM Opportunity
        WHERE IsClosed = FALSE AND AccountId IN :chunk
        WITH USER_MODE
      ]) {
        if (counted.contains(o.Id)) {
          continue;
        }
        counted.add(o.Id);
        credit(out, o.AccountId, o.Amount);
      }
    }
    return out;
  }

  private static void credit(
    Map<Id, MandateRollup> out,
    Id householdId,
    Decimal amount
  ) {
    if (householdId == null) {
      return;
    }
    if (!out.containsKey(householdId)) {
      out.put(householdId, new MandateRollup());
    }
    out.get(householdId).add(amount);
  }

  // ── Unified list ──────────────────────────────────────────────────────────

  /**
   * One ranked list across households, prospects and mandates.
   *
   * "Needs attention first" has to mean the same thing for three different objects, so
   * every row is reduced to a single `attentionDays` — days since contact for a
   * household, days since activity for a lead, days past close for a mandate — and null
   * means "nothing ever recorded", which ranks worst of all. Without that the three
   * types cannot share an ordering and the list is just three lists stacked.
   */
  @AuraEnabled(cacheable=true)
  public static UnifiedList getUnifiedList(
    String scope,
    String advisorId,
    String typeFilter,
    String cohortFilter,
    String searchTerm
  ) {
    try {
      Id ownerId = effectiveOwnerId(advisorId);
      String term = String.isBlank(searchTerm)
        ? null
        : '%' + searchTerm.trim() + '%';

      UnifiedList out = new UnifiedList();
      out.rows = new List<UnifiedRow>();

      // Households are deliberately NOT in the default list. The advisor follows up a
      // person or a company, not an abstraction — and the data agrees: LastActivityDate
      // is set on 369 of 614 person accounts against 2 of 242 households. Households get
      // their own view, where AUM and relationships live.
      Boolean wantHouseholds = TYPE_HOUSEHOLD.equalsIgnoreCase(typeFilter);
      // "Accounts" lists Person and Business Accounts together.
      Boolean wantAccounts = TYPE_ACCOUNT.equalsIgnoreCase(typeFilter);
      Boolean wantPeople =
        String.isBlank(typeFilter) ||
        wantAccounts ||
        TYPE_PERSON.equalsIgnoreCase(typeFilter);
      Boolean wantBusinesses =
        String.isBlank(typeFilter) ||
        wantAccounts ||
        TYPE_BUSINESS.equalsIgnoreCase(typeFilter);
      Boolean wantProspects =
        String.isBlank(typeFilter) ||
        TYPE_PROSPECT.equalsIgnoreCase(typeFilter);
      Boolean wantMandates =
        String.isBlank(typeFilter) || TYPE_MANDATE.equalsIgnoreCase(typeFilter);

      // Counts are always for every type, whatever is filtered, so the chips can show
      // what switching to them would reveal.
      AdvisorCockpitScope book = AdvisorCockpitScope.of(scope, ownerId);
      Id ownedId = book.ownedId;
      Id excludedOwnerId = book.excludedOwnerId;
      Set<Id> teamAccountIds = book.teamAccountIds();
      Set<Id> teamOppIds = book.teamOpportunityIds();

      Set<Id> hhIds = book.householdIds();
      out.householdCount = hhIds.size();
      out.prospectCount = [
        SELECT COUNT()
        FROM Lead
        WHERE IsConverted = FALSE AND OwnerId = :ownedId
        WITH USER_MODE
      ];
      out.mandateCount = [
        SELECT COUNT()
        FROM Opportunity
        WHERE
          IsClosed = FALSE
          AND (OwnerId = :ownedId
          OR Id IN :teamOppIds)
          AND OwnerId != :excludedOwnerId
        WITH USER_MODE
      ];
      out.personCount = [
        SELECT COUNT()
        FROM Account
        WHERE
          IsPersonAccount = TRUE
          AND (OwnerId = :ownedId
          OR Id IN :teamAccountIds)
          AND OwnerId != :excludedOwnerId
        WITH USER_MODE
      ];
      out.businessCount = [
        SELECT COUNT()
        FROM Account
        WHERE
          RecordType.DeveloperName = :BUSINESS_RT
          AND (OwnerId = :ownedId
          OR Id IN :teamAccountIds)
          AND OwnerId != :excludedOwnerId
        WITH USER_MODE
      ];
      // The headline count is what you follow up, which no longer includes households —
      // the household is context, not a thing you chase.
      out.totalCount =
        out.personCount +
        out.businessCount +
        out.prospectCount +
        out.mandateCount;

      if (wantHouseholds && !hhIds.isEmpty()) {
        Set<Id> searchIds = hhIds;
        if (term != null) {
          searchIds = new Set<Id>();
          for (Account a : [
            SELECT Id
            FROM Account
            WHERE Id IN :hhIds AND Name LIKE :term
            WITH USER_MODE
          ]) {
            searchIds.add(a.Id);
          }
        }
        if (!searchIds.isEmpty()) {
          Map<Id, LastContact> recency = lastContactByHousehold(searchIds);
          Map<Id, MandateRollup> mandates = mandatesByHousehold(searchIds);
          Map<Id, Integer> members = memberCounts(searchIds);
          Map<Id, Review> reviews = reviewByHousehold(searchIds);
          for (Account a : [
            SELECT Id, Name, Type, FF_AllAssetsTotalHH__c
            FROM Account
            WHERE Id IN :searchIds
            WITH USER_MODE
            ORDER BY FF_AllAssetsTotalHH__c DESC NULLS LAST
            LIMIT 500
          ]) {
            LastContact lc = recency.get(a.Id);
            MandateRollup roll = mandates.get(a.Id);
            UnifiedRow r = new UnifiedRow();
            r.id = a.Id;
            r.url = '/' + a.Id;
            r.recordType = TYPE_HOUSEHOLD;
            r.typeLabel = 'Household';
            r.name = a.Name;
            Integer m = members.get(a.Id);
            r.subtitle = m == null ||
              m == 0
              ? a.Type
              : m + (m == 1 ? ' member' : ' members');
            applyContact(r, lc);
            r.attentionLabel = lc == null
              ? 'Never contacted'
              : r.attentionDays + ' d since contact';
            applyReview(r, reviews.get(a.Id));
            // Assets first; a household with no rollup falls back to its open mandates
            // so it is not stranded at the bottom of its cohort.
            r.value = a.FF_AllAssetsTotalHH__c != null
              ? a.FF_AllAssetsTotalHH__c
              : (roll == null ? null : roll.value);
            if (roll != null && roll.count > 0) {
              r.badge =
                roll.count + (roll.count == 1 ? ' open opp' : ' open opps');
              r.amount = roll.value;
            }
            r.applyRelation(book.householdRelation(a.Id));
            out.rows.add(r);
          }
        }
      }

      if (wantPeople || wantBusinesses) {
        out.rows.addAll(accountRows(book, wantPeople, wantBusinesses, term));
      }

      if (wantProspects) {
        AdvisorCockpitScope.Relation leadRel = book.leadRelation();
        for (
          Lead l : term == null
            ? [
                SELECT Id, Name, Company, Status, CreatedDate, LastActivityDate
                FROM Lead
                WHERE IsConverted = FALSE AND OwnerId = :ownedId
                WITH USER_MODE
                ORDER BY CreatedDate DESC
                LIMIT 500
              ]
            : [
                SELECT Id, Name, Company, Status, CreatedDate, LastActivityDate
                FROM Lead
                WHERE
                  IsConverted = FALSE
                  AND OwnerId = :ownedId
                  AND Name LIKE :term
                WITH USER_MODE
                ORDER BY CreatedDate DESC
                LIMIT 500
              ]
        ) {
          UnifiedRow r = new UnifiedRow();
          r.id = l.Id;
          r.url = '/' + l.Id;
          r.recordType = TYPE_PROSPECT;
          r.typeLabel = 'Lead';
          r.name = l.Name;
          r.subtitle = firstNonBlank(l.Company, l.Status);
          r.badge = l.Status;
          if (l.LastActivityDate != null) {
            r.attentionDays = l.LastActivityDate.daysBetween(Date.today());
            r.attentionLabel = r.attentionDays + ' d since activity';
          } else {
            // No activity at all. Rank by age so an old untouched lead outranks a new
            // one, but say plainly that nothing was ever logged.
            r.attentionDays = l.CreatedDate == null
              ? null
              : l.CreatedDate.date().daysBetween(Date.today());
            r.attentionLabel = 'No activity logged';
          }
          r.attentionVariant = statusFor(r.attentionDays);
          r.cohort = cohortFor(
            l.LastActivityDate == null ? null : r.attentionDays
          );
          // A lead has no money attached in this org, so it orders by name inside its
          // cohort rather than pretending to a value it does not have.
          r.applyRelation(leadRel);
          out.rows.add(r);
        }
      }

      if (wantMandates) {
        for (
          Opportunity o : term == null
            ? [
                SELECT
                  Id,
                  Name,
                  StageName,
                  Amount,
                  CloseDate,
                  AccountId,
                  Account.Name,
                  Probability,
                  LastStageChangeInDays,
                  OwnerId
                FROM Opportunity
                WHERE
                  IsClosed = FALSE
                  AND (OwnerId = :ownedId
                  OR Id IN :teamOppIds)
                  AND OwnerId != :excludedOwnerId
                WITH USER_MODE
                ORDER BY CloseDate ASC NULLS LAST
                LIMIT 500
              ]
            : [
                SELECT
                  Id,
                  Name,
                  StageName,
                  Amount,
                  CloseDate,
                  AccountId,
                  Account.Name,
                  Probability,
                  LastStageChangeInDays,
                  OwnerId
                FROM Opportunity
                WHERE
                  IsClosed = FALSE
                  AND (OwnerId = :ownedId
                  OR Id IN :teamOppIds)
                  AND OwnerId != :excludedOwnerId
                  AND (Name LIKE :term
                  OR Account.Name LIKE :term)
                WITH USER_MODE
                ORDER BY CloseDate ASC NULLS LAST
                LIMIT 500
              ]
        ) {
          UnifiedRow r = new UnifiedRow();
          r.id = o.Id;
          r.url = '/' + o.Id;
          r.recordType = TYPE_MANDATE;
          r.typeLabel = 'Opportunity';
          r.name = o.Name;
          r.subtitle = o.AccountId == null ? null : o.Account.Name;
          // The stage gets its own line in the UI (pill, probability, time in stage)
          // rather than a generic badge, so it is sent as typed fields.
          r.stage = o.StageName;
          r.probability = o.Probability;
          r.daysInStage = o.LastStageChangeInDays;
          r.closeDate = o.CloseDate;
          r.amount = o.Amount;
          if (o.CloseDate != null) {
            Integer past = o.CloseDate.daysBetween(Date.today());
            r.attentionDays = past > 0 ? past : 0;
            r.attentionLabel = past > 0
              ? past + ' d overdue'
              : 'Closes in ' + (-past) + ' d';
          } else {
            r.attentionLabel = 'No close date';
          }
          Boolean pastClose = r.attentionDays != null && r.attentionDays > 0;
          r.attentionVariant = pastClose ? 'critical' : 'ok';
          // For a mandate, staleness is time spent past its close date, so it lands in
          // the same cohorts as a contact gap and the list stays one scale.
          r.cohort = cohortFor(
            o.CloseDate == null ? null : (pastClose ? r.attentionDays : 0)
          );
          r.value = o.Amount;
          r.applyRelation(book.opportunityRelation(o.Id, o.OwnerId));
          out.rows.add(r);
        }
      }

      out.rows.sort();
      out.shown = out.rows.size();

      // Counted over what is listed, so the bar always describes what is on screen.
      out.cohorts = new List<CohortCount>();
      Map<String, Integer> tally = new Map<String, Integer>();
      for (UnifiedRow r : out.rows) {
        String c = r.cohort == null ? COHORT_RECENT : r.cohort;
        tally.put(c, tally.containsKey(c) ? tally.get(c) + 1 : 1);
      }
      for (String c : COHORT_KEYS) {
        out.cohorts.add(
          new CohortCount(c, tally.containsKey(c) ? tally.get(c) : 0)
        );
      }

      // What each recency choice would leave, for the contact type asked about, so the
      // dropdown can show its counts before the advisor switches.
      String recencyType = String.isNotBlank(cohortFilter) &&
        cohortFilter.contains('|')
        ? cohortFilter.substringAfter('|')
        : '';
      String recencySuffix = String.isBlank(recencyType)
        ? ''
        : '|' + recencyType;
      out.recency = new List<CohortCount>();
      Integer customers = 0;
      for (UnifiedRow r : out.rows) {
        if (isCustomer(r.recordType)) {
          customers++;
        }
      }
      out.recency.add(new CohortCount('', customers));
      for (
        String key : new List<String>{ RECENCY_3M, RECENCY_6M, RECENCY_12M }
      ) {
        Integer n = 0;
        for (UnifiedRow r : out.rows) {
          if (
            isCustomer(r.recordType) && passesRecency(r, key + recencySuffix)
          ) {
            n++;
          }
        }
        out.recency.add(new CohortCount(key, n));
      }

      if (String.isNotBlank(cohortFilter)) {
        List<UnifiedRow> kept = new List<UnifiedRow>();
        for (UnifiedRow r : out.rows) {
          if (passesRecency(r, cohortFilter)) {
            kept.add(r);
          }
        }
        // `shown` stays the number loaded, so "Showing X of Y" only ever reports the
        // 500-row cap — never a filter the advisor chose on purpose.
        out.rows = kept;
      }
      return out;
    } catch (Exception e) {
      throw auraError('Failed to load the list: ' + e.getMessage());
    }
  }

  /**
   * People and companies in the advisor's book — the records a follow-up actually lands
   * on. Owned, and in the team scopes also those the advisor is on the account team of.
   *
   * Ranked by the household's AUM, because that is the one money figure populated in
   * this org: FinServ__AUM__c is set on 25 of Jonas Abraham's 614 person accounts, while
   * FF_AllAssetsTotalHH__c covers the households they belong to. A member of a 102M
   * household outranks a member of a 2M one, which is the judgement an advisor makes
   * anyway.
   */
  private static List<UnifiedRow> accountRows(
    AdvisorCockpitScope book,
    Boolean wantPeople,
    Boolean wantBusinesses,
    String term
  ) {
    List<UnifiedRow> rows = new List<UnifiedRow>();
    if (!wantPeople && !wantBusinesses) {
      return rows;
    }
    Id ownedId = book.ownedId;
    Id excludedOwnerId = book.excludedOwnerId;
    Set<Id> teamAccountIds = book.teamAccountIds();

    List<Account> accounts = term == null
      ? [
          SELECT
            Id,
            Name,
            IsPersonAccount,
            Type,
            LastActivityDate,
            RelatedHouseholdAccount__c,
            OwnerId,
            Doc_Expires_In__c,
            PersonBirthdate,
            Date_of_Birth__c
          FROM Account
          WHERE
            (OwnerId = :ownedId
            OR Id IN :teamAccountIds)
            AND OwnerId != :excludedOwnerId
            AND (IsPersonAccount = TRUE
            OR RecordType.DeveloperName = :BUSINESS_RT)
          WITH USER_MODE
          ORDER BY LastActivityDate ASC NULLS FIRST
          LIMIT 500
        ]
      : [
          SELECT
            Id,
            Name,
            IsPersonAccount,
            Type,
            LastActivityDate,
            RelatedHouseholdAccount__c,
            OwnerId,
            Doc_Expires_In__c,
            PersonBirthdate,
            Date_of_Birth__c
          FROM Account
          WHERE
            (OwnerId = :ownedId
            OR Id IN :teamAccountIds)
            AND OwnerId != :excludedOwnerId
            AND (IsPersonAccount = TRUE
            OR RecordType.DeveloperName = :BUSINESS_RT)
            AND Name LIKE :term
          WITH USER_MODE
          ORDER BY LastActivityDate ASC NULLS FIRST
          LIMIT 500
        ];
    if (accounts.isEmpty()) {
      return rows;
    }

    // The household each account belongs to, for the value it inherits.
    Set<String> hhIdStrings = new Set<String>();
    for (Account a : accounts) {
      if (String.isNotBlank(a.RelatedHouseholdAccount__c)) {
        hhIdStrings.add(a.RelatedHouseholdAccount__c.trim());
      }
    }
    Map<Id, Account> households = new Map<Id, Account>();
    if (!hhIdStrings.isEmpty()) {
      Set<Id> hhIds = new Set<Id>();
      for (String raw : hhIdStrings) {
        Id hhId = toAccountId(raw);
        if (hhId != null) {
          hhIds.add(hhId);
        }
      }
      if (!hhIds.isEmpty()) {
        households = new Map<Id, Account>(
          [
            SELECT Id, Name, FF_AllAssetsTotalHH__c
            FROM Account
            WHERE Id IN :hhIds
            WITH USER_MODE
          ]
        );
      }
    }

    // The same contact definition and type split as households, read off the account
    // itself. LastActivityDate cannot serve: it counts plain tasks, carries no type and
    // never sees archived rows.
    Map<Id, LastContact> contacts = lastContactByAccount(
      new Map<Id, Account>(accounts).keySet()
    );

    for (Account a : accounts) {
      Boolean isPerson = a.IsPersonAccount;
      if (isPerson && !wantPeople) {
        continue;
      }
      if (!isPerson && !wantBusinesses) {
        continue;
      }
      UnifiedRow r = new UnifiedRow();
      r.id = a.Id;
      r.url = '/' + a.Id;
      r.recordType = isPerson ? TYPE_PERSON : TYPE_BUSINESS;
      r.typeLabel = isPerson ? 'Person Account' : 'Business Account';
      r.name = a.Name;
      Account hh = households.get(toAccountId(a.RelatedHouseholdAccount__c));
      r.subtitle = hh != null ? hh.Name : a.Type;
      r.segment = segmentOf(a.Type);
      r.value = hh == null ? null : hh.FF_AllAssetsTotalHH__c;
      LastContact lc = contacts.get(a.Id);
      applyContact(r, lc);
      r.attentionLabel = lc == null
        ? 'Never contacted'
        : r.attentionDays + ' d since contact';
      if (a.Doc_Expires_In__c != null) {
        applyReview(r, new Review(a.Doc_Expires_In__c.intValue(), null));
      }
      if (isPerson) {
        applyBirthday(r, birthdateOf(a));
      }
      r.applyRelation(book.accountRelation(a.Id, a.OwnerId));
      rows.add(r);
    }
    return rows;
  }

  /**
   * Customers are Account.Type "Customer"; prospects are its three prospect values. Every
   * other type — Other, Terminated agreement, suppliers, blank — is "other".
   */
  @TestVisible
  private static String segmentOf(String accountType) {
    if (accountType == CUSTOMER_TYPE) {
      return SEGMENT_CUSTOMER;
    }
    if (accountType != null && PROSPECT_TYPES.contains(accountType)) {
      return SEGMENT_PROSPECT;
    }
    return SEGMENT_OTHER;
  }

  // ── Annual review ─────────────────────────────────────────────────────────

  /**
   * The annual review expiry per household: the soonest of the household's own
   * Doc_Expires_In__c and every member's, because one member's lapsed documentation
   * blocks trading for that member whatever the household says. The formula field is
   * read as it is (days left, negative once expired), so the cockpit always agrees with
   * the automation that sets Trading Status.
   */
  @TestVisible
  private static Map<Id, Review> reviewByHousehold(Set<Id> householdIds) {
    Map<Id, Review> out = new Map<Id, Review>();
    if (householdIds == null || householdIds.isEmpty()) {
      return out;
    }
    Map<Id, Set<Id>> memberToHouseholds = memberMap(householdIds);
    Set<Id> ids = new Set<Id>(householdIds);
    ids.addAll(memberToHouseholds.keySet());
    for (Account a : [
      SELECT Id, Name, Doc_Expires_In__c
      FROM Account
      WHERE Id IN :ids AND Doc_Closed_Date__c != NULL
      WITH USER_MODE
    ]) {
      if (a.Doc_Expires_In__c == null) {
        continue;
      }
      Integer days = a.Doc_Expires_In__c.intValue();
      Set<Id> targets = new Set<Id>();
      if (householdIds.contains(a.Id)) {
        targets.add(a.Id);
      }
      if (memberToHouseholds.containsKey(a.Id)) {
        targets.addAll(memberToHouseholds.get(a.Id));
      }
      for (Id hhId : targets) {
        Review current = out.get(hhId);
        if (current == null || days < current.days) {
          out.put(hhId, new Review(days, a.Id == hhId ? null : a.Name));
        }
      }
    }
    return out;
  }

  private static void applyReview(UnifiedRow r, Review rev) {
    if (rev == null) {
      return;
    }
    r.reviewDays = rev.days;
    r.reviewDate = Date.today().addDays(rev.days);
    r.reviewSource = rev.source;
  }

  // ── Birthdays ─────────────────────────────────────────────────────────────

  /** PersonBirthdate, falling back to the org's own Date_of_Birth__c. */
  private static Date birthdateOf(Account a) {
    return a.PersonBirthdate != null ? a.PersonBirthdate : a.Date_of_Birth__c;
  }

  /**
   * The next birthday on or after `fromDay`. A 29 February birthday falls on 28 February
   * in other years, which is when it is celebrated in practice.
   */
  @TestVisible
  private static Date nextBirthday(Date birthdate, Date fromDay) {
    if (birthdate == null || fromDay == null) {
      return null;
    }
    Date candidate = birthdayIn(birthdate, fromDay.year());
    if (candidate < fromDay) {
      candidate = birthdayIn(birthdate, fromDay.year() + 1);
    }
    return candidate;
  }

  private static Date birthdayIn(Date birthdate, Integer year) {
    Integer day = birthdate.day();
    if (birthdate.month() == 2 && day == 29 && !Date.isLeapYear(year)) {
      day = 28;
    }
    return Date.newInstance(year, birthdate.month(), day);
  }

  private static void applyBirthday(UnifiedRow r, Date birthdate) {
    if (birthdate == null) {
      return;
    }
    r.birthdate = birthdate;
    // 1 January is a year-only placeholder in this org; see getBirthdays.
    if (birthdate.month() == 1 && birthdate.day() == 1) {
      return;
    }
    Date next = nextBirthday(birthdate, Date.today());
    r.birthdayInDays = Date.today().daysBetween(next);
    r.turningAge = next.year() - birthdate.year();
  }

  private static Map<Id, Integer> memberCounts(Set<Id> householdIds) {
    Map<Id, Integer> out = new Map<Id, Integer>();
    for (AggregateResult ar : [
      SELECT AccountId hh, COUNT(Id) n
      FROM AccountContactRelation
      WHERE
        AccountId IN :householdIds
        AND FinServ__PrimaryGroup__c = TRUE
        AND IsActive = TRUE
      WITH USER_MODE
      GROUP BY AccountId
    ]) {
      out.put((Id) ar.get('hh'), (Integer) ar.get('n'));
    }
    return out;
  }

  // ── Work queue ────────────────────────────────────────────────────────────

  /**
   * A finite week's work, grouped by why each item is here.
   *
   * The ranked list answers "who is most neglected"; in this org that is everyone, so it
   * never converges into something a person can finish. This answers "what do I do now"
   * instead: a capped set, grouped by reason, ordered by money at risk inside each group
   * — the 102M household nobody has called outranks the 2M one, which is the judgement
   * an advisor would make anyway.
   */
  @AuraEnabled(cacheable=true)
  public static WorkQueue getWorkQueue(String scope, String advisorId) {
    try {
      Id ownerId = effectiveOwnerId(advisorId);
      AdvisorCockpitScope book = AdvisorCockpitScope.of(scope, ownerId);
      Id ownedId = book.ownedId;
      Id excludedOwnerId = book.excludedOwnerId;
      Set<Id> teamOppIds = book.teamOpportunityIds();
      WorkQueue q = new WorkQueue();
      q.groups = new List<QueueGroup>();
      q.total = 0;

      // 1. Open mandates past their close date, biggest first. LastStageChangeInDays is
      //    a standard field and says how long it has sat where it is — "stuck in First
      //    Meeting for 444 days" is a sharper statement than "444 days overdue".
      QueueGroup money = newGroup(
        'Opportunities',
        'Opportunities past their close date',
        TYPE_MANDATE
      );
      for (Opportunity o : [
        SELECT
          Id,
          Name,
          StageName,
          Amount,
          CloseDate,
          LastStageChangeInDays,
          AccountId,
          Account.Name,
          OwnerId
        FROM Opportunity
        WHERE
          IsClosed = FALSE
          AND (OwnerId = :ownedId
          OR Id IN :teamOppIds)
          AND OwnerId != :excludedOwnerId
          AND CloseDate < TODAY
        WITH USER_MODE
        ORDER BY Amount DESC NULLS LAST
        LIMIT 8
      ]) {
        QueueItem i = new QueueItem();
        i.id = o.Id;
        i.recordType = TYPE_MANDATE;
        i.typeLabel = 'Opportunity';
        i.title = o.AccountId == null ? o.Name : o.Account.Name;
        i.value = o.Amount;
        Integer stuck = o.LastStageChangeInDays == null
          ? null
          : o.LastStageChangeInDays;
        i.detail = stuck == null
          ? 'In ' + o.StageName
          : 'Stuck in ' + o.StageName + ' for ' + stuck + ' days';
        i.ageDays = o.CloseDate.daysBetween(Date.today());
        i.ageLabel = i.ageDays + ' d past close';
        i.applyRelation(book.opportunityRelation(o.Id, o.OwnerId));
        money.items.add(i);
      }
      addGroup(q, money);

      // 2. Households with no recorded contact at all, most valuable first.
      Set<Id> hhIds = book.householdIds();
      Map<Id, LastContact> recency = lastContactByHousehold(hhIds);
      Set<Id> neverIds = new Set<Id>();
      for (Id hhId : hhIds) {
        if (!recency.containsKey(hhId)) {
          neverIds.add(hhId);
        }
      }
      QueueGroup never = newGroup(
        'Customers you have never spoken to',
        'Households with no call, event or email on the household or any member',
        TYPE_HOUSEHOLD
      );
      if (!neverIds.isEmpty()) {
        for (Account a : [
          SELECT Id, Name, Type, FF_AllAssetsTotalHH__c
          FROM Account
          WHERE Id IN :neverIds
          WITH USER_MODE
          ORDER BY FF_AllAssetsTotalHH__c DESC NULLS LAST
          LIMIT 8
        ]) {
          QueueItem i = new QueueItem();
          i.id = a.Id;
          i.recordType = TYPE_HOUSEHOLD;
          i.typeLabel = 'Household';
          i.title = a.Name;
          i.value = a.FF_AllAssetsTotalHH__c;
          i.detail = a.Type == null ? 'Never contacted' : a.Type;
          i.ageLabel = 'Never contacted';
          i.applyRelation(book.householdRelation(a.Id));
          never.items.add(i);
        }
      }
      addGroup(q, never);

      // 2b. Annual reviews: documentation expired or expiring in the next 45 days,
      //     soonest first. Read from Doc_Expires_In__c — the field that blocks trading
      //     when it runs out — on the household or any of its members.
      QueueGroup reviews = newGroup(
        'Annual reviews due',
        'Households whose annual review documentation has expired or expires within ' +
          REVIEW_HORIZON_DAYS +
          ' days',
        TYPE_HOUSEHOLD
      );
      Map<Id, Review> dueReviews = new Map<Id, Review>();
      Map<Id, Review> allReviews = reviewByHousehold(hhIds);
      for (Id reviewedId : allReviews.keySet()) {
        Review rev = allReviews.get(reviewedId);
        if (rev.days <= REVIEW_HORIZON_DAYS) {
          dueReviews.put(reviewedId, rev);
        }
      }
      if (!dueReviews.isEmpty()) {
        List<ReviewItem> sorted = new List<ReviewItem>();
        Set<Id> dueIds = dueReviews.keySet();
        for (Account a : [
          SELECT Id, Name, FF_AllAssetsTotalHH__c
          FROM Account
          WHERE Id IN :dueIds
          WITH USER_MODE
        ]) {
          sorted.add(new ReviewItem(a, dueReviews.get(a.Id)));
        }
        sorted.sort();
        for (Integer n = 0; n < sorted.size() && n < 8; n++) {
          ReviewItem ri = sorted[n];
          QueueItem i = new QueueItem();
          i.id = ri.account.Id;
          i.recordType = TYPE_HOUSEHOLD;
          i.typeLabel = 'Household';
          i.title = ri.account.Name;
          i.value = ri.account.FF_AllAssetsTotalHH__c;
          Integer days = ri.review.days;
          // No ageDays: it means "days since" elsewhere, and a review lies ahead.
          i.status = 'review';
          i.reviewDays = days;
          i.detail = ri.review.source == null
            ? 'Annual review ' + Date.today().addDays(days).format()
            : 'Annual review ' +
              Date.today().addDays(days).format() +
              ' · ' +
              ri.review.source;
          i.ageLabel = days < 0
            ? 'Expired ' + (-days) + ' d ago'
            : days == 0 ? 'Expires today' : 'Expires in ' + days + ' d';
          i.applyRelation(book.householdRelation(ri.account.Id));
          reviews.items.add(i);
        }
      }
      addGroup(q, reviews);

      // 3. Leads with nothing logged, oldest first.
      QueueGroup cold = newGroup(
        'Leads going cold',
        'Open leads with no activity recorded',
        TYPE_PROSPECT
      );
      for (Lead l : [
        SELECT Id, Name, Company, Status, CreatedDate, LastActivityDate
        FROM Lead
        WHERE
          IsConverted = FALSE
          AND OwnerId = :ownedId
          AND LastActivityDate = NULL
        WITH USER_MODE
        ORDER BY CreatedDate ASC
        LIMIT 5
      ]) {
        QueueItem i = new QueueItem();
        i.id = l.Id;
        i.recordType = TYPE_PROSPECT;
        i.typeLabel = 'Lead';
        i.title = l.Name;
        i.detail = firstNonBlank(l.Company, l.Status);
        i.ageDays = l.CreatedDate == null
          ? null
          : l.CreatedDate.date().daysBetween(Date.today());
        i.ageLabel = i.ageDays + ' d old, nothing logged';
        i.applyRelation(book.leadRelation());
        cold.items.add(i);
      }
      addGroup(q, cold);

      // 4. Tasks the advisor already committed to and has not closed.
      QueueGroup tasks = newGroup(
        'Tasks past their due date',
        'Open tasks whose due date has passed',
        TYPE_TASK
      );
      for (Task t : [
        SELECT Id, Subject, ActivityDate, WhatId, What.Name
        FROM Task
        WHERE
          IsClosed = FALSE
          AND OwnerId = :ownerId
          AND ActivityDate != NULL
          AND ActivityDate <= TODAY
        WITH USER_MODE
        ORDER BY ActivityDate ASC
        LIMIT 6
      ]) {
        QueueItem i = new QueueItem();
        i.id = t.Id;
        i.recordType = 'task';
        i.typeLabel = 'Task';
        i.title = String.isBlank(t.Subject) ? '(No subject)' : t.Subject;
        i.detail = t.WhatId == null ? null : t.What.Name;
        i.ageDays = t.ActivityDate.daysBetween(Date.today());
        i.ageLabel = i.ageDays + ' d overdue';
        tasks.items.add(i);
      }
      addGroup(q, tasks);

      // Progress: what the advisor has actually logged this week. Across the whole org
      // only a couple of tasks a week get created, so this number starting near zero is
      // the honest picture, not a bug.
      q.doneThisWeek = [
        SELECT COUNT()
        FROM Task
        WHERE OwnerId = :ownerId AND CreatedDate = THIS_WEEK
        WITH USER_MODE
      ];
      return q;
    } catch (Exception e) {
      throw auraError('Failed to load the work queue: ' + e.getMessage());
    }
  }

  // ── Birthdays ─────────────────────────────────────────────────────────────

  /**
   * Person Accounts in the book with a birthday in the next `days` days (default 28, so
   * an advisor has four weeks to prepare), soonest first, each with its relation.
   *
   * Reads PersonBirthdate, falling back to Date_of_Birth__c. The birth months the window
   * covers are filtered in SOQL; the exact day is worked out here, so the window works
   * across a year end and a 29 February birthday falls on 28 February in other years.
   *
   * 1 January is left out: 187 of one advisor's 409 birthdates sit on it, which is a
   * year-only placeholder, not a birthday. How many were left out is returned so the UI
   * can say so rather than silently look complete.
   */
  @AuraEnabled(cacheable=true)
  public static Birthdays getBirthdays(
    String scope,
    String advisorId,
    Integer days
  ) {
    try {
      Integer window = days == null ||
        days <= 0 ||
        days > 366
        ? BIRTHDAY_DAYS
        : days;
      Id ownerId = effectiveOwnerId(advisorId);
      AdvisorCockpitScope book = AdvisorCockpitScope.of(scope, ownerId);
      Id ownedId = book.ownedId;
      Id excludedOwnerId = book.excludedOwnerId;
      Set<Id> teamAccountIds = book.teamAccountIds();

      Date today = Date.today();
      Date until = today.addDays(window);
      Set<Integer> months = new Set<Integer>();
      for (Date d = today; d <= until; d = d.addMonths(1).toStartOfMonth()) {
        months.add(d.month());
      }
      months.add(until.month());

      Birthdays out = new Birthdays();
      out.days = window;
      out.rows = new List<BirthdayRow>();
      out.placeholderCount = 0;
      Set<String> hhIdStrings = new Set<String>();
      List<Account> found = [
        SELECT
          Id,
          Name,
          OwnerId,
          PersonBirthdate,
          Date_of_Birth__c,
          RelatedHouseholdAccount__c
        FROM Account
        WHERE
          IsPersonAccount = TRUE
          AND (OwnerId = :ownedId
          OR Id IN :teamAccountIds)
          AND OwnerId != :excludedOwnerId
          AND (CALENDAR_MONTH(PersonBirthdate) IN :months
          OR (PersonBirthdate = NULL
          AND CALENDAR_MONTH(Date_of_Birth__c) IN :months))
        WITH USER_MODE
        LIMIT 5000
      ];
      for (Account a : found) {
        if (String.isNotBlank(a.RelatedHouseholdAccount__c)) {
          hhIdStrings.add(a.RelatedHouseholdAccount__c.trim());
        }
      }
      Map<Id, String> householdNames = householdNamesFor(hhIdStrings);

      for (Account a : found) {
        Date born = birthdateOf(a);
        if (born == null) {
          continue;
        }
        Date next = nextBirthday(born, today);
        if (next > until) {
          continue;
        }
        if (born.month() == 1 && born.day() == 1) {
          out.placeholderCount++;
          continue;
        }
        BirthdayRow r = new BirthdayRow();
        r.id = a.Id;
        r.name = a.Name;
        r.birthdate = born;
        r.nextBirthday = next;
        r.inDays = today.daysBetween(next);
        r.turningAge = next.year() - born.year();
        r.roundAge = r.turningAge >= 30 && Math.mod(r.turningAge, 10) == 0;
        r.householdName = householdNames.get(
          toAccountId(a.RelatedHouseholdAccount__c)
        );
        AdvisorCockpitScope.Relation rel = book.accountRelation(
          a.Id,
          a.OwnerId
        );
        r.relation = rel?.kind;
        r.relationLabel = rel?.label;
        out.rows.add(r);
      }
      out.rows.sort();
      return out;
    } catch (Exception e) {
      throw auraError('Failed to load birthdays: ' + e.getMessage());
    }
  }

  private static Map<Id, String> householdNamesFor(Set<String> rawIds) {
    Map<Id, String> out = new Map<Id, String>();
    Set<Id> ids = new Set<Id>();
    for (String raw : rawIds) {
      Id hhId = toAccountId(raw);
      if (hhId != null) {
        ids.add(hhId);
      }
    }
    if (ids.isEmpty()) {
      return out;
    }
    for (Account a : [
      SELECT Id, Name
      FROM Account
      WHERE Id IN :ids
      WITH USER_MODE
    ]) {
      out.put(a.Id, a.Name);
    }
    return out;
  }

  private static QueueGroup newGroup(
    String title,
    String subtitle,
    String recordType
  ) {
    QueueGroup g = new QueueGroup();
    g.title = title;
    g.subtitle = subtitle;
    g.recordType = recordType;
    g.items = new List<QueueItem>();
    return g;
  }

  private static void addGroup(WorkQueue q, QueueGroup g) {
    if (g.items.isEmpty()) {
      return;
    }
    g.count = g.items.size();
    q.total += g.count;
    q.groups.add(g);
  }

  // ── Write-back ────────────────────────────────────────────────────────────

  /**
   * Retires this user's cached last-contact rollup. The components call it before a
   * Refresh, and after record saves made through Lightning Data Service (task completion,
   * due dates), which do not pass through the write methods below.
   */
  @AuraEnabled
  public static void clearCache() {
    AdvisorCockpitCache.invalidate();
  }

  /**
   * Log a completed touchpoint against a record.
   *
   * The reason the cockpit writes at all: 2 Tasks were created org-wide in the last
   * seven days, so every "never contacted" and "686 days overdue" this view surfaces is
   * partly an artefact of nothing being recorded. A read-only cockpit can rank that
   * neglect forever without reducing it.
   *
   * Not cacheable, and `with sharing` plus the explicit CRUD check below means a viewer
   * can only log against a record they could already edit.
   *
   * `kind` decides where the touchpoint lands when contact is split by type: `call` and
   * `email` are completed Tasks with that TaskSubtype (a subtype can only be set on
   * insert), `meeting` is a past Event of 30 minutes ending now. Blank means call.
   */
  @AuraEnabled
  public static String logTouchpoint(
    String recordId,
    String subject,
    String note,
    String kind
  ) {
    try {
      if (String.isBlank(recordId)) {
        throw auraError('No record to log against.');
      }
      Id rid = (Id) recordId;
      String title = String.isBlank(subject) ? 'Logged from cockpit' : subject;
      if (KIND_MEETING.equalsIgnoreCase(kind)) {
        return logMeeting(rid, title, note);
      }
      if (!Schema.sObjectType.Task.isCreateable()) {
        throw auraError('You do not have permission to log activity.');
      }
      Task t = new Task();
      t.Subject = title;
      t.Description = note;
      t.Status = 'Completed';
      t.ActivityDate = Date.today();
      t.TaskSubtype = KIND_EMAIL.equalsIgnoreCase(kind) ? 'Email' : 'Call';
      linkTask(t, rid);
      Database.insert(t, AccessLevel.USER_MODE);
      AdvisorCockpitCache.invalidate();
      return t.Id;
    } catch (DmlException e) {
      throw auraError('Could not log the touchpoint: ' + e.getDmlMessage(0));
    } catch (Exception e) {
      throw auraError('Could not log the touchpoint: ' + e.getMessage());
    }
  }

  /** A meeting that already happened: a 30-minute Event ending now, on the same links. */
  private static String logMeeting(Id rid, String subject, String note) {
    if (!Schema.sObjectType.Event.isCreateable()) {
      throw auraError('You do not have permission to log a meeting.');
    }
    Task links = new Task();
    linkTask(links, rid);
    Datetime endsAt = Datetime.now();
    Event e = new Event();
    e.Subject = subject;
    e.Description = note;
    e.StartDateTime = endsAt.addMinutes(-30);
    e.EndDateTime = endsAt;
    e.WhatId = links.WhatId;
    e.WhoId = links.WhoId;
    Database.insert(e, AccessLevel.USER_MODE);
    AdvisorCockpitCache.invalidate();
    return e.Id;
  }

  /**
   * Point a task at the record the advisor chose. A Lead can only be a WhoId. A person
   * account is set as both WhatId and WhoId (its person contact), so the task shows on
   * the person's activity as well as the account's — which is where an advisor looks.
   */
  @TestVisible
  private static void linkTask(Task t, Id rid) {
    if (rid.getSobjectType() == Lead.SObjectType) {
      t.WhoId = rid;
      return;
    }
    t.WhatId = rid;
    if (rid.getSobjectType() == Account.SObjectType) {
      for (Account a : [
        SELECT PersonContactId
        FROM Account
        WHERE Id = :rid AND IsPersonAccount = TRUE
        WITH USER_MODE
        LIMIT 1
      ]) {
        t.WhoId = a.PersonContactId;
      }
    }
  }

  /**
   * Move a meeting to a new start, keeping its length. Reads the current times first so
   * the end moves with the start; sending the start alone would be rejected whenever the
   * new start lands after the old end.
   */
  @AuraEnabled
  public static String rescheduleEvent(String eventId, Datetime startDateTime) {
    try {
      if (String.isBlank(eventId) || startDateTime == null) {
        throw auraError('Choose a new date and time.');
      }
      List<Event> found = [
        SELECT Id, StartDateTime, EndDateTime, IsAllDayEvent
        FROM Event
        WHERE Id = :eventId
        WITH USER_MODE
        LIMIT 1
      ];
      if (found.isEmpty()) {
        throw auraError('This meeting is no longer available.');
      }
      Event current = found[0];
      Long lengthMs = current.StartDateTime == null ||
        current.EndDateTime == null
        ? 60L * 60L * 1000L
        : current.EndDateTime.getTime() - current.StartDateTime.getTime();
      Event e = new Event(Id = current.Id);
      if (current.IsAllDayEvent == true) {
        // An all-day event is moved by day; its times are not meaningful.
        e.ActivityDate = startDateTime.date();
      } else {
        e.StartDateTime = startDateTime;
        e.EndDateTime = Datetime.newInstance(
          startDateTime.getTime() + lengthMs
        );
      }
      Database.update(e, AccessLevel.USER_MODE);
      AdvisorCockpitCache.invalidate();
      return e.Id;
    } catch (DmlException e) {
      throw auraError(
        'Could not reschedule the meeting: ' + e.getDmlMessage(0)
      );
    } catch (AuraHandledException e) {
      throw e;
    } catch (Exception e) {
      throw auraError('Could not reschedule the meeting: ' + e.getMessage());
    }
  }

  // ── Record detail ─────────────────────────────────────────────────────────

  /**
   * Everything the focus view's right-hand panel shows for one record.
   *
   * Takes no advisorId and performs no ownership check — deliberately. For a by-Id read,
   * `with sharing` plus USER_MODE already decides what the caller may see. An extra
   * ownership gate would break team scope, because householdsInScope returns households
   * the advisor does not own, so clicking a teammate's card would be rejected. View-as
   * changes which list you browse, never what a record read may return.
   */
  @AuraEnabled(cacheable=true)
  public static RecordDetail getRecordDetail(
    String recordType,
    String recordId
  ) {
    try {
      if (String.isBlank(recordId)) {
        return null;
      }
      Id rid = (Id) recordId;
      if (TYPE_PROSPECT.equalsIgnoreCase(recordType)) {
        return prospectDetail(rid);
      }
      if (TYPE_MANDATE.equalsIgnoreCase(recordType)) {
        return mandateDetail(rid);
      }
      if (TYPE_TASK.equalsIgnoreCase(recordType)) {
        return taskDetail(rid);
      }
      if (
        TYPE_PERSON.equalsIgnoreCase(recordType) ||
        TYPE_BUSINESS.equalsIgnoreCase(recordType)
      ) {
        return accountDetail(rid, recordType);
      }
      return householdDetail(rid);
    } catch (RecordGoneException e) {
      // Only the top-level by-Id lookup raises this. A broad QueryException catch here
      // would report a live record as deleted whenever any one of the dozen section
      // queries failed — an FLS gap would masquerade as "no longer available", which is
      // the worst possible thing to tell someone chasing a missing client.
      return null;
    } catch (Exception e) {
      throw auraError('Failed to load the record: ' + e.getMessage());
    }
  }

  private class RecordGoneException extends Exception {
  }

  /**
   * An AuraHandledException whose message survives outside Lightning. Apex reports a
   * bare AuraHandledException as "Script-thrown exception" in tests and logs, which hid
   * the real cause of every caught failure. The component still receives the same text.
   */
  @TestVisible
  private static AuraHandledException auraError(String message) {
    AuraHandledException e = new AuraHandledException(message);
    e.setMessage(message);
    return e;
  }

  private static RecordDetail householdDetail(Id hhId) {
    List<Account> found = [
      SELECT
        Id,
        Name,
        Type,
        Location__c,
        Owner.Name,
        FF_AllAssetsTotalHH__c,
        FinServ__NextInteraction__c
      FROM Account
      WHERE Id = :hhId
      WITH USER_MODE
      LIMIT 1
    ];
    if (found.isEmpty()) {
      throw new RecordGoneException();
    }
    Account a = found[0];

    RecordDetail d = new RecordDetail();
    d.recordType = TYPE_HOUSEHOLD;
    d.id = a.Id;
    d.url = '/' + a.Id;
    d.name = a.Name;
    d.subtitle = a.Owner.Name;
    d.chips = new List<DetailChip>();
    addChip(d.chips, a.Type, 'stage');
    addChip(d.chips, a.Location__c, 'muted');

    Set<Id> one = new Set<Id>{ hhId };
    Map<Id, LastContact> recency = lastContactByHousehold(one);
    LastContact lc = recency.get(hhId);
    Integer days = lc == null
      ? null
      : lc.activityDate.daysBetween(Date.today());
    d.statusVariant = statusFor(days);

    Map<Id, MandateRollup> mandates = mandatesByHousehold(one);
    MandateRollup roll = mandates.get(hhId);

    d.stats = new List<Stat>();
    d.stats.add(
      stat(
        'Total assets',
        'money',
        a.FF_AllAssetsTotalHH__c,
        'FF_AllAssetsTotalHH__c household rollup'
      )
    );
    d.stats.add(
      stat('Open opportunities', 'number', roll == null ? 0 : roll.count, null)
    );
    d.stats.add(
      stat(
        'Days since contact',
        'number',
        days,
        lc == null
          ? 'No activity found on the household or its members'
          : lc.subject
      )
    );
    // Not "next meeting": this org holds 16 future Events in total, so that stat would
    // read empty forever — the same mistake the KPI strip used to make. Account count
    // varies from 0 to over a hundred and tells the advisor how much there is to manage.
    Integer accountCount = 0;
    for (AggregateResult ar : [
      SELECT COUNT(Id) n
      FROM FinServ__FinancialAccount__c
      WHERE FinServ__Household__c = :hhId AND FinServ__Status__c != 'Closed'
      WITH USER_MODE
    ]) {
      accountCount = (Integer) ar.get('n');
    }
    d.stats.add(
      stat('Open accounts', 'number', accountCount, 'Excluding closed accounts')
    );

    d.sections = byContentFirst(
      new List<DetailSection>{
        householdMembers(hhId),
        householdAssets(hhId),
        householdMandates(hhId),
        openTasksSection(memberParents(hhId)),
        activitySection(memberParents(hhId))
      }
    );
    return d;
  }

  /**
   * Open tasks across the household and its members.
   *
   * Labelled "Open tasks", not "Tasks and compliance" as the mockup had it: there is no
   * compliance data in this org to put in such a panel, and naming it that would promise
   * something the chips cannot deliver.
   */
  private static DetailSection openTasksSection(Set<Id> parentIds) {
    DetailSection sec = newSection(
      'tasks',
      'Open tasks',
      'list',
      'No open tasks'
    );
    sec.columns = new List<String>{ 'Task', 'Due' };
    if (parentIds == null || parentIds.isEmpty()) {
      return sec;
    }
    Integer trueTotal = 0;
    for (AggregateResult ar : [
      SELECT COUNT(Id) n
      FROM Task
      WHERE IsClosed = FALSE AND WhatId IN :parentIds
      WITH USER_MODE
    ]) {
      trueTotal = (Integer) ar.get('n');
    }
    for (Task t : [
      SELECT Id, Subject, ActivityDate, Priority, Owner.Name
      FROM Task
      WHERE IsClosed = FALSE AND WhatId IN :parentIds
      WITH USER_MODE
      ORDER BY ActivityDate ASC NULLS LAST
      LIMIT 10
    ]) {
      DetailRow r = new DetailRow();
      r.id = t.Id;
      r.url = '/' + t.Id;
      r.title = String.isBlank(t.Subject) ? '(No subject)' : t.Subject;
      r.subtitle = t.Owner.Name;
      if (t.ActivityDate != null) {
        Integer overdueBy = t.ActivityDate.daysBetween(Date.today());
        r.chipLabel = overdueBy > 0
          ? overdueBy + ' d overdue'
          : 'Due in ' + (-overdueBy) + ' d';
        r.chipVariant = overdueBy > 0 ? 'critical' : 'ok';
      } else {
        r.chipLabel = 'No due date';
        r.chipVariant = 'stage';
      }
      r.cells = new List<DetailCell>();
      r.cells.add(cell('Due', 'date', t.ActivityDate));
      sec.rows.add(r);
    }
    // The header count must be the truth, not the page size.
    sec.total = trueTotal;
    if (trueTotal > sec.rows.size()) {
      sec.footnote =
        'Showing ' +
        sec.rows.size() +
        ' of ' +
        trueTotal +
        ', soonest due first.';
    }
    return sec;
  }

  /**
   * The next booked meeting. This org holds 16 future Events in total, so for almost
   * every household this is legitimately "None booked" rather than a data failure.
   */
  private static Date nextMeetingFor(Set<Id> parentIds) {
    if (parentIds == null || parentIds.isEmpty()) {
      return null;
    }
    for (Event e : [
      SELECT ActivityDate
      FROM Event
      WHERE ActivityDate >= TODAY AND WhatId IN :parentIds
      WITH USER_MODE
      ORDER BY ActivityDate ASC
      LIMIT 1
    ]) {
      return e.ActivityDate;
    }
    return null;
  }

  /** The household plus every member account, which is where activity actually lives. */
  private static Set<Id> memberParents(Id hhId) {
    Set<Id> parents = new Set<Id>{ hhId };
    parents.addAll(memberMap(new Set<Id>{ hhId }).keySet());
    return parents;
  }

  /**
   * Members and their accounts.
   *
   * The mockup showed a KYC status here. This org has no KYC data — every KYC field on
   * Account is 0% populated — so the status shown is the financial account's own
   * FinServ__Status__c (Open / Approved / Closed), which is populated on 49,736 records.
   * A member with no financial account says so rather than showing a blank chip.
   */
  private static DetailSection householdMembers(Id hhId) {
    DetailSection sec = newSection(
      'members',
      'Members and accounts',
      'list',
      'No members linked to this household'
    );
    sec.columns = new List<String>{ 'Member', 'Account', 'Status' };

    Map<Id, Contact> members = new Map<Id, Contact>();
    Map<Id, String> roleByContact = new Map<Id, String>();
    // Both member edges, not just ACR: 14 of 25 sampled households hold their financial
    // accounts under companies linked by RelatedHouseholdAccount__c, and bucketing only
    // by ACR person accounts threw every one of those rows away.
    Set<Id> memberAccountIds = new Set<Id>(
      memberMap(new Set<Id>{ hhId }).keySet()
    );
    for (AccountContactRelation acr : [
      SELECT
        Id,
        Roles,
        Contact.Id,
        Contact.Name,
        Contact.Email,
        Contact.MobilePhone,
        Contact.Phone,
        Contact.FinServ__Age__c,
        Contact.AccountId
      FROM AccountContactRelation
      WHERE
        AccountId = :hhId
        AND FinServ__PrimaryGroup__c = TRUE
        AND IsActive = TRUE
      WITH USER_MODE
      ORDER BY Contact.Name
      LIMIT 25
    ]) {
      members.put(acr.Contact.Id, acr.Contact);
      roleByContact.put(acr.Contact.Id, acr.Roles);
      if (acr.Contact.AccountId != null) {
        memberAccountIds.add(acr.Contact.AccountId);
      }
    }

    // Financial accounts hang off the household or off any member account.
    Map<Id, String> ownerNames = new Map<Id, String>();
    for (Account a : [
      SELECT Id, Name
      FROM Account
      WHERE Id IN :memberAccountIds
      WITH USER_MODE
    ]) {
      ownerNames.put(a.Id, a.Name);
    }

    Map<Id, List<FinServ__FinancialAccount__c>> accountsByOwner = new Map<Id, List<FinServ__FinancialAccount__c>>();
    Integer accountTotal = 0;
    for (AggregateResult ar : [
      SELECT COUNT(Id) n
      FROM FinServ__FinancialAccount__c
      WHERE
        (FinServ__Household__c = :hhId
        OR FinServ__PrimaryOwner__c IN :memberAccountIds)
        AND FinServ__Status__c != 'Closed'
      WITH USER_MODE
    ]) {
      accountTotal = (Integer) ar.get('n');
    }
    for (FinServ__FinancialAccount__c fa : [
      SELECT
        Id,
        Name,
        FinServ__Status__c,
        FinServ__FinancialAccountType__c,
        FinServ__Balance__c,
        FinServ__PrimaryOwner__c
      FROM FinServ__FinancialAccount__c
      WHERE
        (FinServ__Household__c = :hhId
        OR FinServ__PrimaryOwner__c IN :memberAccountIds)
        AND FinServ__Status__c != 'Closed'
      WITH USER_MODE
      ORDER BY FinServ__Balance__c DESC NULLS LAST
      LIMIT 50
    ]) {
      Id owner = fa.FinServ__PrimaryOwner__c;
      if (!accountsByOwner.containsKey(owner)) {
        accountsByOwner.put(owner, new List<FinServ__FinancialAccount__c>());
      }
      accountsByOwner.get(owner).add(fa);
    }

    Set<Id> rendered = new Set<Id>();
    for (Contact c : members.values()) {
      List<FinServ__FinancialAccount__c> accs = c.AccountId == null
        ? null
        : accountsByOwner.get(c.AccountId);
      if (accs == null || accs.isEmpty()) {
        sec.rows.add(
          memberRow(c.Id, c.AccountId, c.Name, roleByContact.get(c.Id), null)
        );
        continue;
      }
      rendered.add(c.AccountId);
      for (FinServ__FinancialAccount__c fa : accs) {
        sec.rows.add(
          memberRow(c.Id, c.AccountId, c.Name, roleByContact.get(c.Id), fa)
        );
      }
    }
    // Owners with no ACR contact — typically the family's companies. Fetched, so shown.
    for (Id owner : accountsByOwner.keySet()) {
      if (owner == null || rendered.contains(owner)) {
        continue;
      }
      String name = ownerNames.containsKey(owner)
        ? ownerNames.get(owner)
        : 'Linked account';
      for (FinServ__FinancialAccount__c fa : accountsByOwner.get(owner)) {
        sec.rows.add(memberRow(null, owner, name, 'Linked', fa));
      }
    }

    sec.total = sec.rows.size();
    sec.footnote = accountTotal == 0
      ? 'No financial accounts linked.'
      : accountTotal +
        (accountTotal == 1 ? ' account' : ' accounts') +
        ' linked.';
    return sec;
  }

  private static DetailRow memberRow(
    Id contactId,
    Id accountId,
    String name,
    String role,
    FinServ__FinancialAccount__c fa
  ) {
    DetailRow r = new DetailRow();
    // id and url must agree: these are person-account contacts, whose Contact Id has no
    // viewable record page, so both point at the account.
    r.id = accountId != null ? accountId : contactId;
    r.url = '/' + r.id;
    r.title = name;
    if (fa == null) {
      r.subtitle = 'No financial account';
      r.chipLabel = role;
      r.chipVariant = 'stage';
    } else {
      r.subtitle = firstNonBlank(fa.FinServ__FinancialAccountType__c, fa.Name);
      r.chipLabel = fa.FinServ__Status__c;
      r.chipVariant = 'ok';
    }
    r.cells = new List<DetailCell>();
    r.cells.add(
      cell('Balance', 'money', fa == null ? null : fa.FinServ__Balance__c)
    );
    return r;
  }

  /**
   * Assets and liabilities.
   *
   * The row list is capped, so the cap must not change the arithmetic or hide one side of
   * the balance. Sorting by amount descending dropped liabilities first — a household with
   * 37 rows lost a -110M mortgage and the visible rows then contradicted the headline by
   * 114M. So: the true count and the true net come from an aggregate over every row, the
   * rows shown are ordered by absolute size, and the section says how many of how many.
   */
  private static DetailSection householdAssets(Id hhId) {
    DetailSection sec = newSection(
      'assets',
      'Assets and liabilities',
      'table',
      'No assets or liabilities recorded'
    );
    sec.columns = new List<String>{ 'Item', 'Category', 'Amount' };

    Integer trueTotal = 0;
    Decimal net = 0;
    for (AggregateResult ar : [
      SELECT COUNT(Id) n, SUM(FinServ__Amount__c) total
      FROM FinServ__AssetsAndLiabilities__c
      WHERE FinServ__Household__c = :hhId
      WITH USER_MODE
    ]) {
      trueTotal = (Integer) ar.get('n');
      net = (Decimal) ar.get('total');
    }
    if (trueTotal == 0) {
      return sec;
    }

    for (FinServ__AssetsAndLiabilities__c al : [
      SELECT
        Id,
        Name,
        FinServ__Amount__c,
        FinServ__AssetsAndLiabilitiesType__c,
        AssetorLiabilityType__c,
        FF_Category__c
      FROM FinServ__AssetsAndLiabilities__c
      WHERE FinServ__Household__c = :hhId
      WITH USER_MODE
      ORDER BY FinServ__Amount__c DESC NULLS LAST
      LIMIT 40
    ]) {
      DetailRow r = new DetailRow();
      r.id = al.Id;
      r.url = '/' + al.Id;
      r.title = firstNonBlank(al.FinServ__AssetsAndLiabilitiesType__c, al.Name);
      r.subtitle = al.AssetorLiabilityType__c;
      r.chipLabel = al.FF_Category__c;
      r.chipVariant = 'mandate';
      r.cells = new List<DetailCell>();
      r.cells.add(cell('Amount', 'money', al.FinServ__Amount__c));
      sec.rows.add(r);
    }

    sec.total = trueTotal;
    sec.footnote = sec.rows.size() < trueTotal
      ? 'Showing ' +
        sec.rows.size() +
        ' of ' +
        trueTotal +
        ' items. Net across all items: ' +
        formatNet(net) +
        '.'
      : 'Net across all items: ' + formatNet(net) + '.';
    return sec;
  }

  /** Apex only formats here because the string is prose inside a footnote. */
  private static String formatNet(Decimal net) {
    if (net == null) {
      return 'not recorded';
    }
    return 'NOK ' + net.setScale(0).format();
  }

  private static DetailSection householdMandates(Id hhId) {
    DetailSection sec = newSection(
      'mandates',
      'Open opportunities',
      'table',
      'No open opportunities for this household'
    );
    sec.columns = new List<String>{ 'Opportunity', 'Stage', 'Amount', 'Close' };
    for (Opportunity o : [
      SELECT Id, Name, StageName, Amount, CloseDate, AccountId, Account.Name
      FROM Opportunity
      WHERE IsClosed = FALSE AND FinServ__Household__c = :hhId
      WITH USER_MODE
      ORDER BY CloseDate ASC NULLS LAST
      LIMIT 25
    ]) {
      DetailRow r = new DetailRow();
      r.id = o.Id;
      r.url = '/' + o.Id;
      r.title = o.Name;
      r.subtitle = o.AccountId == null ? null : o.Account.Name;
      r.chipLabel = o.StageName;
      r.chipVariant = 'stage';
      r.cells = new List<DetailCell>();
      r.cells.add(cell('Amount', 'money', o.Amount));
      r.cells.add(cell('Close', 'date', o.CloseDate));
      sec.rows.add(r);
    }
    sec.total = sec.rows.size();
    return sec;
  }

  /**
   * Recent activity across the given parents, via ActivityHistories so archived rows
   * (44% of Tasks in this org) still appear. NULLS LAST matters: undated rows exist and
   * would otherwise head the list. ActivityHistories is past and closed activity only.
   */
  private static DetailSection activitySection(Set<Id> parentIds) {
    DetailSection sec = newSection(
      'activity',
      'Recent activity',
      'timeline',
      'No activity logged'
    );
    sec.footnote = 'Includes archived activity. Open and future activity is not shown.';
    List<DetailRow> rows = activityRows(
      AdvisorCockpitActivity.recent(parentIds, 10)
    );
    sortActivity(rows);
    sec.rows = rows.size() > ACTIVITY_LIMIT
      ? firstRows(rows, ACTIVITY_LIMIT)
      : rows;
    sec.total = sec.rows.size();
    return sec;
  }

  /**
   * Side-panel rows for the activities read per parent. One meeting is routinely attached
   * to several members of the same household — both spouses on the same annual review —
   * so it arrives once per parent; it is shown once.
   */
  private static List<DetailRow> activityRows(
    Map<Id, List<AdvisorCockpitActivity.Item>> byParent
  ) {
    List<DetailRow> rows = new List<DetailRow>();
    Set<Id> seen = new Set<Id>();
    for (List<AdvisorCockpitActivity.Item> items : byParent.values()) {
      for (AdvisorCockpitActivity.Item h : items) {
        if (!seen.add(h.id)) {
          continue;
        }
        rows.add(
          activityRow(
            h.id,
            h.subject,
            h.activityDate,
            h.activityType,
            h.activitySubtype
          )
        );
      }
    }
    return rows;
  }

  /** A task opens in the panel like anything else, so it can be dealt with in place. */
  private static RecordDetail taskDetail(Id taskId) {
    List<Task> found = [
      SELECT
        Id,
        Subject,
        Status,
        Priority,
        ActivityDate,
        Description,
        OwnerId,
        Owner.Name,
        WhatId,
        What.Name,
        WhoId,
        Who.Name
      FROM Task
      WHERE Id = :taskId
      WITH USER_MODE
      LIMIT 1
    ];
    if (found.isEmpty()) {
      throw new RecordGoneException();
    }
    Task t = found[0];

    RecordDetail d = new RecordDetail();
    d.recordType = TYPE_TASK;
    d.id = t.Id;
    d.url = '/' + t.Id;
    d.name = String.isBlank(t.Subject) ? '(No subject)' : t.Subject;
    d.subtitle = t.WhatId != null
      ? t.What.Name
      : (t.WhoId == null ? null : t.Who.Name);
    d.chips = new List<DetailChip>();
    addChip(d.chips, t.Status, 'stage');
    addChip(d.chips, t.Priority, 'muted');

    Integer overdueBy = t.ActivityDate == null
      ? null
      : t.ActivityDate.daysBetween(Date.today());
    d.statusVariant = overdueBy != null && overdueBy > 0 ? 'critical' : 'ok';

    d.stats = new List<Stat>();
    d.stats.add(stat('Due', 'date', t.ActivityDate, null));
    d.stats.add(
      stat(
        'Overdue by',
        'number',
        overdueBy != null && overdueBy > 0 ? overdueBy : null,
        overdueBy == null ? 'No due date' : null
      )
    );
    d.stats.add(stat('Status', 'text', t.Status, null));
    d.stats.add(stat('Assigned to', 'text', t.Owner.Name, null));

    // Typed fields for the edit form, so the client never parses the display labels.
    d.task = new TaskFields();
    d.task.status = t.Status;
    d.task.dueDate = t.ActivityDate;
    d.task.ownerId = t.OwnerId;

    d.sections = new List<DetailSection>();
    DetailSection notes = newSection(
      'notes',
      'Notes',
      'list',
      'No notes on this task'
    );
    if (String.isNotBlank(t.Description)) {
      DetailRow r = new DetailRow();
      r.title = t.Description;
      r.cells = new List<DetailCell>();
      notes.rows.add(r);
      notes.total = 1;
    }
    d.sections.add(notes);

    DetailSection rel = newSection(
      'related',
      'Related to',
      'list',
      'Not linked to a record'
    );
    if (t.WhatId != null) {
      DetailRow r = new DetailRow();
      r.id = t.WhatId;
      r.url = '/' + t.WhatId;
      r.title = t.What.Name;
      r.subtitle = 'Related record';
      r.cells = new List<DetailCell>();
      rel.rows.add(r);
    }
    if (t.WhoId != null) {
      DetailRow r = new DetailRow();
      r.id = t.WhoId;
      r.url = '/' + t.WhoId;
      r.title = t.Who.Name;
      r.subtitle = 'Contact';
      r.cells = new List<DetailCell>();
      rel.rows.add(r);
    }
    rel.total = rel.rows.size();
    d.sections.add(rel);
    d.sections = byContentFirst(d.sections);
    return d;
  }

  /**
   * A person or a company: what a follow-up actually lands on.
   *
   * Built from fields measured as populated on this org's accounts, not from a wish
   * list. On Jonas Abraham's 614 person accounts: Type 100%, Location__c 100%,
   * clientContractStatus__c 94%, birthdate 69%, mobile 63%, email 61%, phone 60% — but
   * street addresses only 9% and FinServ__AUM__c greater than zero on 25. Business
   * accounts are thinner still: phone 7%, website 2%, address 1%.
   *
   * So contact and profile each get a section and the empty ones collapse, rather than
   * reserving space for fields that are usually blank.
   */
  private static RecordDetail accountDetail(Id accId, String recordType) {
    Boolean wantPerson = TYPE_PERSON.equalsIgnoreCase(recordType);
    List<Account> found = wantPerson
      ? [
          SELECT
            Id,
            Name,
            Type,
            IsPersonAccount,
            Phone,
            PersonEmail,
            PersonMobilePhone,
            PersonBirthdate,
            FinServ__Age__pc,
            FinServ__Occupation__pc,
            AccountSource,
            Segment__c,
            Location__c,
            clientContractStatus__c,
            FinServ__AUM__c,
            BillingStreet,
            BillingPostalCode,
            BillingCity,
            BillingCountry,
            ShippingCity,
            PersonMailingCity,
            LastActivityDate,
            CreatedDate,
            RelatedHouseholdAccount__c,
            Owner.Name
          FROM Account
          WHERE Id = :accId
          WITH USER_MODE
          LIMIT 1
        ]
      : [
          SELECT
            Id,
            Name,
            Type,
            IsPersonAccount,
            Phone,
            Website,
            Industry,
            AccountSource,
            Segment__c,
            Location__c,
            clientContractStatus__c,
            FinServ__AUM__c,
            BillingStreet,
            BillingPostalCode,
            BillingCity,
            BillingCountry,
            ShippingCity,
            LastActivityDate,
            CreatedDate,
            RelatedHouseholdAccount__c,
            Owner.Name
          FROM Account
          WHERE Id = :accId
          WITH USER_MODE
          LIMIT 1
        ];
    if (found.isEmpty()) {
      throw new RecordGoneException();
    }
    Account a = found[0];

    RecordDetail d = new RecordDetail();
    d.recordType = recordType;
    d.id = a.Id;
    d.url = '/' + a.Id;
    d.name = a.Name;
    d.chips = new List<DetailChip>();
    addChip(d.chips, a.Type, 'stage');
    addChip(d.chips, a.clientContractStatus__c, 'muted');
    addChip(d.chips, a.Location__c, 'muted');
    // Segment__c is 99% "Core" here, so it earns a chip only when it is not.
    if (String.isNotBlank(a.Segment__c) && a.Segment__c != 'Core') {
      addChip(d.chips, a.Segment__c, 'hot');
    }

    Id hhId = toAccountId(a.RelatedHouseholdAccount__c);
    Account hh;
    if (hhId != null) {
      for (Account h : [
        SELECT Id, Name, FF_AllAssetsTotalHH__c
        FROM Account
        WHERE Id = :hhId
        WITH USER_MODE
      ]) {
        hh = h;
      }
    }
    d.subtitle = hh == null ? a.Owner.Name : hh.Name;

    Integer days = a.LastActivityDate == null
      ? null
      : a.LastActivityDate.daysBetween(Date.today());
    d.statusVariant = statusFor(days);

    d.stats = new List<Stat>();
    d.stats.add(
      stat(
        'Days since activity',
        'number',
        days,
        days == null ? 'Nothing logged against this account' : null
      )
    );
    // The account's own AUM is zero on all but 25 of 614 person accounts, so showing it
    // raw would print "kr 0" as though it were a figure. Fall back to the household.
    Boolean ownAum = a.FinServ__AUM__c != null && a.FinServ__AUM__c > 0;
    d.stats.add(
      stat(
        ownAum ? 'Assets' : 'Household assets',
        'money',
        ownAum
          ? a.FinServ__AUM__c
          : (hh == null ? null : hh.FF_AllAssetsTotalHH__c),
        ownAum
          ? 'On this account'
          : (hh == null ? 'Not linked to a household' : hh.Name)
      )
    );
    // Financial-account access comes from the advisor permission sets, not from the
    // cockpit's own. Without it the figure is left out; the rest of the panel still loads.
    if (Schema.SObjectType.FinServ__FinancialAccount__c.isAccessible()) {
      Integer accountCount = 0;
      for (AggregateResult ar : [
        SELECT COUNT(Id) n
        FROM FinServ__FinancialAccount__c
        WHERE
          FinServ__PrimaryOwner__c = :accId
          AND FinServ__Status__c != 'Closed'
        WITH USER_MODE
      ]) {
        accountCount = (Integer) ar.get('n');
      }
      d.stats.add(stat('Open accounts', 'number', accountCount, null));
    }
    d.stats.add(
      stat(
        wantPerson ? 'Age' : 'Industry',
        wantPerson ? 'number' : 'text',
        wantPerson ? (Object) a.FinServ__Age__pc : (Object) a.Industry,
        null
      )
    );

    d.sections = byContentFirst(
      new List<DetailSection>{
        accountContact(a, wantPerson),
        accountProfile(a, wantPerson),
        accountMandates(accId),
        openTasksSection(new Set<Id>{ accId }),
        activitySection(new Set<Id>{ accId })
      }
    );
    return d;
  }

  private static DetailSection accountContact(Account a, Boolean wantPerson) {
    DetailSection sec = newSection(
      'contact',
      'Contact',
      'list',
      'No phone, email or address recorded'
    );
    sec.columns = new List<String>{ 'Channel', 'Value' };
    if (wantPerson) {
      addContactRow(sec, 'Mobile', a.PersonMobilePhone);
      addContactRow(sec, 'Email', a.PersonEmail);
    } else {
      addContactRow(sec, 'Website', a.Website);
    }
    addContactRow(sec, 'Phone', a.Phone);
    addContactRow(sec, 'Address', addressOf(a, wantPerson));
    sec.total = sec.rows.size();
    return sec;
  }

  /** Street addresses are 9% populated, so fall back to whatever city is known. */
  private static String addressOf(Account a, Boolean wantPerson) {
    List<String> parts = new List<String>();
    if (String.isNotBlank(a.BillingStreet)) {
      parts.add(a.BillingStreet);
    }
    String town = firstNonBlank(
      a.BillingCity,
      firstNonBlank(a.ShippingCity, wantPerson ? a.PersonMailingCity : null)
    );
    if (String.isNotBlank(a.BillingPostalCode)) {
      town = String.isBlank(town)
        ? a.BillingPostalCode
        : a.BillingPostalCode + ' ' + town;
    }
    if (String.isNotBlank(town)) {
      parts.add(town);
    }
    if (String.isNotBlank(a.BillingCountry)) {
      parts.add(a.BillingCountry);
    }
    return parts.isEmpty() ? null : String.join(parts, ', ');
  }

  private static DetailSection accountProfile(Account a, Boolean wantPerson) {
    DetailSection sec = newSection(
      'profile',
      'Account details',
      'list',
      'No profile details recorded'
    );
    sec.columns = new List<String>{ 'Field', 'Value' };
    addContactRow(sec, 'Client type', a.Type);
    addContactRow(sec, 'Agreement', a.clientContractStatus__c);
    addContactRow(sec, 'Responsible department', a.Location__c);
    addContactRow(sec, 'Segment', a.Segment__c);
    addContactRow(sec, 'Source', a.AccountSource);
    if (wantPerson) {
      addContactRow(sec, 'Occupation', a.FinServ__Occupation__pc);
      addContactRow(
        sec,
        'Born',
        a.PersonBirthdate == null ? null : String.valueOf(a.PersonBirthdate)
      );
    } else {
      addContactRow(sec, 'Industry', a.Industry);
    }
    addContactRow(sec, 'Owner', a.Owner.Name);
    addContactRow(
      sec,
      'Client since',
      a.CreatedDate == null ? null : String.valueOf(a.CreatedDate.date())
    );
    sec.total = sec.rows.size();
    return sec;
  }

  private static DetailSection accountMandates(Id accId) {
    DetailSection sec = newSection(
      'mandates',
      'Open opportunities',
      'table',
      'No open opportunities'
    );
    sec.columns = new List<String>{ 'Opportunity', 'Stage', 'Amount' };
    for (Opportunity o : [
      SELECT Id, Name, StageName, Amount, CloseDate
      FROM Opportunity
      WHERE IsClosed = FALSE AND AccountId = :accId
      WITH USER_MODE
      ORDER BY CloseDate ASC NULLS LAST
      LIMIT 25
    ]) {
      DetailRow r = new DetailRow();
      r.id = o.Id;
      r.url = '/' + o.Id;
      r.title = o.Name;
      r.subtitle = o.StageName;
      r.cells = new List<DetailCell>();
      r.cells.add(cell('Amount', 'money', o.Amount));
      r.cells.add(cell('Close', 'date', o.CloseDate));
      sec.rows.add(r);
    }
    sec.total = sec.rows.size();
    return sec;
  }

  private static RecordDetail prospectDetail(Id leadId) {
    List<Lead> found = [
      SELECT
        Id,
        Name,
        Status,
        SubLeadStatus__c,
        LeadSource,
        Email,
        Phone,
        MobilePhone,
        LeadScore__c,
        FF_ConversionPoint__c,
        AI_Lead_Rating__c,
        AI_Score_Summary__c,
        CreatedDate,
        LastActivityDate
      FROM Lead
      WHERE Id = :leadId
      WITH USER_MODE
      LIMIT 1
    ];
    if (found.isEmpty()) {
      throw new RecordGoneException();
    }
    Lead l = found[0];

    RecordDetail d = new RecordDetail();
    d.recordType = TYPE_PROSPECT;
    d.id = l.Id;
    d.url = '/' + l.Id;
    d.name = l.Name;
    d.subtitle = l.LeadSource;
    d.chips = new List<DetailChip>();
    addChip(d.chips, l.Status, 'stage');
    addChip(d.chips, l.SubLeadStatus__c, 'muted');

    Integer sinceContact = l.LastActivityDate == null
      ? null
      : l.LastActivityDate.daysBetween(Date.today());
    d.statusVariant = statusFor(sinceContact);

    d.stats = new List<Stat>();
    d.stats.add(stat('Lead score', 'number', l.LeadScore__c, null));
    d.stats.add(
      stat(
        'Days old',
        'number',
        l.CreatedDate == null
          ? null
          : l.CreatedDate.date().daysBetween(Date.today()),
        null
      )
    );
    d.stats.add(
      stat(
        'Days since activity',
        'number',
        sinceContact,
        sinceContact == null ? 'No activity logged against this lead' : null
      )
    );
    d.stats.add(
      stat('First touchpoint', 'text', l.FF_ConversionPoint__c, null)
    );

    // Only when the org actually has it — populated on about a quarter of leads.
    if (String.isNotBlank(l.AI_Score_Summary__c)) {
      d.nudge = new ProspectNudge();
      d.nudge.rating = l.AI_Lead_Rating__c;
      d.nudge.body = l.AI_Score_Summary__c;
    }

    d.sections = new List<DetailSection>();
    DetailSection contact = newSection(
      'contact',
      'Contact',
      'list',
      'No contact details'
    );
    contact.columns = new List<String>{ 'Channel', 'Value' };
    addContactRow(contact, 'Email', l.Email);
    addContactRow(contact, 'Mobile', l.MobilePhone);
    addContactRow(contact, 'Phone', l.Phone);
    contact.total = contact.rows.size();
    d.sections.add(contact);
    d.sections.add(leadActivitySection(leadId));
    return d;
  }

  private static DetailSection leadActivitySection(Id leadId) {
    DetailSection sec = newSection(
      'activity',
      'Recent activity',
      'timeline',
      'No activity logged'
    );
    sec.footnote = 'Includes archived activity. Open and future activity is not shown.';
    sec.rows.addAll(
      activityRows(AdvisorCockpitActivity.recent(new Set<Id>{ leadId }, 10))
    );
    sec.total = sec.rows.size();
    return sec;
  }

  private static RecordDetail mandateDetail(Id oppId) {
    List<Opportunity> found = [
      SELECT
        Id,
        Name,
        StageName,
        Amount,
        Probability,
        CloseDate,
        Type,
        ForecastCategoryName,
        Department__c,
        AccountId,
        Account.Name,
        FinServ__Household__c,
        FinServ__Household__r.Name
      FROM Opportunity
      WHERE Id = :oppId
      WITH USER_MODE
      LIMIT 1
    ];
    if (found.isEmpty()) {
      throw new RecordGoneException();
    }
    Opportunity o = found[0];

    RecordDetail d = new RecordDetail();
    d.recordType = TYPE_MANDATE;
    d.id = o.Id;
    d.url = '/' + o.Id;
    d.name = o.Name;
    d.subtitle = o.FinServ__Household__c != null
      ? o.FinServ__Household__r.Name
      : (o.AccountId == null ? null : o.Account.Name);
    d.chips = new List<DetailChip>();
    addChip(d.chips, o.StageName, 'stage');
    addChip(d.chips, o.ForecastCategoryName, 'muted');
    addChip(d.chips, o.Department__c, 'muted');

    Integer daysToClose = o.CloseDate == null
      ? null
      : Date.today().daysBetween(o.CloseDate);
    d.statusVariant = daysToClose != null &&
      daysToClose < 0
      ? 'critical'
      : 'ok';

    d.stats = new List<Stat>();
    d.stats.add(stat('Amount', 'money', o.Amount, null));
    d.stats.add(stat('Probability', 'percent', o.Probability, null));
    d.stats.add(stat('Close date', 'date', o.CloseDate, null));
    d.stats.add(
      stat(
        'Days to close',
        'number',
        daysToClose,
        daysToClose != null && daysToClose < 0 ? 'Close date has passed' : null
      )
    );

    d.stages = stageSteps(o.StageName);

    d.sections = new List<DetailSection>();
    DetailSection client = newSection(
      'client',
      'Client',
      'list',
      'No client linked'
    );
    client.columns = new List<String>{ 'Record', 'Name' };
    if (o.AccountId != null) {
      DetailRow r = new DetailRow();
      r.id = o.AccountId;
      r.url = '/' + o.AccountId;
      r.title = o.Account.Name;
      r.subtitle = 'Client';
      r.cells = new List<DetailCell>();
      client.rows.add(r);
    }
    if (o.FinServ__Household__c != null) {
      DetailRow r = new DetailRow();
      r.id = o.FinServ__Household__c;
      r.url = '/' + o.FinServ__Household__c;
      r.title = o.FinServ__Household__r.Name;
      r.subtitle = 'Household';
      r.cells = new List<DetailCell>();
      client.rows.add(r);
    }
    client.total = client.rows.size();
    d.sections.add(client);

    // OpportunityContactRole names the human even though Role and IsPrimary are null
    // and false throughout this org.
    DetailSection contacts = newSection(
      'contacts',
      'Contacts',
      'list',
      'No contacts on this opportunity'
    );
    contacts.columns = new List<String>{ 'Contact', 'Email' };
    for (OpportunityContactRole ocr : [
      SELECT Id, Contact.Id, Contact.Name, Contact.Email, Contact.AccountId
      FROM OpportunityContactRole
      WHERE OpportunityId = :oppId
      WITH USER_MODE
      LIMIT 10
    ]) {
      DetailRow r = new DetailRow();
      r.id = ocr.Contact.Id;
      r.url =
        '/' +
        (ocr.Contact.AccountId == null
          ? ocr.Contact.Id
          : ocr.Contact.AccountId);
      r.title = ocr.Contact.Name;
      r.subtitle = ocr.Contact.Email;
      r.cells = new List<DetailCell>();
      contacts.rows.add(r);
    }
    contacts.total = contacts.rows.size();
    d.sections.add(contacts);
    d.sections.add(oppActivitySection(oppId));
    return d;
  }

  private static DetailSection oppActivitySection(Id oppId) {
    DetailSection sec = newSection(
      'activity',
      'Recent activity',
      'timeline',
      'No activity logged'
    );
    sec.footnote = 'Includes archived activity. Open and future activity is not shown.';
    sec.rows.addAll(
      activityRows(AdvisorCockpitActivity.recent(new Set<Id>{ oppId }, 10))
    );
    sec.total = sec.rows.size();
    return sec;
  }

  /**
   * The funnel. Covers every open stage in this org — a five-step funnel would strand
   * 525 of 2,802 open mandates (Workshop/Plan Process, Sent, In Progress) with no
   * current step. An unrecognised stage renders as a single current chip rather than
   * disappearing.
   */
  private static List<StageStep> stageSteps(String current) {
    List<String> order = new List<String>{
      'First Meeting Booked',
      'First Meeting/Whiteboard',
      'Workshop/Plan Process Initiated',
      'Workshop/Plan Process',
      'Present Proposal',
      'Investment Committee',
      'Sent',
      'In Progress'
    };
    List<StageStep> steps = new List<StageStep>();
    Integer currentIndex = order.indexOf(current);
    if (currentIndex < 0) {
      StageStep only = new StageStep();
      only.label = current;
      only.current = true;
      only.done = false;
      steps.add(only);
      return steps;
    }
    for (Integer i = 0; i < order.size(); i++) {
      StageStep st = new StageStep();
      st.label = order[i];
      st.done = i < currentIndex;
      st.current = i == currentIndex;
      steps.add(st);
    }
    return steps;
  }

  /**
   * The full set behind one panel, a page at a time.
   *
   * "Show more" previously expanded only to whatever the summary happened to return —
   * ten activities, twenty-five members — which quietly stopped short of the real
   * history. This is the deep dive: it pages, so a household with hundreds of rows is
   * still safe to open.
   */
  @AuraEnabled(cacheable=true)
  public static DetailSection getSectionRows(
    String recordType,
    String recordId,
    String sectionKey,
    Integer offset,
    Integer pageSize
  ) {
    try {
      if (String.isBlank(recordId) || String.isBlank(sectionKey)) {
        return null;
      }
      Id rid = (Id) recordId;
      Integer take = pageSize == null ||
        pageSize <= 0
        ? SECTION_PAGE
        : Math.min(pageSize, SECTION_PAGE);
      Integer skip = offset == null || offset < 0 ? 0 : offset;

      if (sectionKey == 'tasks') {
        return pagedTasks(memberParents(rid), skip, take);
      }
      if (sectionKey == 'assets') {
        return pagedAssets(rid, skip, take);
      }
      // Members, mandates and activity have no deeper set to fetch.
      //
      // Activity is deliberate rather than an omission: the summary reads
      // ActivityHistories, which reaches rows archived after 365 days — 44% of this
      // org's Tasks — but cannot be paged. Paging Task and Event directly would mean
      // "Show all" returning FEWER rows than the ten already on screen for any
      // household whose history is old. An expansion that loses rows is worse than no
      // expansion, so the timeline keeps its ten and says what it excludes.
      return null;
    } catch (Exception e) {
      throw auraError(
        'Could not load the rest of that section: ' + e.getMessage()
      );
    }
  }

  private static DetailSection pagedAssets(
    Id hhId,
    Integer skip,
    Integer take
  ) {
    DetailSection sec = newSection(
      'assets',
      'Assets and liabilities',
      'table',
      'No assets or liabilities recorded'
    );
    for (AggregateResult ar : [
      SELECT COUNT(Id) n
      FROM FinServ__AssetsAndLiabilities__c
      WHERE FinServ__Household__c = :hhId
      WITH USER_MODE
    ]) {
      sec.total = (Integer) ar.get('n');
    }
    for (FinServ__AssetsAndLiabilities__c al : [
      SELECT
        Id,
        Name,
        FinServ__Amount__c,
        FinServ__AssetsAndLiabilitiesType__c,
        AssetorLiabilityType__c,
        FF_Category__c
      FROM FinServ__AssetsAndLiabilities__c
      WHERE FinServ__Household__c = :hhId
      WITH USER_MODE
      ORDER BY FinServ__Amount__c DESC NULLS LAST
      LIMIT :take
      OFFSET :skip
    ]) {
      DetailRow r = new DetailRow();
      r.id = al.Id;
      r.url = '/' + al.Id;
      r.title = firstNonBlank(al.FinServ__AssetsAndLiabilitiesType__c, al.Name);
      r.subtitle = al.AssetorLiabilityType__c;
      r.chipLabel = al.FF_Category__c;
      r.chipVariant = 'mandate';
      r.cells = new List<DetailCell>();
      r.cells.add(cell('Amount', 'money', al.FinServ__Amount__c));
      sec.rows.add(r);
    }
    return sec;
  }

  private static DetailSection pagedTasks(
    Set<Id> parentIds,
    Integer skip,
    Integer take
  ) {
    DetailSection sec = newSection(
      'tasks',
      'Open tasks',
      'list',
      'No open tasks'
    );
    for (AggregateResult ar : [
      SELECT COUNT(Id) n
      FROM Task
      WHERE IsClosed = FALSE AND WhatId IN :parentIds
      WITH USER_MODE
    ]) {
      sec.total = (Integer) ar.get('n');
    }
    for (Task t : [
      SELECT Id, Subject, ActivityDate, Owner.Name
      FROM Task
      WHERE IsClosed = FALSE AND WhatId IN :parentIds
      WITH USER_MODE
      ORDER BY ActivityDate ASC NULLS LAST
      LIMIT :take
      OFFSET :skip
    ]) {
      DetailRow r = new DetailRow();
      r.id = t.Id;
      r.url = '/' + t.Id;
      r.title = String.isBlank(t.Subject) ? '(No subject)' : t.Subject;
      r.subtitle = t.Owner.Name;
      if (t.ActivityDate != null) {
        Integer overdueBy = t.ActivityDate.daysBetween(Date.today());
        r.chipLabel = overdueBy > 0
          ? overdueBy + ' d overdue'
          : 'Due in ' + (-overdueBy) + ' d';
        r.chipVariant = overdueBy > 0 ? 'critical' : 'ok';
      }
      r.cells = new List<DetailCell>();
      r.cells.add(cell('Due', 'date', t.ActivityDate));
      sec.rows.add(r);
    }
    return sec;
  }

  // ── Detail helpers ────────────────────────────────────────────────────────

  /**
   * Sections that have something to say come first.
   *
   * Measured across 242 households: members 100%, assets 49%, mandates 20%, financial
   * accounts 18%, tasks on the household itself 0%. Rendering all five at equal weight
   * means most of the panel is taken up by absence.
   */
  private static List<DetailSection> byContentFirst(List<DetailSection> all) {
    List<DetailSection> full = new List<DetailSection>();
    List<DetailSection> empty = new List<DetailSection>();
    for (DetailSection sec : all) {
      if (sec.rows != null && !sec.rows.isEmpty()) {
        full.add(sec);
      } else {
        empty.add(sec);
      }
    }
    full.addAll(empty);
    return full;
  }

  private static DetailSection newSection(
    String key,
    String title,
    String kind,
    String emptyText
  ) {
    DetailSection sec = new DetailSection();
    sec.key = key;
    sec.title = title;
    sec.kind = kind;
    sec.emptyText = emptyText;
    sec.rows = new List<DetailRow>();
    sec.columns = new List<String>();
    sec.total = 0;
    return sec;
  }

  private static Stat stat(
    String label,
    String kind,
    Object value,
    String help
  ) {
    Stat st = new Stat();
    st.label = label;
    st.kind = kind;
    st.value = value;
    st.help = help;
    return st;
  }

  private static DetailCell cell(String label, String kind, Object value) {
    DetailCell c = new DetailCell();
    c.label = label;
    c.kind = kind;
    c.value = value;
    return c;
  }

  private static void addChip(
    List<DetailChip> chips,
    String label,
    String variant
  ) {
    if (String.isBlank(label)) {
      return;
    }
    DetailChip c = new DetailChip();
    c.label = label;
    c.variant = variant;
    chips.add(c);
  }

  private static void addContactRow(
    DetailSection sec,
    String label,
    String value
  ) {
    if (String.isBlank(value)) {
      return;
    }
    DetailRow r = new DetailRow();
    r.title = value;
    r.subtitle = label;
    r.cells = new List<DetailCell>();
    sec.rows.add(r);
  }

  private static DetailRow activityRow(
    Id activityId,
    String subject,
    Date activityDate,
    String activityType,
    String subtype
  ) {
    DetailRow r = new DetailRow();
    r.id = activityId;
    r.url = '/' + activityId;
    r.title = String.isBlank(subject) ? '(No subject)' : subject;
    r.subtitle = activityType;
    r.chipLabel = subtype;
    r.chipVariant = 'muted';
    r.cells = new List<DetailCell>();
    r.cells.add(cell('Date', 'date', activityDate));
    return r;
  }

  /** Newest first, undated last — undated rows exist and must not head the timeline. */
  private static void sortActivity(List<DetailRow> rows) {
    for (Integer i = 1; i < rows.size(); i++) {
      DetailRow key = rows[i];
      Integer j = i - 1;
      while (j >= 0 && activityIsOlder(rows[j], key)) {
        rows[j + 1] = rows[j];
        j--;
      }
      rows[j + 1] = key;
    }
  }

  private static Boolean activityIsOlder(DetailRow a, DetailRow b) {
    Date da = (Date) a.cells[0].value;
    Date db = (Date) b.cells[0].value;
    if (da == db) {
      return false;
    }
    if (da == null) {
      return true;
    }
    if (db == null) {
      return false;
    }
    return da < db;
  }

  private static List<DetailRow> firstRows(List<DetailRow> rows, Integer size) {
    List<DetailRow> out = new List<DetailRow>();
    for (Integer i = 0; i < size && i < rows.size(); i++) {
      out.add(rows[i]);
    }
    return out;
  }

  private static String firstNonBlank(String a, String b) {
    return String.isNotBlank(a) ? a : b;
  }

  // ── Household 360 ─────────────────────────────────────────────────────────

  /**
   * Everything an advisor needs on landing on one household, in one call: who is in it,
   * what they hold, what is in the pipeline, what has happened and what is owed.
   *
   * Typed rather than built from generic sections, because each card in this view has
   * its own shape — an opportunity needs its record type for the stage picker, a task
   * needs to be completable — and parsing display labels for those is how the task
   * dialog once lost its assignee.
   *
   * "Linked to the household" means the household AND every member along both edges.
   * Activity lives on members (3.7% of households carry any history of their own), and
   * some open opportunities hang off a member without FinServ__Household__c set, so
   * reading the household alone would show an empty view for most families.
   *
   * Returns null when the household is missing or not visible, which the view renders as
   * "no longer available" rather than an error.
   */
  @AuraEnabled(cacheable=true)
  public static HouseholdOverview getHouseholdOverview(String householdId) {
    try {
      Id hhId = toAccountId(householdId);
      if (hhId == null) {
        return null;
      }
      List<Account> found = [
        SELECT
          Id,
          Name,
          Location__c,
          Owner.Name,
          FF_AllAssetsTotalHH__c,
          Next_Portfolio_Review_Date__c
        FROM Account
        WHERE Id = :hhId
        WITH USER_MODE
        LIMIT 1
      ];
      if (found.isEmpty()) {
        return null;
      }
      Account a = found[0];

      HouseholdOverview o = new HouseholdOverview();
      o.id = a.Id;
      o.name = a.Name;
      o.ownerName = a.Owner.Name;
      o.location = a.Location__c;
      o.aum = a.FF_AllAssetsTotalHH__c;
      o.nextReviewDate = a.Next_Portfolio_Review_Date__c;

      o.memberNames = new List<String>();
      for (AccountContactRelation acr : [
        SELECT Contact.Name
        FROM AccountContactRelation
        WHERE
          AccountId = :hhId
          AND FinServ__PrimaryGroup__c = TRUE
          AND IsActive = TRUE
        WITH USER_MODE
        ORDER BY Contact.Name
        LIMIT :HH360_ROWS
      ]) {
        o.memberNames.add(acr.Contact.Name);
      }

      Set<Id> parents = memberParents(hhId);
      o.links = hh360Links(a, parents);

      // The same members-and-accounts builder the detail panel uses, so both views walk
      // both member edges identically. A row carrying a financial account is marked
      // 'ok' by memberRow; a member with none is marked 'stage'.
      o.accounts = householdMembers(hhId);
      o.accountTotal = 0;
      for (DetailRow r : o.accounts.rows) {
        if (r.chipVariant == 'ok') {
          o.accountTotal++;
        }
      }

      o.opportunities = hh360Opportunities(hhId, parents, o);
      o.tasks = hh360Tasks(parents, o);
      o.events = hh360Events(parents);
      o.timeline = hh360Timeline(parents, o);

      // The header reads the same rollup as every list, so "Last contact" here can never
      // disagree with the household's row on the left, and splits it by type.
      LastContact lc = lastContactByHousehold(new Set<Id>{ hhId }).get(hhId);
      if (lc != null) {
        o.lastContactDate = lc.activityDate;
        o.lastContactSubject = lc.subject;
        o.lastContactKind = lc.kind;
        o.lastCallDate = lc.lastCall;
        o.lastEmailDate = lc.lastEmail;
        o.lastEventDate = lc.lastEvent;
      }
      o.daysSinceContact = lc == null ? null : lc.daysSince(null);
      o.contactStatus = statusFor(o.daysSinceContact);

      Review rev = reviewByHousehold(new Set<Id>{ hhId }).get(hhId);
      if (rev != null) {
        o.reviewDays = rev.days;
        o.reviewDate = Date.today().addDays(rev.days);
        o.reviewSource = rev.source;
      }

      // The first closed task status, so the checkbox completes a task with a value this
      // org actually accepts rather than a hard-coded "Completed".
      for (TaskStatus ts : [
        SELECT ApiName
        FROM TaskStatus
        WHERE IsClosed = TRUE
        WITH USER_MODE
        ORDER BY SortOrder
        LIMIT 1
      ]) {
        o.completedStatus = ts.ApiName;
      }
      return o;
    } catch (Exception e) {
      throw auraError('Failed to load the household: ' + e.getMessage());
    }
  }

  /**
   * What a task, event or touchpoint on a household can be linked to, for a household
   * acted on outside Household 360: a list row, This week or the side panel. The same
   * choices Household 360 offers. The household itself comes back typed `household`, and
   * the dialog never offers it: activity is always logged on a Person or Business Account.
   *
   * Returns an empty list when the household is missing or not visible.
   */
  @AuraEnabled(cacheable=true)
  public static List<LinkOption> getHouseholdLinks(String householdId) {
    try {
      Id hhId = toAccountId(householdId);
      if (hhId == null) {
        return new List<LinkOption>();
      }
      List<Account> found = [
        SELECT Id, Name
        FROM Account
        WHERE Id = :hhId
        WITH USER_MODE
        LIMIT 1
      ];
      if (found.isEmpty()) {
        return new List<LinkOption>();
      }
      return hh360Links(found[0], memberParents(hhId));
    } catch (Exception e) {
      throw auraError(
        'Failed to load the household members: ' + e.getMessage()
      );
    }
  }

  /**
   * What a logged call or new task can be linked to: the household first, then every
   * member along both edges, people before companies. Read from the same parent set the
   * activity queries use, so a task linked here always shows up in this view afterwards.
   */
  private static List<LinkOption> hh360Links(
    Account household,
    Set<Id> parents
  ) {
    List<LinkOption> out = new List<LinkOption>();
    LinkOption hh = new LinkOption();
    hh.id = household.Id;
    hh.label = household.Name;
    hh.kind = 'household';
    out.add(hh);

    List<LinkOption> companies = new List<LinkOption>();
    for (Account m : [
      SELECT Id, Name, IsPersonAccount
      FROM Account
      WHERE Id IN :parents AND Id != :household.Id
      WITH USER_MODE
      ORDER BY Name
      LIMIT :HH360_ROWS
    ]) {
      LinkOption l = new LinkOption();
      l.id = m.Id;
      l.label = m.Name;
      l.kind = m.IsPersonAccount ? 'person' : 'company';
      (m.IsPersonAccount ? out : companies).add(l);
    }
    out.addAll(companies);
    return out;
  }

  /**
   * Open opportunities on the household or any member, soonest close first. The header
   * count and pipeline come from an aggregate over every row, so the cap on the list can
   * never shrink the headline.
   */
  private static List<OppLine> hh360Opportunities(
    Id hhId,
    Set<Id> parents,
    HouseholdOverview o
  ) {
    o.openOppCount = 0;
    o.openPipeline = 0;
    for (AggregateResult ar : [
      SELECT COUNT(Id) n, SUM(Amount) total
      FROM Opportunity
      WHERE
        IsClosed = FALSE
        AND (FinServ__Household__c = :hhId
        OR AccountId IN :parents)
      WITH USER_MODE
    ]) {
      o.openOppCount = (Integer) ar.get('n');
      Decimal total = (Decimal) ar.get('total');
      o.openPipeline = total == null ? 0 : total;
    }

    List<OppLine> out = new List<OppLine>();
    for (Opportunity opp : [
      SELECT
        Id,
        Name,
        StageName,
        Amount,
        CloseDate,
        RecordTypeId,
        AccountId,
        Account.Name,
        LastStageChangeInDays,
        CreatedDate,
        Owner.Name
      FROM Opportunity
      WHERE
        IsClosed = FALSE
        AND (FinServ__Household__c = :hhId
        OR AccountId IN :parents)
      WITH USER_MODE
      ORDER BY CloseDate ASC NULLS LAST
      LIMIT :HH360_ROWS
    ]) {
      OppLine l = new OppLine();
      l.id = opp.Id;
      l.name = opp.Name;
      l.stage = opp.StageName;
      l.recordTypeId = opp.RecordTypeId;
      l.amount = opp.Amount;
      l.closeDate = opp.CloseDate;
      l.daysPastClose = opp.CloseDate == null
        ? null
        : opp.CloseDate.daysBetween(Date.today());
      l.accountName = opp.AccountId == null ? null : opp.Account.Name;
      l.daysInStage = opp.LastStageChangeInDays;
      l.createdDate = opp.CreatedDate == null ? null : opp.CreatedDate.date();
      l.ownerName = opp.Owner.Name;
      out.add(l);
    }
    return out;
  }

  /**
   * Open tasks on the household or any member. Task.AccountId is matched as well as
   * WhatId, so a task logged against a member's opportunity, or against the person by
   * WhoId, still lands on the family it belongs to.
   */
  private static List<TaskLine> hh360Tasks(
    Set<Id> parents,
    HouseholdOverview o
  ) {
    o.taskTotal = [
      SELECT COUNT()
      FROM Task
      WHERE IsClosed = FALSE AND (WhatId IN :parents OR AccountId IN :parents)
      WITH USER_MODE
    ];
    List<TaskLine> out = new List<TaskLine>();
    for (Task t : [
      SELECT
        Id,
        Subject,
        ActivityDate,
        Status,
        Priority,
        Owner.Name,
        AccountId,
        Account.Name
      FROM Task
      WHERE IsClosed = FALSE AND (WhatId IN :parents OR AccountId IN :parents)
      WITH USER_MODE
      ORDER BY ActivityDate ASC NULLS LAST
      LIMIT :HH360_ROWS
    ]) {
      TaskLine l = new TaskLine();
      l.id = t.Id;
      l.subject = String.isBlank(t.Subject) ? '(No subject)' : t.Subject;
      l.dueDate = t.ActivityDate;
      l.daysOverdue = t.ActivityDate == null
        ? null
        : t.ActivityDate.daysBetween(Date.today());
      l.status = t.Status;
      l.priority = t.Priority;
      l.ownerName = t.Owner.Name;
      l.onName = t.AccountId == null ? null : t.Account.Name;
      out.add(l);
    }
    return out;
  }

  /** Booked meetings from now on. The first one is the header's "next meeting". */
  private static List<EventLine> hh360Events(Set<Id> parents) {
    List<EventLine> out = new List<EventLine>();
    Datetime now = Datetime.now();
    // One meeting is routinely attached to several members — both spouses on the same
    // review — so de-duplicate on the Event's own Id.
    Set<Id> seen = new Set<Id>();
    for (Event e : [
      SELECT
        Id,
        Subject,
        StartDateTime,
        EndDateTime,
        Location,
        Owner.Name,
        AccountId,
        Account.Name
      FROM Event
      WHERE
        StartDateTime >= :now
        AND (WhatId IN :parents
        OR AccountId IN :parents)
      WITH USER_MODE
      ORDER BY StartDateTime ASC
      LIMIT :HH360_EVENTS
    ]) {
      if (!seen.add(e.Id)) {
        continue;
      }
      EventLine l = new EventLine();
      l.id = e.Id;
      l.subject = String.isBlank(e.Subject) ? '(No subject)' : e.Subject;
      l.startDateTime = e.StartDateTime;
      l.endDateTime = e.EndDateTime;
      l.location = e.Location;
      l.ownerName = e.Owner.Name;
      l.onName = e.AccountId == null ? null : e.Account.Name;
      out.add(l);
    }
    return out;
  }

  /**
   * What has happened, newest first: logged activity (archived rows included, via
   * ActivityHistories), opportunities opened, and leads converted into a member. The
   * header's "last contact" is read off the same activity rows, so the two can never
   * disagree — and it costs no second recency query.
   */
  private static List<TimelineItem> hh360Timeline(
    Set<Id> parents,
    HouseholdOverview o
  ) {
    List<TimelineItem> items = new List<TimelineItem>();
    Set<Id> seen = new Set<Id>();
    Map<Id, List<AdvisorCockpitActivity.Item>> byParent = AdvisorCockpitActivity.recent(
      parents,
      10
    );
    for (List<AdvisorCockpitActivity.Item> logged : byParent.values()) {
      for (AdvisorCockpitActivity.Item h : logged) {
        if (!seen.add(h.id)) {
          continue;
        }
        TimelineItem t = new TimelineItem();
        t.id = h.id;
        t.kind = activityKind(h.isTask, h.activitySubtype);
        t.title = String.isBlank(h.subject) ? '(No subject)' : h.subject;
        t.activityDate = h.activityDate;
        t.durationMinutes = h.durationMinutes;
        t.ownerName = h.ownerName;
        t.onName = h.parentName;
        items.add(t);
      }
    }

    for (OppLine opp : o.opportunities) {
      if (opp.createdDate == null) {
        continue;
      }
      TimelineItem t = new TimelineItem();
      t.id = opp.id;
      t.kind = 'opportunity';
      t.title = 'Opportunity opened: ' + opp.name;
      t.activityDate = opp.createdDate;
      t.ownerName = opp.ownerName;
      t.onName = opp.accountName;
      items.add(t);
    }

    for (Lead l : [
      SELECT Id, Name, ConvertedDate, LeadSource, ConvertedAccountId
      FROM Lead
      WHERE IsConverted = TRUE AND ConvertedAccountId IN :parents
      WITH USER_MODE
      ORDER BY ConvertedDate DESC
      LIMIT 5
    ]) {
      TimelineItem t = new TimelineItem();
      t.id = l.ConvertedAccountId;
      t.kind = 'lead';
      t.title = 'Converted from lead: ' + l.Name;
      t.activityDate = l.ConvertedDate;
      t.detail = String.isBlank(l.LeadSource)
        ? null
        : 'Source: ' + l.LeadSource;
      items.add(t);
    }

    items.sort();
    List<TimelineItem> out = new List<TimelineItem>();
    for (Integer i = 0; i < items.size() && i < HH360_TIMELINE; i++) {
      out.add(items[i]);
    }
    return out;
  }

  /** Call, meeting, email or task — the four things an advisor recognises at a glance. */
  @TestVisible
  private static String activityKind(Boolean isTask, String subtype) {
    if (isTask == false) {
      return 'meeting';
    }
    if ('Call'.equalsIgnoreCase(subtype)) {
      return 'call';
    }
    if (
      'Email'.equalsIgnoreCase(subtype) || 'ListEmail'.equalsIgnoreCase(subtype)
    ) {
      return 'email';
    }
    return 'task';
  }

  // ── Scope ─────────────────────────────────────────────────────────────────

  /** Households in scope. The book itself is resolved in AdvisorCockpitScope. */
  @TestVisible
  private static Set<Id> householdsInScope(String scope, Id ownerId) {
    return AdvisorCockpitScope.of(scope, ownerId).householdIds();
  }

  // ── Contact recency ───────────────────────────────────────────────────────

  /** member account -> every household it belongs to, along both edges. */
  private static Map<Id, Set<Id>> memberMap(Set<Id> householdIds) {
    Map<Id, Set<Id>> memberToHouseholds = new Map<Id, Set<Id>>();
    for (AccountContactRelation acr : [
      SELECT AccountId, Contact.AccountId
      FROM AccountContactRelation
      WHERE FinServ__PrimaryGroup__c = TRUE AND AccountId IN :householdIds
      WITH USER_MODE
    ]) {
      if (acr.Contact.AccountId != null) {
        addEdge(memberToHouseholds, acr.Contact.AccountId, acr.AccountId);
      }
    }
    // RelatedHouseholdAccount__c is TEXT holding an Account Id, not a lookup, so compare
    // as strings and validate before casting.
    Set<String> hhIdStrings = new Set<String>();
    for (Id hhId : householdIds) {
      hhIdStrings.add(String.valueOf(hhId));
    }
    for (Account a : [
      SELECT Id, RelatedHouseholdAccount__c
      FROM Account
      WHERE RelatedHouseholdAccount__c IN :hhIdStrings
      WITH USER_MODE
    ]) {
      Id hhId = toAccountId(a.RelatedHouseholdAccount__c);
      if (hhId != null) {
        addEdge(memberToHouseholds, a.Id, hhId);
      }
    }
    return memberToHouseholds;
  }

  /**
   * Latest past activity date per household, counting activity on the household and on
   * every member reachable along either edge. Households with no activity anywhere are
   * absent from the map, which callers read as "never contacted".
   */
  @TestVisible
  private static Map<Id, LastContact> lastContactByHousehold(
    Set<Id> requestedIds
  ) {
    return cachedContacts(requestedIds, AdvisorCockpitCache.SCOPE_HOUSEHOLD);
  }

  /**
   * Last contact per Person or Business Account, on the account itself, with the same
   * contact definition and per-type split as the household rollup. Cached separately
   * from households, because the same Id means something different in each.
   */
  @TestVisible
  private static Map<Id, LastContact> lastContactByAccount(Set<Id> accountIds) {
    return cachedContacts(accountIds, AdvisorCockpitCache.SCOPE_ACCOUNT);
  }

  /**
   * Serves cached entries as they are and computes only the rest. Households and
   * accounts are independent in this rollup. See AdvisorCockpitCache for invalidation.
   */
  private static Map<Id, LastContact> cachedContacts(
    Set<Id> requestedIds,
    String cacheScope
  ) {
    Map<Id, LastContact> latest = new Map<Id, LastContact>();
    if (requestedIds == null || requestedIds.isEmpty()) {
      return latest;
    }
    Set<Id> missing = new Set<Id>(requestedIds);
    Map<Id, AdvisorCockpitCache.Entry> cached = AdvisorCockpitCache.lastContacts(
      requestedIds,
      cacheScope
    );
    for (Id key : cached.keySet()) {
      LastContact c = contactFromEntry(cached.get(key));
      if (c != null) {
        latest.put(key, c);
      }
    }
    missing.removeAll(cached.keySet());
    if (missing.isEmpty()) {
      return latest;
    }
    Map<Id, LastContact> computed = cacheScope ==
      AdvisorCockpitCache.SCOPE_HOUSEHOLD
      ? computeLastContacts(missing)
      : contactsByParent(missing);
    latest.putAll(computed);
    Map<Id, AdvisorCockpitCache.Entry> toCache = new Map<Id, AdvisorCockpitCache.Entry>();
    for (Id key : computed.keySet()) {
      toCache.put(key, computed.get(key).toEntry());
    }
    AdvisorCockpitCache.putLastContacts(missing, toCache, cacheScope);
    return latest;
  }

  /** The uncached household rollup: every household's own and its members' contact. */
  private static Map<Id, LastContact> computeLastContacts(
    Set<Id> householdIds
  ) {
    Map<Id, LastContact> latest = new Map<Id, LastContact>();
    Map<Id, Set<Id>> memberToHouseholds = memberMap(householdIds);

    Set<Id> parents = new Set<Id>(householdIds);
    parents.addAll(memberToHouseholds.keySet());

    Map<Id, LastContact> byParent = contactsByParent(parents);
    for (Id parentId : byParent.keySet()) {
      // Self-attribution always counts and is additive: a household that also appears
      // as a member of another must never lose its own activity.
      Set<Id> targets = new Set<Id>();
      if (householdIds.contains(parentId)) {
        targets.add(parentId);
      }
      if (memberToHouseholds.containsKey(parentId)) {
        targets.addAll(memberToHouseholds.get(parentId));
      }
      for (Id hhId : targets) {
        if (!householdIds.contains(hhId)) {
          continue;
        }
        LastContact current = latest.get(hhId);
        if (current == null) {
          current = new LastContact(null, null);
          latest.put(hhId, current);
        }
        current.mergeFrom(byParent.get(parentId));
      }
    }
    return latest;
  }

  /**
   * Contact per account, on the account alone. Two reads, because neither alone is enough:
   *
   *   1. The latest contact of any type, via ActivityHistories — the only read that
   *      reaches archived rows, so "never" really means never. Plain tasks are excluded
   *      unless their Type says call or email: a "GDPR consent" task is not a client
   *      conversation. The ActivityDate <= TODAY filter is load-bearing: the org holds
   *      319 closed Tasks dated in the future.
   *   2. The latest call, email and event inside the last 365 days, from Task and Event,
   *      which still hold every row that young. This is what the type split and the
   *      "no call in 6 months" filter read.
   *
   * Only accounts with a contact are in the result; absent reads as never contacted.
   */
  @TestVisible
  private static Map<Id, LastContact> contactsByParent(Set<Id> parents) {
    Map<Id, LastContact> out = new Map<Id, LastContact>();
    if (parents == null || parents.isEmpty()) {
      return out;
    }
    Set<String> typed = new Set<String>(CALL_TYPES);
    typed.addAll(EMAIL_TYPES);
    Map<Id, AdvisorCockpitActivity.Item> latest = AdvisorCockpitActivity.latestContact(
      parents,
      typed
    );
    for (Id parentId : latest.keySet()) {
      AdvisorCockpitActivity.Item h = latest.get(parentId);
      if (h.activityDate == null) {
        continue;
      }
      LastContact c = new LastContact(h.activityDate, h.subject);
      c.kind = contactKind(h.isTask, h.activitySubtype, h.activityType);
      out.put(parentId, c);
    }

    Date since = Date.today().addDays(-TYPE_WINDOW_DAYS);
    for (Task t : [
      SELECT AccountId, TaskSubtype, Type, ActivityDate, Subject
      FROM Task
      WHERE
        AccountId IN :parents
        AND IsClosed = TRUE
        AND ActivityDate >= :since
        AND ActivityDate <= TODAY
        AND (TaskSubtype != 'Task'
        OR Type IN :typed)
      WITH USER_MODE
      LIMIT 20000
    ]) {
      noteTyped(
        out,
        t.AccountId,
        contactKind(true, t.TaskSubtype, t.Type),
        t.ActivityDate,
        t.Subject
      );
    }
    for (Event e : [
      SELECT AccountId, ActivityDate, Subject
      FROM Event
      WHERE
        AccountId IN :parents
        AND ActivityDate >= :since
        AND ActivityDate <= TODAY
      WITH USER_MODE
      LIMIT 20000
    ]) {
      noteTyped(out, e.AccountId, CONTACT_EVENT, e.ActivityDate, e.Subject);
    }
    return out;
  }

  private static void noteTyped(
    Map<Id, LastContact> out,
    Id accountId,
    String kind,
    Date d,
    String subject
  ) {
    if (accountId == null || d == null) {
      return;
    }
    LastContact c = out.get(accountId);
    if (c == null) {
      // ActivityHistories and Task.AccountId can disagree on an edge case; a dated
      // contact inside the window always means "contacted".
      c = new LastContact(d, subject);
      c.kind = kind;
      out.put(accountId, c);
    }
    c.noteType(kind, d);
  }

  /** call, email, event or other, from an activity's task flag, subtype and Type. */
  @TestVisible
  private static String contactKind(
    Boolean isTask,
    String subtype,
    String type
  ) {
    if (isTask == false) {
      return CONTACT_EVENT;
    }
    if ('Call'.equalsIgnoreCase(subtype) || CALL_TYPES.contains(type)) {
      return CONTACT_CALL;
    }
    if (
      'Email'.equalsIgnoreCase(subtype) ||
      'ListEmail'.equalsIgnoreCase(subtype) ||
      EMAIL_TYPES.contains(type)
    ) {
      return CONTACT_EMAIL;
    }
    return CONTACT_OTHER;
  }

  // ── Small helpers ─────────────────────────────────────────────────────────

  private static void addEdge(
    Map<Id, Set<Id>> edges,
    Id memberId,
    Id householdId
  ) {
    if (!edges.containsKey(memberId)) {
      edges.put(memberId, new Set<Id>());
    }
    edges.get(memberId).add(householdId);
  }

  private static List<List<Id>> chunked(Set<Id> ids, Integer size) {
    List<List<Id>> out = new List<List<Id>>();
    List<Id> current = new List<Id>();
    for (Id i : ids) {
      current.add(i);
      if (current.size() == size) {
        out.add(current);
        current = new List<Id>();
      }
    }
    if (!current.isEmpty()) {
      out.add(current);
    }
    return out;
  }

  private static Integer compareNames(String a, String b) {
    if (a == null && b == null) {
      return 0;
    }
    if (a == null) {
      return -1;
    }
    if (b == null) {
      return 1;
    }
    return a.compareTo(b);
  }

  /** RelatedHouseholdAccount__c is free text; only accept real Account Ids. */
  private static Id toAccountId(String raw) {
    if (String.isBlank(raw)) {
      return null;
    }
    try {
      Id candidate = (Id) raw.trim();
      return candidate.getSobjectType() == Account.SObjectType
        ? candidate
        : null;
    } catch (Exception e) {
      return null;
    }
  }

  /** Which recency cohort a staleness in days falls into. */
  @TestVisible
  private static String cohortFor(Integer days) {
    if (days == null) {
      return COHORT_NEVER;
    }
    if (days > 365) {
      return COHORT_OVER_12M;
    }
    if (days > 180) {
      return COHORT_6_12M;
    }
    return days > 90 ? COHORT_3_6M : COHORT_RECENT;
  }

  /**
   * Whether a customer row passes a recency filter. `nc6m` keeps rows not contacted in
   * 6 months, never contacted included; `nc6m|call` asks the same of calls alone. Only
   * households and accounts are customers: leads and opportunities always pass, so the
   * filter never quietly empties the rest of the list.
   */
  @TestVisible
  private static Boolean passesRecency(UnifiedRow r, String filter) {
    if (String.isBlank(filter)) {
      return true;
    }
    String key = filter.substringBefore('|').trim().toLowerCase();
    if (!RECENCY_DAYS.containsKey(key)) {
      // A plain cohort key, as the older filter sent: exact match.
      return key.equalsIgnoreCase(r.cohort);
    }
    if (!isCustomer(r.recordType)) {
      return true;
    }
    String type = filter.contains('|') ? filter.substringAfter('|').trim() : '';
    Integer days = r.daysSince(type);
    return days == null || days > RECENCY_DAYS.get(key);
  }

  private static Boolean isCustomer(String recordType) {
    return recordType == TYPE_HOUSEHOLD ||
      recordType == TYPE_PERSON ||
      recordType == TYPE_BUSINESS;
  }

  /** Copies a contact's date, type and per-type days onto a list row. */
  private static void applyContact(UnifiedRow r, LastContact lc) {
    r.attentionDays = lc == null ? null : lc.daysSince(null);
    r.lastActivity = lc == null ? null : lc.subject;
    r.lastContactKind = lc == null ? null : lc.kind;
    r.lastCallDays = lc == null ? null : lc.daysSince(CONTACT_CALL);
    r.lastEmailDays = lc == null ? null : lc.daysSince(CONTACT_EMAIL);
    r.lastEventDays = lc == null ? null : lc.daysSince(CONTACT_EVENT);
    r.cohort = cohortFor(r.attentionDays);
    r.attentionVariant = statusFor(r.attentionDays);
  }

  private static String statusFor(Integer days) {
    if (days == null) {
      return 'never';
    }
    if (days > CRITICAL_DAYS) {
      return 'critical';
    }
    return days > OVERDUE_DAYS ? 'overdue' : 'ok';
  }

  // ── DTOs ──────────────────────────────────────────────────────────────────

  /**
   * Latest contact on a household or account: when, what it was called, and which type.
   * Plus the latest call, email and event inside the last 365 days, null when that type
   * was not used in the window.
   */
  @TestVisible
  private class LastContact {
    public Date activityDate;
    public String subject;
    /** call, email, event or other. */
    public String kind;
    public Date lastCall;
    public Date lastEmail;
    public Date lastEvent;

    public LastContact(Date activityDate, String subject) {
      this.activityDate = activityDate;
      this.subject = subject;
    }

    /** Record one typed contact inside the window, keeping the latest per type. */
    public void noteType(String type, Date d) {
      if (type == CONTACT_CALL) {
        this.lastCall = later(this.lastCall, d);
      } else if (type == CONTACT_EMAIL) {
        this.lastEmail = later(this.lastEmail, d);
      } else if (type == CONTACT_EVENT) {
        this.lastEvent = later(this.lastEvent, d);
      }
    }

    /** Fold another account's contact into this one: the latest of everything wins. */
    public void mergeFrom(LastContact o) {
      if (o == null) {
        return;
      }
      if (
        o.activityDate != null &&
        (this.activityDate == null ||
        o.activityDate > this.activityDate)
      ) {
        this.activityDate = o.activityDate;
        this.subject = o.subject;
        this.kind = o.kind;
      }
      this.lastCall = later(this.lastCall, o.lastCall);
      this.lastEmail = later(this.lastEmail, o.lastEmail);
      this.lastEvent = later(this.lastEvent, o.lastEvent);
    }

    /** Days since the latest contact of a type (blank or `any` for every type). */
    public Integer daysSince(String type) {
      Date d = String.isBlank(type) || type == 'any'
        ? this.activityDate
        : type == CONTACT_CALL
            ? this.lastCall
            : type == CONTACT_EMAIL
                ? this.lastEmail
                : type == CONTACT_EVENT ? this.lastEvent : this.activityDate;
      return d == null ? null : d.daysBetween(Date.today());
    }

    /** This contact as a session-cache entry; the reverse of `contactFromEntry`. */
    public AdvisorCockpitCache.Entry toEntry() {
      AdvisorCockpitCache.Entry e = new AdvisorCockpitCache.Entry(
        this.activityDate,
        this.subject
      );
      e.kind = this.kind;
      e.lastCall = this.lastCall;
      e.lastEmail = this.lastEmail;
      e.lastEvent = this.lastEvent;
      return e;
    }
  }

  private static LastContact contactFromEntry(AdvisorCockpitCache.Entry e) {
    if (e == null || e.activityDate == null) {
      return null;
    }
    LastContact c = new LastContact(e.activityDate, e.subject);
    c.kind = e.kind;
    c.lastCall = e.lastCall;
    c.lastEmail = e.lastEmail;
    c.lastEvent = e.lastEvent;
    return c;
  }

  private static Date later(Date a, Date b) {
    if (a == null) {
      return b;
    }
    if (b == null) {
      return a;
    }
    return a > b ? a : b;
  }

  public class MandateRollup {
    @AuraEnabled
    public Integer count = 0;
    @AuraEnabled
    public Decimal value = 0;

    /** Counts one more record and adds its amount, if it has one. */
    public void add(Decimal amount) {
      this.count++;
      if (amount != null) {
        this.value += amount;
      }
    }
  }

  public class UnifiedList {
    @AuraEnabled
    public List<UnifiedRow> rows;
    @AuraEnabled
    public Integer totalCount;
    @AuraEnabled
    public Integer householdCount;
    @AuraEnabled
    public Integer prospectCount;
    @AuraEnabled
    public Integer mandateCount;
    @AuraEnabled
    public Integer personCount;
    @AuraEnabled
    public Integer businessCount;
    @AuraEnabled
    public Integer shown;
    @AuraEnabled
    public List<CohortCount> cohorts;
    /** Customers left by each recency choice: '' (all), nc3m, nc6m, nc12m. */
    @AuraEnabled
    public List<CohortCount> recency;
  }

  public class CohortCount {
    @AuraEnabled
    public String key;
    @AuraEnabled
    public Integer count;

    public CohortCount() {
      this.count = 0;
    }

    public CohortCount(String key, Integer count) {
      this.key = key;
      this.count = count;
    }
  }

  /** A record's annual review expiry: days left (negative once expired), and whose. */
  private class Review {
    public Integer days;
    public String source;

    public Review(Integer days, String source) {
      this.days = days;
      this.source = source;
    }
  }

  /** Worst-first across all three types: nothing-ever-recorded, then longest waiting. */
  public class UnifiedRow implements Comparable {
    @AuraEnabled
    public String id;
    @AuraEnabled
    public String url;
    @AuraEnabled
    public String recordType;
    @AuraEnabled
    public String typeLabel;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String subtitle;
    @AuraEnabled
    public String badge;
    @AuraEnabled
    public Integer attentionDays;
    /** Recency cohort: never, over2y, y1to2, m6to12, recent. Orders before value. */
    @AuraEnabled
    public String cohort;
    /** What this row is worth, used to order within a cohort. Null sorts last. */
    @AuraEnabled
    public Decimal value;
    @AuraEnabled
    public String attentionLabel;
    /** The subject of the last logged activity, for the household list's tooltip. */
    @AuraEnabled
    public String lastActivity;
    @AuraEnabled
    public String attentionVariant;
    @AuraEnabled
    public Decimal amount;
    /** In the team scopes: `owner` or `team`. Null in Mine, where everything is owned. */
    @AuraEnabled
    public String relation;
    /** The relation badge text: "Owner", or "Team · Advisor". */
    @AuraEnabled
    public String relationLabel;
    /** Opportunities only: the stage, its probability and how long it has sat there. */
    @AuraEnabled
    public String stage;
    @AuraEnabled
    public Decimal probability;
    @AuraEnabled
    public Integer daysInStage;
    @AuraEnabled
    public Date closeDate;
    /** Customers: the type of the last contact — call, email, event or other. */
    @AuraEnabled
    public String lastContactKind;
    /** Customers: days since the last call, email and event; null if none in 365 days. */
    @AuraEnabled
    public Integer lastCallDays;
    @AuraEnabled
    public Integer lastEmailDays;
    @AuraEnabled
    public Integer lastEventDays;
    /**
     * Customers: days until the annual review documentation expires (Doc_Expires_In__c),
     * negative once expired; for a household, the soonest across it and its members.
     * Null when no review is recorded.
     */
    @AuraEnabled
    public Integer reviewDays;
    @AuraEnabled
    public Date reviewDate;
    /** For a household, whose expiry it is when it is a member's. */
    @AuraEnabled
    public String reviewSource;
    /** Person Accounts: the birthdate, and days until the next birthday. */
    @AuraEnabled
    public Date birthdate;
    @AuraEnabled
    public Integer birthdayInDays;
    @AuraEnabled
    public Integer turningAge;
    /** Person and Business Accounts: customer, prospect or other, from Account.Type. */
    @AuraEnabled
    public String segment;

    /** Copies the owner or team relation onto the row, for its badge. */
    public void applyRelation(AdvisorCockpitScope.Relation rel) {
      this.relation = rel?.kind;
      this.relationLabel = rel?.label;
    }

    /** Days since the last contact of a type; blank for any type. */
    public Integer daysSince(String type) {
      if (String.isBlank(type) || type == 'any') {
        return this.attentionDays;
      }
      if (type == CONTACT_CALL) {
        return this.lastCallDays;
      }
      if (type == CONTACT_EMAIL) {
        return this.lastEmailDays;
      }
      return type == CONTACT_EVENT ? this.lastEventDays : this.attentionDays;
    }

    /** Stalest cohort first; within a cohort, the most valuable first. */
    public Integer compareTo(Object other) {
      UnifiedRow o = (UnifiedRow) other;
      Integer a = COHORT_ORDER.containsKey(this.cohort)
        ? COHORT_ORDER.get(this.cohort)
        : 4;
      Integer b = COHORT_ORDER.containsKey(o.cohort)
        ? COHORT_ORDER.get(o.cohort)
        : 4;
      if (a != b) {
        return a < b ? -1 : 1;
      }
      Decimal va = this.value == null ? -1 : this.value;
      Decimal vb = o.value == null ? -1 : o.value;
      if (va != vb) {
        return va > vb ? -1 : 1;
      }
      return compareNames(this.name, o.name);
    }
  }

  public class WorkQueue {
    @AuraEnabled
    public List<QueueGroup> groups;
    @AuraEnabled
    public Integer total;
    @AuraEnabled
    public Integer doneThisWeek;
  }

  public class QueueGroup {
    /** The record type every item in the group shares, so the UI can colour by type. */
    @AuraEnabled
    public String recordType;
    @AuraEnabled
    public String title;
    @AuraEnabled
    public String subtitle;
    @AuraEnabled
    public Integer count;
    @AuraEnabled
    public List<QueueItem> items;
  }

  public class QueueItem {
    @AuraEnabled
    public String id;
    @AuraEnabled
    public String recordType;
    @AuraEnabled
    public String typeLabel;
    @AuraEnabled
    public String title;
    @AuraEnabled
    public String detail;
    @AuraEnabled
    public String ageLabel;
    @AuraEnabled
    public Integer ageDays;
    @AuraEnabled
    public Decimal value;
    /** A status that overrides the type's default badge, e.g. `review`. */
    @AuraEnabled
    public String status;
    /** `owner` or `team`. Null for tasks, which follow their assignee instead. */
    @AuraEnabled
    public String relation;
    @AuraEnabled
    public String relationLabel;
    /** Annual review items: days until the documentation expires, negative if expired. */
    @AuraEnabled
    public Integer reviewDays;

    /** Copies the owner or team relation onto the item, for its badge. */
    public void applyRelation(AdvisorCockpitScope.Relation rel) {
      this.relation = rel?.kind;
      this.relationLabel = rel?.label;
    }
  }

  public class Birthdays {
    /** How many days ahead the list looks. */
    @AuraEnabled
    public Integer days;
    @AuraEnabled
    public List<BirthdayRow> rows;
    /** Birthdates on 1 January left out as year-only placeholders. */
    @AuraEnabled
    public Integer placeholderCount;
  }

  /** One upcoming birthday, soonest first; on the same day, by name. */
  public class BirthdayRow implements Comparable {
    @AuraEnabled
    public String id;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public Date birthdate;
    @AuraEnabled
    public Date nextBirthday;
    @AuraEnabled
    public Integer inDays;
    @AuraEnabled
    public Integer turningAge;
    /** 30, 40, 50 …: the birthdays worth more than a message. */
    @AuraEnabled
    public Boolean roundAge;
    @AuraEnabled
    public String householdName;
    @AuraEnabled
    public String relation;
    @AuraEnabled
    public String relationLabel;

    /** Soonest birthday first; same day, by name. */
    public Integer compareTo(Object other) {
      BirthdayRow o = (BirthdayRow) other;
      if (this.inDays != o.inDays) {
        return this.inDays < o.inDays ? -1 : 1;
      }
      return compareNames(this.name, o.name);
    }
  }

  /** An annual review to sort: soonest expiry first, then the most valuable. */
  private class ReviewItem implements Comparable {
    public Account account;
    public Review review;

    public ReviewItem(Account account, Review review) {
      this.account = account;
      this.review = review;
    }

    /** Soonest expiry first, then the most valuable. */
    public Integer compareTo(Object other) {
      ReviewItem o = (ReviewItem) other;
      if (this.review.days != o.review.days) {
        return this.review.days < o.review.days ? -1 : 1;
      }
      Decimal a = this.account.FF_AllAssetsTotalHH__c == null
        ? -1
        : this.account.FF_AllAssetsTotalHH__c;
      Decimal b = o.account.FF_AllAssetsTotalHH__c == null
        ? -1
        : o.account.FF_AllAssetsTotalHH__c;
      return a == b ? 0 : (a > b ? -1 : 1);
    }
  }

  /**
   * One record's detail panel. `nudge` and `stages` are explicitly type-specific rather
   * than pretending to be generic; the sections genuinely are the same shape across all
   * three types, so they share one primitive.
   *
   * Cells carry RAW values with a `kind`, not formatted strings, so money and dates are
   * still formatted client-side like everything else in this repo.
   */
  public class RecordDetail {
    @AuraEnabled
    public String recordType;
    @AuraEnabled
    public String id;
    @AuraEnabled
    public String url;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String subtitle;
    @AuraEnabled
    public String statusVariant;
    @AuraEnabled
    public List<Stat> stats;
    @AuraEnabled
    public List<DetailChip> chips;
    @AuraEnabled
    public List<DetailSection> sections;
    @AuraEnabled
    public ProspectNudge nudge;
    @AuraEnabled
    public List<StageStep> stages;
    /** Typed fields for the task edit form, so the UI never parses display labels. */
    @AuraEnabled
    public TaskFields task;
  }

  /** The editable task fields, kept typed so the client reads them directly. */
  public class TaskFields {
    @AuraEnabled
    public String status;
    @AuraEnabled
    public Date dueDate;
    @AuraEnabled
    public String ownerId;
  }

  public class Stat {
    @AuraEnabled
    public String label;
    @AuraEnabled
    public String kind;
    @AuraEnabled
    public Object value;
    @AuraEnabled
    public String help;
  }

  public class DetailChip {
    @AuraEnabled
    public String label;
    @AuraEnabled
    public String variant;
  }

  public class DetailCell {
    @AuraEnabled
    public String label;
    @AuraEnabled
    public String kind;
    @AuraEnabled
    public Object value;
  }

  public class DetailRow {
    @AuraEnabled
    public String id;
    @AuraEnabled
    public String url;
    @AuraEnabled
    public String title;
    @AuraEnabled
    public String subtitle;
    @AuraEnabled
    public String chipLabel;
    @AuraEnabled
    public String chipVariant;
    @AuraEnabled
    public List<DetailCell> cells;
  }

  public class DetailSection {
    /** Addressable name, so the panel can ask for this section's full set. */
    @AuraEnabled
    public String key;
    @AuraEnabled
    public String title;
    @AuraEnabled
    public String kind;
    @AuraEnabled
    public String emptyText;
    @AuraEnabled
    public String footnote;
    @AuraEnabled
    public Integer total;
    @AuraEnabled
    public List<String> columns;
    @AuraEnabled
    public List<DetailRow> rows;
  }

  public class ProspectNudge {
    @AuraEnabled
    public String rating;
    @AuraEnabled
    public String body;
  }

  public class StageStep {
    @AuraEnabled
    public String label;
    @AuraEnabled
    public Boolean done;
    @AuraEnabled
    public Boolean current;
  }

  public class Kpis {
    @AuraEnabled
    public Integer householdCount;
    @AuraEnabled
    public Integer overdueCount;
    @AuraEnabled
    public Integer neverContacted;
    @AuraEnabled
    public Integer contactedCount;
    @AuraEnabled
    public Integer prospectCount;
    @AuraEnabled
    public Integer mandateCount;
    @AuraEnabled
    public Decimal openPipeline;
    @AuraEnabled
    public Integer overdueDays;
    @AuraEnabled
    public Integer criticalDays;
    @AuraEnabled
    public Date asOf;
    @AuraEnabled
    public Boolean viewingOwnBook;
    @AuraEnabled
    public Decimal bookValue;
    @AuraEnabled
    public Integer contactedThisQuarter;
    @AuraEnabled
    public Integer overdueTasks;
    @AuraEnabled
    public Integer mandatesPastClose;
    /** Person and Business Accounts in scope, for the Overview tab count. */
    @AuraEnabled
    public Integer accountCount;
    /** Households with a call, an email and an event in the last 3 months. */
    @AuraEnabled
    public Integer calledThisQuarter;
    @AuraEnabled
    public Integer emailedThisQuarter;
    @AuraEnabled
    public Integer metThisQuarter;
    /** The book by type and relation, for the page header. */
    @AuraEnabled
    public Integer householdsOwned;
    @AuraEnabled
    public Integer householdsTeam;
    @AuraEnabled
    public Integer personsOwned;
    @AuraEnabled
    public Integer personsTeam;
    @AuraEnabled
    public Integer businessesOwned;
    @AuraEnabled
    public Integer businessesTeam;
  }

  private static Boolean withinQuarter(Integer days) {
    return days != null && days <= 90;
  }

  public class Option {
    @AuraEnabled
    public String label;
    @AuraEnabled
    public String value;
    @AuraEnabled
    public String detail;

    public Option(String label, String value) {
      this.label = label;
      this.value = value;
    }
  }

  public class ViewAsOptions {
    @AuraEnabled
    public Boolean canViewAny;
    @AuraEnabled
    public String currentUserId;
    @AuraEnabled
    public String currentUserName;
    @AuraEnabled
    public List<Option> advisors;
  }

  /** One household, typed per card. Values are raw; the client formats them. */
  public class HouseholdOverview {
    /** Next portfolio review; advisors set it from Household 360 when it is blank. */
    @AuraEnabled
    public Date nextReviewDate;
    @AuraEnabled
    public String id;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String ownerName;
    @AuraEnabled
    public String location;
    @AuraEnabled
    public List<String> memberNames;
    @AuraEnabled
    public Decimal aum;
    @AuraEnabled
    public Date lastContactDate;
    @AuraEnabled
    public String lastContactSubject;
    /** call, email, event or other: what the last contact was. */
    @AuraEnabled
    public String lastContactKind;
    /** The latest call, email and event in the last 365 days; null if none. */
    @AuraEnabled
    public Date lastCallDate;
    @AuraEnabled
    public Date lastEmailDate;
    @AuraEnabled
    public Date lastEventDate;
    /** Annual review: days until the documentation expires, negative once expired. */
    @AuraEnabled
    public Integer reviewDays;
    @AuraEnabled
    public Date reviewDate;
    /** The member whose expiry it is, when it is not the household's own. */
    @AuraEnabled
    public String reviewSource;
    @AuraEnabled
    public Integer daysSinceContact;
    /** never / critical / overdue / ok, on the same thresholds as every other view. */
    @AuraEnabled
    public String contactStatus;
    @AuraEnabled
    public Integer openOppCount;
    @AuraEnabled
    public Decimal openPipeline;
    @AuraEnabled
    public DetailSection accounts;
    @AuraEnabled
    public Integer accountTotal;
    @AuraEnabled
    public List<OppLine> opportunities;
    @AuraEnabled
    public List<TaskLine> tasks;
    @AuraEnabled
    public Integer taskTotal;
    @AuraEnabled
    public List<EventLine> events;
    @AuraEnabled
    public List<TimelineItem> timeline;
    /** The org's first closed Task status, used when a task is ticked off. */
    @AuraEnabled
    public String completedStatus;
    /** What a logged call or a new task can be linked to: the household, then members. */
    @AuraEnabled
    public List<LinkOption> links;
  }

  /** One record a task can hang off, for the "Linked to" choice in the write dialogs. */
  public class LinkOption {
    @AuraEnabled
    public String id;
    @AuraEnabled
    public String label;
    /** household, person or company — drives the chip's icon. */
    @AuraEnabled
    public String kind;
  }

  public class OppLine {
    @AuraEnabled
    public String id;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String stage;
    /** Drives the stage picker: each sales process has its own stages. */
    @AuraEnabled
    public String recordTypeId;
    @AuraEnabled
    public Decimal amount;
    @AuraEnabled
    public Date closeDate;
    /** Positive when the close date has passed. */
    @AuraEnabled
    public Integer daysPastClose;
    @AuraEnabled
    public String accountName;
    @AuraEnabled
    public Integer daysInStage;
    @AuraEnabled
    public Date createdDate;
    @AuraEnabled
    public String ownerName;
  }

  public class TaskLine {
    @AuraEnabled
    public String id;
    @AuraEnabled
    public String subject;
    @AuraEnabled
    public Date dueDate;
    /** Positive when overdue, negative when still ahead, null when undated. */
    @AuraEnabled
    public Integer daysOverdue;
    @AuraEnabled
    public String status;
    @AuraEnabled
    public String priority;
    @AuraEnabled
    public String ownerName;
    @AuraEnabled
    public String onName;
  }

  public class EventLine {
    @AuraEnabled
    public String id;
    @AuraEnabled
    public String subject;
    @AuraEnabled
    public Datetime startDateTime;
    /** Lets a reschedule keep the meeting's length. */
    @AuraEnabled
    public Datetime endDateTime;
    @AuraEnabled
    public String location;
    @AuraEnabled
    public String ownerName;
    @AuraEnabled
    public String onName;
  }

  /** Newest first, undated last, across activity, opportunities and conversions. */
  public class TimelineItem implements Comparable {
    @AuraEnabled
    public String id;
    /** call / meeting / email / task / opportunity / lead */
    @AuraEnabled
    public String kind;
    @AuraEnabled
    public String title;
    @AuraEnabled
    public Date activityDate;
    @AuraEnabled
    public Integer durationMinutes;
    @AuraEnabled
    public String ownerName;
    @AuraEnabled
    public String onName;
    @AuraEnabled
    public String detail;

    /** Newest first; undated entries last. */
    public Integer compareTo(Object other) {
      TimelineItem o = (TimelineItem) other;
      if (this.activityDate == o.activityDate) {
        return 0;
      }
      if (this.activityDate == null) {
        return 1;
      }
      if (o.activityDate == null) {
        return -1;
      }
      return this.activityDate > o.activityDate ? -1 : 1;
    }
  }

  /** The Pipeline tab: open opportunities in stage columns. */
  public class PipelineData {
    @AuraEnabled
    public List<PipelineStage> stages;
    /** Open opportunities in scope, loaded or not. */
    @AuraEnabled
    public Integer total;
    /** Opportunities actually loaded into the columns. */
    @AuraEnabled
    public Integer shown;
    /** Amount across every open opportunity in scope, loaded or not. */
    @AuraEnabled
    public Decimal totalAmount;
    /** Amount × probability across every open opportunity in scope. */
    @AuraEnabled
    public Decimal weightedAmount;
    @AuraEnabled
    public Integer limitSize;
  }

  /** One stage column, ordered by the org's stage order, then by name. */
  public class PipelineStage implements Comparable {
    @AuraEnabled
    public String key;
    @AuraEnabled
    public String label;
    @AuraEnabled
    public Integer sortOrder;
    @AuraEnabled
    public Integer count = 0;
    @AuraEnabled
    public Decimal amount = 0;
    /** Amount × probability across the stage's deals. */
    @AuraEnabled
    public Decimal weightedAmount = 0;
    /** The deals shown in the column, capped; the totals cover every deal. */
    @AuraEnabled
    public List<MandateRow> cards = new List<MandateRow>();

    public PipelineStage(String key) {
      this.key = key;
      this.label = String.isBlank(key) ? 'No stage' : key;
    }

    /** Count one deal into the stage totals; returns its weighted amount. */
    public Decimal tally(Decimal amt, Decimal probability) {
      this.count++;
      if (amt == null) {
        return 0;
      }
      this.amount += amt;
      Decimal weighted = probability == null ? 0 : amt * probability / 100;
      this.weightedAmount += weighted;
      return weighted;
    }

    /** A card for one of the largest deals; the totals come from tally(). */
    public void add(MandateRow r) {
      this.cards.add(r);
    }

    /** The org's stage order (OpportunityStage.SortOrder); unknown stages last, by name. */
    public Integer compareTo(Object other) {
      PipelineStage o = (PipelineStage) other;
      if (this.sortOrder != o.sortOrder) {
        if (this.sortOrder == null) {
          return 1;
        }
        if (o.sortOrder == null) {
          return -1;
        }
        return this.sortOrder < o.sortOrder ? -1 : 1;
      }
      return compareNames(this.label, o.label);
    }
  }

  public class MandateRow {
    @AuraEnabled
    public String id;
    @AuraEnabled
    public String url;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String accountName;
    @AuraEnabled
    public String accountUrl;
    @AuraEnabled
    public String stage;
    @AuraEnabled
    public Decimal amount;
    @AuraEnabled
    public Date closeDate;
    @AuraEnabled
    public Integer daysToClose;
    @AuraEnabled
    public String relation;
    @AuraEnabled
    public String relationLabel;
    @AuraEnabled
    public Decimal probability;
    @AuraEnabled
    public Integer daysInStage;

    public MandateRow(Opportunity o) {
      this.id = o.Id;
      this.url = '/' + o.Id;
      this.name = o.Name;
      this.accountName = o.AccountId == null ? null : o.Account.Name;
      this.accountUrl = o.AccountId == null ? null : '/' + o.AccountId;
      this.stage = o.StageName;
      this.probability = o.Probability;
      this.daysInStage = o.LastStageChangeInDays;
      this.amount = o.Amount;
      this.closeDate = o.CloseDate;
      this.daysToClose = o.CloseDate == null
        ? null
        : Date.today().daysBetween(o.CloseDate);
    }
  }
}
