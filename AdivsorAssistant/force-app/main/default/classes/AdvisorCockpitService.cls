/**
 * Read-only data service for the Advisor 360 Cockpit.
 *
 * Scope
 * -----
 *   Mine     — records the viewing advisor owns.
 *   My team  — plus households reachable through an account team row on the household
 *              itself or on any of its members. Only 8.7% of households in this org
 *              carry an AccountTeamMember row of their own, while 13,244 person accounts
 *              do, so the member hop is what makes team scope mean anything.
 *
 * Viewing another advisor's book ("view as")
 * ------------------------------------------
 * `advisorId` re-points the OWNERSHIP FILTER at another user. It is NOT impersonation:
 * every query still runs as the caller, `with sharing` and in USER_MODE, so the result is
 * "that advisor's book, as much of it as I am allowed to see". A viewer can never see a
 * record through this that they could not already open directly. The control is gated on
 * the `Advisor_Cockpit_View_Any_Advisor` custom permission so it does not appear for
 * ordinary advisors, and the gate is enforced here, not only in the UI.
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
 *      population the watchlist exists to surface.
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
  @TestVisible
  private static final Integer WATCHLIST_SIZE = 10;

  /** Parents per ActivityHistories query; the relationship parent-row ceiling binds. */
  private static final Integer PARENT_CHUNK = 500;
  /** Rows loaded per board column. Search then filters client-side over these. */
  private static final Integer COLUMN_LIMIT = 200;
  /** Rows in a detail panel's activity timeline. */
  private static final Integer ACTIVITY_LIMIT = 10;
  /** Rows per page when a panel is opened up. */
  private static final Integer SECTION_PAGE = 50;
  /** Rows per Household 360 card: enough to work from, bounded for a click-to-peek. */
  private static final Integer HH360_ROWS = 25;
  /** Entries in the Household 360 timeline, after merging every source. */
  private static final Integer HH360_TIMELINE = 15;
  /** Upcoming meetings shown; the org holds very few future Events at all. */
  private static final Integer HH360_EVENTS = 5;

  private static final String HOUSEHOLD_RT = 'IndustriesHousehold';
  private static final String BUSINESS_RT = 'IndustriesBusiness';
  private static final String VIEW_ANY_PERM = 'Advisor_Cockpit_View_Any_Advisor';

  public static final String SCOPE_MINE = 'mine';
  public static final String SCOPE_TEAM = 'team';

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
  public static final String COHORT_OVER_2Y = 'over2y';
  public static final String COHORT_1_2Y = 'y1to2';
  public static final String COHORT_6_12M = 'm6to12';
  public static final String COHORT_RECENT = 'recent';

  private static final Map<String, Integer> COHORT_ORDER = new Map<String, Integer>{
    COHORT_NEVER => 0,
    COHORT_OVER_2Y => 1,
    COHORT_1_2Y => 2,
    COHORT_6_12M => 3,
    COHORT_RECENT => 4
  };

  public static final String TYPE_HOUSEHOLD = 'household';
  public static final String TYPE_PERSON = 'person';
  public static final String TYPE_BUSINESS = 'business';
  public static final String TYPE_TASK = 'task';
  public static final String TYPE_PROSPECT = 'prospect';
  public static final String TYPE_MANDATE = 'mandate';

  // ── View-as ───────────────────────────────────────────────────────────────

  /**
   * Whose book to show. Falls back to the caller whenever the requested advisor is blank,
   * invalid, or the caller lacks the gating permission — it never throws, because a
   * missing permission should quietly show your own book, not break the page.
   */
  private static Id effectiveOwnerId(String advisorId) {
    if (String.isBlank(advisorId) || !canViewAnyAdvisor()) {
      return UserInfo.getUserId();
    }
    try {
      Id requested = (Id) advisorId.trim();
      return requested.getSobjectType() == User.SObjectType
        ? requested
        : UserInfo.getUserId();
    } catch (Exception e) {
      return UserInfo.getUserId();
    }
  }

  @TestVisible
  private static Boolean canViewAnyAdvisor() {
    return FeatureManagement.checkPermission(VIEW_ANY_PERM);
  }

  /**
   * Advisors the viewer may switch to: every active user who owns at least one household.
   * Returns an empty list without the permission, so the UI simply has nothing to show.
   */
  @AuraEnabled(cacheable=true)
  public static ViewAsOptions getAdvisors() {
    try {
      ViewAsOptions opts = new ViewAsOptions();
      opts.canViewAny = canViewAnyAdvisor();
      opts.advisors = new List<Option>();
      opts.currentUserId = UserInfo.getUserId();
      opts.currentUserName = UserInfo.getName();
      if (!opts.canViewAny) {
        return opts;
      }

      for (AggregateResult ar : [
        SELECT OwnerId oid, Owner.Name nm, COUNT(Id) n
        FROM Account
        WHERE RecordType.DeveloperName = :HOUSEHOLD_RT AND Owner.IsActive = TRUE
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
      throw new AuraHandledException(
        'Failed to load the advisor list: ' + e.getMessage()
      );
    }
  }

  // ── KPIs ──────────────────────────────────────────────────────────────────

  @AuraEnabled(cacheable=true)
  public static Kpis getKpis(String scope, String advisorId) {
    try {
      Id ownerId = effectiveOwnerId(advisorId);
      Set<Id> hhIds = householdsInScope(scope, ownerId);
      Map<Id, LastContact> recency = lastContactByHousehold(hhIds);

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
      Date quarterAgo = Date.today().addDays(-90);
      Integer recent = 0;
      for (Id hhId : hhIds) {
        LastContact lc = recency.get(hhId);
        if (lc != null && lc.activityDate >= quarterAgo) {
          recent++;
        }
      }
      k.contactedThisQuarter = recent;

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
        WHERE IsClosed = FALSE AND OwnerId = :ownerId AND CloseDate < TODAY
        WITH USER_MODE
      ];

      // Pipeline from open opportunities. Unlike AUM — non-zero on only 24% of
      // households — Amount is populated on 2,330 of 2,802 open opportunities, so this
      // is a money figure that can be shown honestly.
      for (AggregateResult ar : [
        SELECT COUNT(Id) n, SUM(Amount) total
        FROM Opportunity
        WHERE IsClosed = FALSE AND OwnerId = :ownerId
        WITH USER_MODE
      ]) {
        k.mandateCount = (Integer) ar.get('n');
        k.openPipeline = (Decimal) ar.get('total');
      }
      if (k.openPipeline == null) {
        k.openPipeline = 0;
      }

      k.prospectCount = [
        SELECT COUNT()
        FROM Lead
        WHERE IsConverted = FALSE AND OwnerId = :ownerId
        WITH USER_MODE
      ];
      return k;
    } catch (Exception e) {
      throw new AuraHandledException(
        'Failed to load cockpit KPIs: ' + e.getMessage()
      );
    }
  }

  // ── Watchlist ─────────────────────────────────────────────────────────────

  /** Households in scope that have gone longest without contact, worst first. */
  @AuraEnabled(cacheable=true)
  public static List<WatchRow> getWatchlist(String scope, String advisorId) {
    try {
      Id ownerId = effectiveOwnerId(advisorId);
      Set<Id> hhIds = householdsInScope(scope, ownerId);
      if (hhIds.isEmpty()) {
        return new List<WatchRow>();
      }
      List<WatchRow> rows = householdRows(
        hhIds,
        lastContactByHousehold(hhIds),
        new Map<Id, MandateRollup>()
      );
      rows.sort();
      return rows.size() > WATCHLIST_SIZE ? firstN(rows, WATCHLIST_SIZE) : rows;
    } catch (Exception e) {
      throw new AuraHandledException(
        'Failed to load the watchlist: ' + e.getMessage()
      );
    }
  }

  // ── Board ─────────────────────────────────────────────────────────────────

  /** Prospects, households and mandates for the lifecycle board, in one round trip. */
  @AuraEnabled(cacheable=true)
  public static BoardData getBoard(String scope, String advisorId) {
    try {
      Id ownerId = effectiveOwnerId(advisorId);
      BoardData b = new BoardData();

      Set<Id> hhIds = householdsInScope(scope, ownerId);
      Map<Id, LastContact> recency = lastContactByHousehold(hhIds);
      Map<Id, MandateRollup> mandates = mandatesByHousehold(hhIds);

      List<WatchRow> households = householdRows(hhIds, recency, mandates);
      households.sort();
      b.householdTotal = households.size();
      b.households = households.size() > COLUMN_LIMIT
        ? firstN(households, COLUMN_LIMIT)
        : households;

      b.prospects = prospectRows(ownerId);
      b.prospectTotal = [
        SELECT COUNT()
        FROM Lead
        WHERE IsConverted = FALSE AND OwnerId = :ownerId
        WITH USER_MODE
      ];

      b.mandates = mandateRows(ownerId);
      b.mandateTotal = [
        SELECT COUNT()
        FROM Opportunity
        WHERE IsClosed = FALSE AND OwnerId = :ownerId
        WITH USER_MODE
      ];
      b.columnLimit = COLUMN_LIMIT;
      return b;
    } catch (Exception e) {
      throw new AuraHandledException(
        'Failed to load the board: ' + e.getMessage()
      );
    }
  }

  private static List<ProspectRow> prospectRows(Id ownerId) {
    List<ProspectRow> rows = new List<ProspectRow>();
    for (Lead l : [
      SELECT Id, Name, Company, Status, Rating, CreatedDate, LastActivityDate
      FROM Lead
      WHERE IsConverted = FALSE AND OwnerId = :ownerId
      WITH USER_MODE
      ORDER BY CreatedDate DESC
      LIMIT 200
    ]) {
      rows.add(new ProspectRow(l));
    }
    return rows;
  }

  private static List<MandateRow> mandateRows(Id ownerId) {
    List<MandateRow> rows = new List<MandateRow>();
    for (Opportunity o : [
      SELECT Id, Name, StageName, Amount, CloseDate, AccountId, Account.Name
      FROM Opportunity
      WHERE IsClosed = FALSE AND OwnerId = :ownerId
      WITH USER_MODE
      ORDER BY CloseDate ASC NULLS LAST
      LIMIT 200
    ]) {
      rows.add(new MandateRow(o));
    }
    return rows;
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
      Boolean wantPeople =
        String.isBlank(typeFilter) || TYPE_PERSON.equalsIgnoreCase(typeFilter);
      Boolean wantBusinesses =
        String.isBlank(typeFilter) ||
        TYPE_BUSINESS.equalsIgnoreCase(typeFilter);
      Boolean wantProspects =
        String.isBlank(typeFilter) ||
        TYPE_PROSPECT.equalsIgnoreCase(typeFilter);
      Boolean wantMandates =
        String.isBlank(typeFilter) || TYPE_MANDATE.equalsIgnoreCase(typeFilter);

      // Counts are always for every type, whatever is filtered, so the chips can show
      // what switching to them would reveal.
      Set<Id> hhIds = householdsInScope(scope, ownerId);
      out.householdCount = hhIds.size();
      out.prospectCount = [
        SELECT COUNT()
        FROM Lead
        WHERE IsConverted = FALSE AND OwnerId = :ownerId
        WITH USER_MODE
      ];
      out.mandateCount = [
        SELECT COUNT()
        FROM Opportunity
        WHERE IsClosed = FALSE AND OwnerId = :ownerId
        WITH USER_MODE
      ];
      out.personCount = [
        SELECT COUNT()
        FROM Account
        WHERE IsPersonAccount = TRUE AND OwnerId = :ownerId
        WITH USER_MODE
      ];
      out.businessCount = [
        SELECT COUNT()
        FROM Account
        WHERE RecordType.DeveloperName = :BUSINESS_RT AND OwnerId = :ownerId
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
            r.attentionDays = lc == null
              ? null
              : lc.activityDate.daysBetween(Date.today());
            r.attentionLabel = lc == null
              ? 'Never contacted'
              : r.attentionDays + ' d since contact';
            r.attentionVariant = statusFor(r.attentionDays);
            r.cohort = cohortFor(r.attentionDays);
            r.lastActivity = lc == null ? null : lc.subject;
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
            out.rows.add(r);
          }
        }
      }

      if (wantPeople || wantBusinesses) {
        out.rows.addAll(accountRows(ownerId, wantPeople, wantBusinesses, term));
      }

      if (wantProspects) {
        for (
          Lead l : term == null
            ? [
                SELECT Id, Name, Company, Status, CreatedDate, LastActivityDate
                FROM Lead
                WHERE IsConverted = FALSE AND OwnerId = :ownerId
                WITH USER_MODE
                ORDER BY CreatedDate DESC
                LIMIT 500
              ]
            : [
                SELECT Id, Name, Company, Status, CreatedDate, LastActivityDate
                FROM Lead
                WHERE
                  IsConverted = FALSE
                  AND OwnerId = :ownerId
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
                  Account.Name
                FROM Opportunity
                WHERE IsClosed = FALSE AND OwnerId = :ownerId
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
                  Account.Name
                FROM Opportunity
                WHERE
                  IsClosed = FALSE
                  AND OwnerId = :ownerId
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
          r.subtitle = o.AccountId == null ? o.StageName : o.Account.Name;
          r.badge = o.StageName;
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
      for (
        String c : new List<String>{
          COHORT_NEVER,
          COHORT_OVER_2Y,
          COHORT_1_2Y,
          COHORT_6_12M,
          COHORT_RECENT
        }
      ) {
        CohortCount cc = new CohortCount();
        cc.key = c;
        cc.count = tally.containsKey(c) ? tally.get(c) : 0;
        out.cohorts.add(cc);
      }
      if (String.isNotBlank(cohortFilter)) {
        List<UnifiedRow> kept = new List<UnifiedRow>();
        for (UnifiedRow r : out.rows) {
          if (cohortFilter.equalsIgnoreCase(r.cohort)) {
            kept.add(r);
          }
        }
        out.rows = kept;
        out.shown = kept.size();
      }
      return out;
    } catch (Exception e) {
      throw new AuraHandledException(
        'Failed to load the list: ' + e.getMessage()
      );
    }
  }

  /**
   * People and companies the advisor owns — the records a follow-up actually lands on.
   *
   * Ranked by the household's AUM, because that is the one money figure populated in
   * this org: FinServ__AUM__c is set on 25 of Jonas Abraham's 614 person accounts, while
   * FF_AllAssetsTotalHH__c covers the households they belong to. A member of a 102M
   * household outranks a member of a 2M one, which is the judgement an advisor makes
   * anyway.
   */
  private static List<UnifiedRow> accountRows(
    Id ownerId,
    Boolean wantPeople,
    Boolean wantBusinesses,
    String term
  ) {
    List<UnifiedRow> rows = new List<UnifiedRow>();
    List<String> wanted = new List<String>();
    if (wantPeople) {
      wanted.add(TYPE_PERSON);
    }
    if (wantBusinesses) {
      wanted.add(TYPE_BUSINESS);
    }
    if (wanted.isEmpty()) {
      return rows;
    }

    List<Account> accounts = term == null
      ? [
          SELECT
            Id,
            Name,
            IsPersonAccount,
            Type,
            LastActivityDate,
            RelatedHouseholdAccount__c
          FROM Account
          WHERE
            OwnerId = :ownerId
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
            RelatedHouseholdAccount__c
          FROM Account
          WHERE
            OwnerId = :ownerId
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
      r.typeLabel = isPerson ? 'Person' : 'Business';
      r.name = a.Name;
      Account hh = households.get(toAccountId(a.RelatedHouseholdAccount__c));
      r.subtitle = hh != null ? hh.Name : a.Type;
      r.value = hh == null ? null : hh.FF_AllAssetsTotalHH__c;
      if (a.LastActivityDate != null) {
        r.attentionDays = a.LastActivityDate.daysBetween(Date.today());
        r.attentionLabel = r.attentionDays + ' d since activity';
      } else {
        r.attentionLabel = 'No activity logged';
      }
      r.attentionVariant = statusFor(r.attentionDays);
      r.cohort = cohortFor(a.LastActivityDate == null ? null : r.attentionDays);
      rows.add(r);
    }
    return rows;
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
      WorkQueue q = new WorkQueue();
      q.groups = new List<QueueGroup>();
      q.total = 0;

      // 1. Open mandates past their close date, biggest first. LastStageChangeInDays is
      //    a standard field and says how long it has sat where it is — "stuck in First
      //    Meeting for 444 days" is a sharper statement than "444 days overdue".
      QueueGroup money = newGroup(
        'Biggest money at risk',
        'Open mandates past their close date'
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
          Account.Name
        FROM Opportunity
        WHERE IsClosed = FALSE AND OwnerId = :ownerId AND CloseDate < TODAY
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
        money.items.add(i);
      }
      addGroup(q, money);

      // 2. Households with no recorded contact at all, most valuable first.
      Set<Id> hhIds = householdsInScope(scope, ownerId);
      Map<Id, LastContact> recency = lastContactByHousehold(hhIds);
      Set<Id> neverIds = new Set<Id>();
      for (Id hhId : hhIds) {
        if (!recency.containsKey(hhId)) {
          neverIds.add(hhId);
        }
      }
      QueueGroup never = newGroup(
        'Clients you have never spoken to',
        'No call, meeting or email on the household or any member'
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
          never.items.add(i);
        }
      }
      addGroup(q, never);

      // 3. Leads with nothing logged, oldest first.
      QueueGroup cold = newGroup(
        'Leads going cold',
        'Open leads with no activity recorded'
      );
      for (Lead l : [
        SELECT Id, Name, Company, Status, CreatedDate, LastActivityDate
        FROM Lead
        WHERE
          IsConverted = FALSE
          AND OwnerId = :ownerId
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
        cold.items.add(i);
      }
      addGroup(q, cold);

      // 4. Tasks the advisor already committed to and has not closed.
      QueueGroup tasks = newGroup(
        'Tasks you owe',
        'Open tasks whose due date has passed'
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
      throw new AuraHandledException(
        'Failed to load the work queue: ' + e.getMessage()
      );
    }
  }

  private static QueueGroup newGroup(String title, String subtitle) {
    QueueGroup g = new QueueGroup();
    g.title = title;
    g.subtitle = subtitle;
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
   * Log a completed touchpoint against a record.
   *
   * The only write in the cockpit, and the reason it exists: 2 Tasks were created
   * org-wide in the last seven days, so every "never contacted" and "686 days overdue"
   * this view surfaces is partly an artefact of nothing being recorded. A read-only
   * cockpit can rank that neglect forever without reducing it.
   *
   * Not cacheable, and `with sharing` plus the explicit CRUD check below means a viewer
   * can only log against a record they could already edit.
   */
  @AuraEnabled
  public static String logTouchpoint(
    String recordId,
    String subject,
    String note
  ) {
    try {
      if (String.isBlank(recordId)) {
        throw new AuraHandledException('No record to log against.');
      }
      if (!Schema.sObjectType.Task.isCreateable()) {
        throw new AuraHandledException(
          'You do not have permission to log activity.'
        );
      }
      Id rid = (Id) recordId;
      Task t = new Task();
      t.Subject = String.isBlank(subject) ? 'Logged from cockpit' : subject;
      t.Description = note;
      t.Status = 'Completed';
      t.ActivityDate = Date.today();
      linkTask(t, rid);
      Database.insert(t, AccessLevel.USER_MODE);
      return t.Id;
    } catch (DmlException e) {
      throw new AuraHandledException(
        'Could not log the touchpoint: ' + e.getDmlMessage(0)
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Could not log the touchpoint: ' + e.getMessage()
      );
    }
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
   * Create an open task from Household 360, linked to the household or one member.
   * Status and priority are left to the org's defaults rather than hard-coded, so the
   * task starts the way one created on the record page would. Owner defaults to the
   * running user when none is chosen.
   */
  @AuraEnabled
  public static String createTask(
    String linkedId,
    String subject,
    Date dueDate,
    String description,
    String ownerId
  ) {
    try {
      if (String.isBlank(linkedId)) {
        throw new AuraHandledException('Choose who the task is linked to.');
      }
      if (String.isBlank(subject)) {
        throw new AuraHandledException('A task needs a subject.');
      }
      Task t = new Task();
      t.Subject = subject.trim();
      t.ActivityDate = dueDate;
      t.Description = description;
      if (String.isNotBlank(ownerId)) {
        t.OwnerId = (Id) ownerId;
      }
      linkTask(t, (Id) linkedId);
      Database.insert(t, AccessLevel.USER_MODE);
      return t.Id;
    } catch (DmlException e) {
      throw new AuraHandledException(
        'Could not create the task: ' + e.getDmlMessage(0)
      );
    } catch (AuraHandledException e) {
      throw e;
    } catch (Exception e) {
      throw new AuraHandledException(
        'Could not create the task: ' + e.getMessage()
      );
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
        throw new AuraHandledException('Choose a new date and time.');
      }
      List<Event> found = [
        SELECT Id, StartDateTime, EndDateTime, IsAllDayEvent
        FROM Event
        WHERE Id = :eventId
        WITH USER_MODE
        LIMIT 1
      ];
      if (found.isEmpty()) {
        throw new AuraHandledException('This meeting is no longer available.');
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
      return e.Id;
    } catch (DmlException e) {
      throw new AuraHandledException(
        'Could not reschedule the meeting: ' + e.getDmlMessage(0)
      );
    } catch (AuraHandledException e) {
      throw e;
    } catch (Exception e) {
      throw new AuraHandledException(
        'Could not reschedule the meeting: ' + e.getMessage()
      );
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
      throw new AuraHandledException(
        'Failed to load the record: ' + e.getMessage()
      );
    }
  }

  private class RecordGoneException extends Exception {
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
      stat('Open mandates', 'number', roll == null ? 0 : roll.count, null)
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
      'Open mandates',
      'table',
      'No open mandates for this household'
    );
    sec.columns = new List<String>{ 'Mandate', 'Stage', 'Amount', 'Close' };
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
    if (parentIds == null || parentIds.isEmpty()) {
      return sec;
    }
    List<DetailRow> rows = new List<DetailRow>();
    // One meeting is routinely attached to several members of the same household — both
    // spouses on the same annual review — so the fan-out returns it once per parent.
    // De-duplicate by activity Id or the timeline shows the same event twice.
    Set<Id> seen = new Set<Id>();
    for (Account a : [
      SELECT
        Id,
        (
          SELECT Id, Subject, ActivityDate, ActivityType, ActivitySubtype
          FROM ActivityHistories
          WHERE ActivityDate <= TODAY
          ORDER BY ActivityDate DESC
          LIMIT 10
        )
      FROM Account
      WHERE Id IN :parentIds
      WITH USER_MODE
    ]) {
      if (a.ActivityHistories == null) {
        continue;
      }
      for (ActivityHistory h : a.ActivityHistories) {
        if (!seen.add(h.Id)) {
          continue;
        }
        rows.add(
          activityRow(
            h.Id,
            h.Subject,
            h.ActivityDate,
            h.ActivityType,
            h.ActivitySubtype
          )
        );
      }
    }
    sortActivity(rows);
    sec.rows = rows.size() > ACTIVITY_LIMIT
      ? firstRows(rows, ACTIVITY_LIMIT)
      : rows;
    sec.total = sec.rows.size();
    return sec;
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
    Integer accountCount = 0;
    for (AggregateResult ar : [
      SELECT COUNT(Id) n
      FROM FinServ__FinancialAccount__c
      WHERE FinServ__PrimaryOwner__c = :accId AND FinServ__Status__c != 'Closed'
      WITH USER_MODE
    ]) {
      accountCount = (Integer) ar.get('n');
    }
    d.stats.add(stat('Open accounts', 'number', accountCount, null));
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
      'Open mandates',
      'table',
      'No open mandates'
    );
    sec.columns = new List<String>{ 'Mandate', 'Stage', 'Amount' };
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

  // ── Task quick update ─────────────────────────────────────────────────────

  /**
   * Update a task in place, so an overdue item can be dealt with without leaving the
   * queue. Blank arguments are left alone, so the caller sends only what changed.
   */
  @AuraEnabled
  public static String updateTask(
    String taskId,
    String subject,
    String status,
    Date dueDate,
    String description,
    String ownerId
  ) {
    try {
      if (String.isBlank(taskId)) {
        throw new AuraHandledException('No task to update.');
      }
      Task t = new Task(Id = (Id) taskId);
      if (String.isNotBlank(subject)) {
        t.Subject = subject;
      }
      if (String.isNotBlank(status)) {
        t.Status = status;
      }
      if (dueDate != null) {
        t.ActivityDate = dueDate;
      }
      if (description != null) {
        t.Description = description;
      }
      if (String.isNotBlank(ownerId)) {
        t.OwnerId = (Id) ownerId;
      }
      Database.update(t, AccessLevel.USER_MODE);
      return t.Id;
    } catch (DmlException e) {
      throw new AuraHandledException(
        'Could not update the task: ' + e.getDmlMessage(0)
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Could not update the task: ' + e.getMessage()
      );
    }
  }

  /** The Status values this org actually uses, for the quick-update picklist. */
  @AuraEnabled(cacheable=true)
  public static List<Option> getTaskStatuses() {
    List<Option> out = new List<Option>();
    for (
      Schema.PicklistEntry e : Task.Status.getDescribe().getPicklistValues()
    ) {
      if (e.isActive()) {
        out.add(new Option(e.getLabel(), e.getValue()));
      }
    }
    return out;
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
    for (Lead l : [
      SELECT
        Id,
        (
          SELECT Id, Subject, ActivityDate, ActivityType, ActivitySubtype
          FROM ActivityHistories
          WHERE ActivityDate <= TODAY
          ORDER BY ActivityDate DESC
          LIMIT 10
        )
      FROM Lead
      WHERE Id = :leadId
      WITH USER_MODE
    ]) {
      if (l.ActivityHistories == null) {
        continue;
      }
      for (ActivityHistory h : l.ActivityHistories) {
        sec.rows.add(
          activityRow(
            h.Id,
            h.Subject,
            h.ActivityDate,
            h.ActivityType,
            h.ActivitySubtype
          )
        );
      }
    }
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
      'No contacts on this mandate'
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
    for (Opportunity o : [
      SELECT
        Id,
        (
          SELECT Id, Subject, ActivityDate, ActivityType, ActivitySubtype
          FROM ActivityHistories
          WHERE ActivityDate <= TODAY
          ORDER BY ActivityDate DESC
          LIMIT 10
        )
      FROM Opportunity
      WHERE Id = :oppId
      WITH USER_MODE
    ]) {
      if (o.ActivityHistories == null) {
        continue;
      }
      for (ActivityHistory h : o.ActivityHistories) {
        sec.rows.add(
          activityRow(
            h.Id,
            h.Subject,
            h.ActivityDate,
            h.ActivityType,
            h.ActivitySubtype
          )
        );
      }
    }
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
      throw new AuraHandledException(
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
        SELECT Id, Name, Location__c, Owner.Name, FF_AllAssetsTotalHH__c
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
      throw new AuraHandledException(
        'Failed to load the household: ' + e.getMessage()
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
    for (Account parent : [
      SELECT
        Id,
        Name,
        (
          SELECT
            Id,
            Subject,
            ActivityDate,
            ActivitySubtype,
            DurationInMinutes,
            IsTask,
            Owner.Name
          FROM ActivityHistories
          WHERE ActivityDate <= TODAY
          ORDER BY ActivityDate DESC
          LIMIT 10
        )
      FROM Account
      WHERE Id IN :parents
      WITH USER_MODE
    ]) {
      if (parent.ActivityHistories == null) {
        continue;
      }
      for (ActivityHistory h : parent.ActivityHistories) {
        if (!seen.add(h.Id)) {
          continue;
        }
        TimelineItem t = new TimelineItem();
        t.id = h.Id;
        t.kind = activityKind(h.IsTask, h.ActivitySubtype);
        t.title = String.isBlank(h.Subject) ? '(No subject)' : h.Subject;
        t.activityDate = h.ActivityDate;
        t.durationMinutes = h.DurationInMinutes;
        t.ownerName = h.Owner.Name;
        t.onName = parent.Name;
        items.add(t);
        if (
          h.ActivityDate != null &&
          (o.lastContactDate == null ||
          h.ActivityDate > o.lastContactDate)
        ) {
          o.lastContactDate = h.ActivityDate;
          o.lastContactSubject = t.title;
        }
      }
    }
    o.daysSinceContact = o.lastContactDate == null
      ? null
      : o.lastContactDate.daysBetween(Date.today());
    o.contactStatus = statusFor(o.daysSinceContact);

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

  @TestVisible
  private static Set<Id> householdsInScope(String scope, Id ownerId) {
    Map<Id, Account> owned = new Map<Id, Account>(
      [
        SELECT Id
        FROM Account
        WHERE RecordType.DeveloperName = :HOUSEHOLD_RT AND OwnerId = :ownerId
        WITH USER_MODE
      ]
    );
    Set<Id> result = new Set<Id>(owned.keySet());
    if (!SCOPE_TEAM.equalsIgnoreCase(scope)) {
      return result;
    }

    Set<Id> teamAccountIds = new Set<Id>();
    for (AccountTeamMember atm : [
      SELECT AccountId
      FROM AccountTeamMember
      WHERE UserId = :ownerId
      WITH USER_MODE
    ]) {
      teamAccountIds.add(atm.AccountId);
    }
    if (teamAccountIds.isEmpty()) {
      return result;
    }

    for (Account a : [
      SELECT Id
      FROM Account
      WHERE Id IN :teamAccountIds AND RecordType.DeveloperName = :HOUSEHOLD_RT
      WITH USER_MODE
    ]) {
      result.add(a.Id);
    }

    Set<Id> linked = new Set<Id>();
    for (Account a : [
      SELECT RelatedHouseholdAccount__c
      FROM Account
      WHERE Id IN :teamAccountIds AND RelatedHouseholdAccount__c != NULL
      WITH USER_MODE
    ]) {
      Id hhId = toAccountId(a.RelatedHouseholdAccount__c);
      if (hhId != null) {
        linked.add(hhId);
      }
    }
    if (!linked.isEmpty()) {
      for (Account a : [
        SELECT Id
        FROM Account
        WHERE Id IN :linked AND RecordType.DeveloperName = :HOUSEHOLD_RT
        WITH USER_MODE
      ]) {
        result.add(a.Id);
      }
    }
    for (AccountContactRelation acr : [
      SELECT AccountId
      FROM AccountContactRelation
      WHERE
        FinServ__PrimaryGroup__c = TRUE
        AND Contact.AccountId IN :teamAccountIds
        AND Account.RecordType.DeveloperName = :HOUSEHOLD_RT
      WITH USER_MODE
    ]) {
      result.add(acr.AccountId);
    }
    return result;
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
    Set<Id> householdIds
  ) {
    Map<Id, LastContact> latest = new Map<Id, LastContact>();
    if (householdIds == null || householdIds.isEmpty()) {
      return latest;
    }
    Map<Id, Set<Id>> memberToHouseholds = memberMap(householdIds);

    Set<Id> parents = new Set<Id>(householdIds);
    parents.addAll(memberToHouseholds.keySet());

    // ActivityHistories merges Task and Event and reaches archived rows. The
    // ActivityDate <= TODAY filter is load-bearing: the org holds 319 closed Tasks dated
    // in the future, and without it a booked meeting makes a neglected household look
    // freshly contacted.
    for (List<Id> chunk : chunked(parents, PARENT_CHUNK)) {
      for (Account a : [
        SELECT
          Id,
          (
            SELECT ActivityDate, Subject
            FROM ActivityHistories
            WHERE ActivityDate <= TODAY
            ORDER BY ActivityDate DESC
            LIMIT 1
          )
        FROM Account
        WHERE Id IN :chunk
        WITH USER_MODE
      ]) {
        if (a.ActivityHistories == null || a.ActivityHistories.isEmpty()) {
          continue;
        }
        Date d = a.ActivityHistories[0].ActivityDate;
        if (d == null) {
          continue;
        }
        String subject = a.ActivityHistories[0].Subject;
        // Self-attribution always counts and is additive: a household that also appears
        // as a member of another must never lose its own activity.
        Set<Id> targets = new Set<Id>();
        if (householdIds.contains(a.Id)) {
          targets.add(a.Id);
        }
        if (memberToHouseholds.containsKey(a.Id)) {
          targets.addAll(memberToHouseholds.get(a.Id));
        }
        for (Id hhId : targets) {
          if (!householdIds.contains(hhId)) {
            continue;
          }
          LastContact current = latest.get(hhId);
          if (current == null || d > current.activityDate) {
            latest.put(hhId, new LastContact(d, subject));
          }
        }
      }
    }
    return latest;
  }

  private static List<WatchRow> householdRows(
    Set<Id> hhIds,
    Map<Id, LastContact> recency,
    Map<Id, MandateRollup> mandates
  ) {
    List<WatchRow> rows = new List<WatchRow>();
    for (Account a : [
      SELECT Id, Name, Type, Next_Portfolio_Review_Date__c
      FROM Account
      WHERE Id IN :hhIds
      WITH USER_MODE
    ]) {
      rows.add(new WatchRow(a, recency.get(a.Id), mandates.get(a.Id)));
    }
    return rows;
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

  private static List<WatchRow> firstN(List<WatchRow> rows, Integer size) {
    List<WatchRow> out = new List<WatchRow>();
    for (Integer i = 0; i < size && i < rows.size(); i++) {
      out.add(rows[i]);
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
  private static String cohortFor(Integer days) {
    if (days == null) {
      return COHORT_NEVER;
    }
    if (days > 730) {
      return COHORT_OVER_2Y;
    }
    if (days > 365) {
      return COHORT_1_2Y;
    }
    return days > 180 ? COHORT_6_12M : COHORT_RECENT;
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

  /** Latest past activity on a household, with the subject so the UI can name it. */
  private class LastContact {
    public Date activityDate;
    public String subject;

    public LastContact(Date activityDate, String subject) {
      this.activityDate = activityDate;
      this.subject = subject;
    }
  }

  public class MandateRollup {
    @AuraEnabled
    public Integer count = 0;
    @AuraEnabled
    public Decimal value = 0;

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
  }

  public class CohortCount {
    @AuraEnabled
    public String key;
    @AuraEnabled
    public Integer count;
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
    /** The name of the last logged activity, for the ranked table's column. */
    @AuraEnabled
    public String lastActivity;
    @AuraEnabled
    public String attentionVariant;
    @AuraEnabled
    public Decimal amount;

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

  public class BoardData {
    @AuraEnabled
    public List<ProspectRow> prospects;
    @AuraEnabled
    public List<WatchRow> households;
    @AuraEnabled
    public List<MandateRow> mandates;
    @AuraEnabled
    public Integer prospectTotal;
    @AuraEnabled
    public Integer householdTotal;
    @AuraEnabled
    public Integer mandateTotal;
    @AuraEnabled
    public Integer columnLimit;
  }

  public class ProspectRow {
    @AuraEnabled
    public String id;
    @AuraEnabled
    public String url;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String company;
    @AuraEnabled
    public String status;
    @AuraEnabled
    public String rating;
    @AuraEnabled
    public Integer daysOld;
    @AuraEnabled
    public Date lastActivity;
    @AuraEnabled
    public Integer daysSinceContact;
    @AuraEnabled
    public String contactStatus;

    public ProspectRow(Lead l) {
      this.id = l.Id;
      this.url = '/' + l.Id;
      this.name = l.Name;
      this.company = l.Company;
      this.status = l.Status;
      this.rating = l.Rating;
      this.daysOld = l.CreatedDate == null
        ? null
        : l.CreatedDate.date().daysBetween(Date.today());
      this.lastActivity = l.LastActivityDate;
      this.daysSinceContact = l.LastActivityDate == null
        ? null
        : l.LastActivityDate.daysBetween(Date.today());
      this.contactStatus = statusFor(this.daysSinceContact);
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

    public MandateRow(Opportunity o) {
      this.id = o.Id;
      this.url = '/' + o.Id;
      this.name = o.Name;
      this.accountName = o.AccountId == null ? null : o.Account.Name;
      this.accountUrl = o.AccountId == null ? null : '/' + o.AccountId;
      this.stage = o.StageName;
      this.amount = o.Amount;
      this.closeDate = o.CloseDate;
      this.daysToClose = o.CloseDate == null
        ? null
        : Date.today().daysBetween(o.CloseDate);
    }
  }

  /** Sorts worst-first: never contacted, then longest since contact. */
  public class WatchRow implements Comparable {
    @AuraEnabled
    public String householdId;
    @AuraEnabled
    public String householdUrl;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public Date lastContact;
    @AuraEnabled
    public String lastContactSubject;
    @AuraEnabled
    public String clientType;
    @AuraEnabled
    public Integer daysSinceContact;
    @AuraEnabled
    public Date nextPortfolioReview;
    @AuraEnabled
    public String status;
    @AuraEnabled
    public Integer mandateCount;
    @AuraEnabled
    public Decimal mandateValue;

    public WatchRow(Account a, LastContact lc, MandateRollup mandates) {
      Date lastContact = lc == null ? null : lc.activityDate;
      this.householdId = a.Id;
      this.householdUrl = '/' + a.Id;
      this.name = a.Name;
      this.lastContact = lastContact;
      this.lastContactSubject = lc == null ? null : lc.subject;
      // Type is the one household field with real variance (Prospect / Customer /
      // Terminated). Segment__c is 93% a single value and clientContractStatus__c is
      // effectively constant, so neither works as a tier badge.
      this.clientType = a.Type;
      this.nextPortfolioReview = a.Next_Portfolio_Review_Date__c;
      this.daysSinceContact = lastContact == null
        ? null
        : lastContact.daysBetween(Date.today());
      this.status = statusFor(this.daysSinceContact);
      this.mandateCount = mandates == null ? 0 : mandates.count;
      this.mandateValue = mandates == null ? 0 : mandates.value;
    }

    public Integer compareTo(Object other) {
      WatchRow o = (WatchRow) other;
      if (this.lastContact == null && o.lastContact == null) {
        return compareNames(this.name, o.name);
      }
      if (this.lastContact == null) {
        return -1;
      }
      if (o.lastContact == null) {
        return 1;
      }
      if (this.lastContact == o.lastContact) {
        return compareNames(this.name, o.name);
      }
      return this.lastContact < o.lastContact ? -1 : 1;
    }
  }
}
