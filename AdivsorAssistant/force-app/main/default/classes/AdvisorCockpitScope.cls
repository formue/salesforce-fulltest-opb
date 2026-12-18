/**
 * Whose book the Advisor 360 Cockpit shows, and why each record is in it.
 *
 * Three scopes, all for one advisor (the viewer, or the advisor viewed as):
 *   mine      — records the advisor owns.
 *   team      — owned records plus records the advisor is on the team of.
 *   teamonly  — team records the advisor does NOT own (the "On a team" filter).
 *
 * "On the team" means an AccountTeamMember row for accounts and an OpportunityTeamMember
 * row for opportunities. A household is also on the team when the advisor sits on the
 * team of one of its members, because in this org 17,471 team rows sit on person
 * accounts against 2,665 on households: without that hop, team scope barely widens the
 * household list at all. Leads have no team, so they are only ever owned.
 *
 * Every record carries a relation — owner, or team with the team role — in every scope,
 * so the UI can always show which records the advisor owns and which they help with. A
 * household reached through a member's team row names that member ("Team via Kari
 * Dale · Advisor"). Owning wins when an advisor is both owner and team member.
 *
 * Queries bind `ownedId` and `excludedOwnerId` rather than branching per scope:
 *   WHERE (OwnerId = :ownedId OR Id IN :teamIds) AND OwnerId != :excludedOwnerId
 * `ownedId` is null in team-only, so it matches nothing; `excludedOwnerId` is null
 * outside team-only, so it excludes nothing. One query shape serves all three scopes.
 *
 * A team scope can carry a team role after a pipe — `team|Lawyer`, `teamonly|Advisor` —
 * which narrows the team rows to that role. Owned records are unaffected (they have no
 * role). Riding on the scope string keeps every read method's signature, and so every
 * cacheable wire key, as it was; a scope without a pipe behaves exactly as before.
 *
 * Runs `with sharing` and in USER_MODE like the service that calls it: a team row never
 * reveals a record the viewer could not already open.
 */
public with sharing class AdvisorCockpitScope {
  public static final String SCOPE_MINE = 'mine';
  public static final String SCOPE_TEAM = 'team';
  public static final String SCOPE_TEAM_ONLY = 'teamonly';

  public static final String REL_OWNER = 'owner';
  public static final String REL_TEAM = 'team';

  private static final String HOUSEHOLD_RT = 'IndustriesHousehold';
  private static final String OWNER_LABEL = 'Owner';
  private static final String TEAM_LABEL = 'Team';

  /** The advisor whose book this is. */
  public final Id ownerId;
  /** Whether owned records are in scope (false only in team-only). */
  public final Boolean includeOwned;
  /** Whether team records are in scope, and so whether relations are shown. */
  public final Boolean includeTeam;
  /** Bind for `OwnerId = :ownedId`: the advisor, or null so nothing matches. */
  public final Id ownedId;
  /** Bind for `OwnerId != :excludedOwnerId`: the advisor in team-only, else null. */
  public final Id excludedOwnerId;
  /** Team role the team rows are narrowed to; blank for every role. */
  public final String teamRole;

  private Set<Id> teamAccounts;
  private Map<Id, String> accountRoles;
  private Set<Id> teamOpportunities;
  private Map<Id, String> opportunityRoles;
  private Map<Id, Relation> householdRelations;

  private AdvisorCockpitScope(String scope, Id ownerId) {
    String raw = String.isBlank(scope) ? SCOPE_MINE : scope.trim();
    String role = raw.contains('|') ? raw.substringAfter('|').trim() : null;
    String key = raw.contains('|')
      ? raw.substringBefore('|').trim().toLowerCase()
      : raw.toLowerCase();
    this.ownerId = ownerId;
    this.includeTeam = key == SCOPE_TEAM || key == SCOPE_TEAM_ONLY;
    this.includeOwned = key != SCOPE_TEAM_ONLY;
    this.ownedId = this.includeOwned ? ownerId : null;
    this.excludedOwnerId = this.includeOwned ? null : ownerId;
    this.teamRole = this.includeTeam && String.isNotBlank(role) ? role : null;
  }

  /**
   * @param scope `mine`, `team` or `teamonly`; anything else is treated as `mine`.
   * @param ownerId the advisor whose book to resolve
   * @return the resolved scope
   * @example
   * AdvisorCockpitScope s = AdvisorCockpitScope.of('team', UserInfo.getUserId());
   */
  public static AdvisorCockpitScope of(String scope, Id ownerId) {
    return new AdvisorCockpitScope(scope, ownerId);
  }

  // ── Accounts and opportunities ───────────────────────────────────────────

  /** Accounts the advisor is on the team of; empty outside the team scopes. */
  public Set<Id> teamAccountIds() {
    if (this.teamAccounts != null) {
      return this.teamAccounts;
    }
    this.teamAccounts = new Set<Id>();
    this.accountRoles = new Map<Id, String>();
    if (!this.includeTeam) {
      return this.teamAccounts;
    }
    List<AccountTeamMember> rows = String.isBlank(this.teamRole)
      ? [
          SELECT AccountId, TeamMemberRole
          FROM AccountTeamMember
          WHERE UserId = :this.ownerId
          WITH USER_MODE
        ]
      : [
          SELECT AccountId, TeamMemberRole
          FROM AccountTeamMember
          WHERE UserId = :this.ownerId AND TeamMemberRole = :this.teamRole
          WITH USER_MODE
        ];
    for (AccountTeamMember atm : rows) {
      this.teamAccounts.add(atm.AccountId);
      putFirst(this.accountRoles, atm.AccountId, atm.TeamMemberRole);
    }
    return this.teamAccounts;
  }

  /** Open opportunities the advisor is on the team of; empty outside the team scopes. */
  public Set<Id> teamOpportunityIds() {
    if (this.teamOpportunities != null) {
      return this.teamOpportunities;
    }
    this.teamOpportunities = new Set<Id>();
    this.opportunityRoles = new Map<Id, String>();
    if (!this.includeTeam) {
      return this.teamOpportunities;
    }
    List<OpportunityTeamMember> rows = String.isBlank(this.teamRole)
      ? [
          SELECT OpportunityId, TeamMemberRole
          FROM OpportunityTeamMember
          WHERE UserId = :this.ownerId AND Opportunity.IsClosed = FALSE
          WITH USER_MODE
        ]
      : [
          SELECT OpportunityId, TeamMemberRole
          FROM OpportunityTeamMember
          WHERE
            UserId = :this.ownerId
            AND Opportunity.IsClosed = FALSE
            AND TeamMemberRole = :this.teamRole
          WITH USER_MODE
        ];
    for (OpportunityTeamMember otm : rows) {
      this.teamOpportunities.add(otm.OpportunityId);
      putFirst(this.opportunityRoles, otm.OpportunityId, otm.TeamMemberRole);
    }
    return this.teamOpportunities;
  }

  /** Keep the first value seen for a key, so a record keeps one stable role. */
  private static void putFirst(Map<Id, String> target, Id key, String value) {
    if (!target.containsKey(key)) {
      target.put(key, value);
    }
  }

  /**
   * Why an account is in the book: owned, or on its team with the role. Given in every
   * scope, so every row can say how the advisor relates to it — in Mine that is always
   * Owner.
   */
  public Relation accountRelation(Id accountId, Id recordOwnerId) {
    teamAccountIds();
    return relationFor(recordOwnerId, this.accountRoles.get(accountId));
  }

  /** Why an opportunity is in the book. */
  public Relation opportunityRelation(Id opportunityId, Id recordOwnerId) {
    teamOpportunityIds();
    return relationFor(recordOwnerId, this.opportunityRoles.get(opportunityId));
  }

  /** Leads have no team, so they are always owned. */
  public Relation leadRelation() {
    return owner();
  }

  // ── Households ───────────────────────────────────────────────────────────

  /** Every household in scope. */
  public Set<Id> householdIds() {
    return householdRelations().keySet();
  }

  /** Why a household is in the book; null only for a household not in it. */
  public Relation householdRelation(Id householdId) {
    return householdRelations().get(householdId);
  }

  private Map<Id, Relation> householdRelations() {
    if (this.householdRelations != null) {
      return this.householdRelations;
    }
    // The household set costs up to six queries (owned, team, two member hops, names)
    // and every cockpit read needs it, so it is kept in the session cache for 15
    // minutes. Any cockpit write or Refresh retires it with the rest of the cache.
    String cacheName = householdCacheName();
    Map<Id, Relation> cached = cacheHouseholds
      ? decodeHouseholds(AdvisorCockpitCache.text(cacheName))
      : null;
    if (cached != null) {
      this.householdRelations = cached;
      return cached;
    }
    Map<Id, Relation> out = computeHouseholdRelations();
    if (cacheHouseholds) {
      AdvisorCockpitCache.putText(cacheName, encodeHouseholds(out));
    }
    this.householdRelations = out;
    return out;
  }

  /** The cache key for this scope's household set: scope, advisor and team role. */
  @TestVisible
  private String householdCacheName() {
    String scopeKey = !this.includeTeam ? 'm' : (this.includeOwned ? 't' : 'o');
    String roleKey = String.isBlank(this.teamRole)
      ? '0'
      : String.valueOf(Math.abs(this.teamRole.hashCode()));
    return 'hh' + scopeKey + this.ownerId + roleKey;
  }

  /**
   * Off in Apex tests by default: tests insert data between reads in one transaction
   * and would otherwise be served a set computed before the insert.
   */
  @TestVisible
  private static Boolean cacheHouseholds = !Test.isRunningTest();

  private static final String FIELD_SEP = '~';
  private static final String ROW_SEP = '\n';
  private static final String EMPTY_SET = '-';

  /** One line per household: id~kind~role~via. */
  @TestVisible
  private static String encodeHouseholds(Map<Id, Relation> relations) {
    if (relations.isEmpty()) {
      return EMPTY_SET;
    }
    List<String> rows = new List<String>();
    for (Id hhId : relations.keySet()) {
      Relation r = relations.get(hhId);
      rows.add(
        String.join(
          new List<String>{
            String.valueOf(hhId),
            r.kind,
            r.role == null ? '' : r.role,
            r.via == null ? '' : r.via
          },
          FIELD_SEP
        )
      );
    }
    return String.join(rows, ROW_SEP);
  }

  /** The reverse of encodeHouseholds; null when nothing usable is cached. */
  @TestVisible
  private static Map<Id, Relation> decodeHouseholds(String raw) {
    if (raw == null) {
      return null;
    }
    Map<Id, Relation> out = new Map<Id, Relation>();
    if (raw == EMPTY_SET) {
      return out;
    }
    try {
      for (String row : raw.split(ROW_SEP)) {
        List<String> f = row.split(FIELD_SEP, 4);
        String role = f.size() > 2 && String.isNotBlank(f[2]) ? f[2] : null;
        String via = f.size() > 3 && String.isNotBlank(f[3]) ? f[3] : null;
        Relation r = f[1] == REL_OWNER
          ? owner()
          : (via == null ? team(role) : teamVia(role, via));
        out.put(Id.valueOf(f[0]), r);
      }
    } catch (Exception e) {
      // An entry in an unexpected shape is ignored and the set is read again.
      return null;
    }
    return out;
  }

  private Map<Id, Relation> computeHouseholdRelations() {
    Map<Id, Relation> out = new Map<Id, Relation>();
    Set<Id> owned = new Set<Id>();
    for (Account a : [
      SELECT Id
      FROM Account
      WHERE RecordType.DeveloperName = :HOUSEHOLD_RT AND OwnerId = :this.ownerId
      WITH USER_MODE
    ]) {
      owned.add(a.Id);
    }

    if (this.includeTeam) {
      addTeamHouseholds(out, owned);
    }
    if (this.includeOwned) {
      // Owning wins over a team row on the same household.
      for (Id hhId : owned) {
        out.put(hhId, owner());
      }
    }
    return out;
  }

  /**
   * Households reached through a team row on the household itself or on one of its
   * members, each carrying the role of the row that brought it in. Owned households are
   * skipped: they are either added as owned or, in team-only, left out on purpose.
   */
  private void addTeamHouseholds(Map<Id, Relation> out, Set<Id> owned) {
    Set<Id> teamIds = teamAccountIds();
    if (teamIds.isEmpty()) {
      return;
    }

    // Which team row brought each household in: the household's own row wins, then a
    // member's. A member's row is remembered by member, so the badge can say whose.
    Map<Id, Id> viaByHousehold = new Map<Id, Id>();
    // 1. Team rows on the household itself.
    for (Account a : [
      SELECT Id
      FROM Account
      WHERE Id IN :teamIds AND RecordType.DeveloperName = :HOUSEHOLD_RT
      WITH USER_MODE
    ]) {
      viaByHousehold.put(a.Id, a.Id);
    }

    // 2. Members linked by RelatedHouseholdAccount__c, a TEXT field holding an Id.
    Map<Id, Id> linkedMember = householdsLinkedByField(teamIds);
    for (Id hhId : linkedMember.keySet()) {
      putFirstId(viaByHousehold, hhId, linkedMember.get(hhId));
    }

    // 3. Members linked through the FSC primary group.
    for (AccountContactRelation acr : [
      SELECT AccountId, Contact.AccountId
      FROM AccountContactRelation
      WHERE
        FinServ__PrimaryGroup__c = TRUE
        AND Contact.AccountId IN :teamIds
        AND Account.RecordType.DeveloperName = :HOUSEHOLD_RT
      WITH USER_MODE
    ]) {
      putFirstId(viaByHousehold, acr.AccountId, acr.Contact.AccountId);
    }

    // Names of the members whose team row brought a household in.
    Set<Id> memberIds = new Set<Id>();
    for (Id hhId : viaByHousehold.keySet()) {
      Id via = viaByHousehold.get(hhId);
      if (via != hhId && !owned.contains(hhId)) {
        memberIds.add(via);
      }
    }
    Map<Id, String> memberNames = new Map<Id, String>();
    if (!memberIds.isEmpty()) {
      for (Account m : [
        SELECT Id, Name
        FROM Account
        WHERE Id IN :memberIds
        WITH USER_MODE
      ]) {
        memberNames.put(m.Id, m.Name);
      }
    }

    for (Id hhId : viaByHousehold.keySet()) {
      if (owned.contains(hhId)) {
        continue;
      }
      Id via = viaByHousehold.get(hhId);
      String role = this.accountRoles.get(via);
      out.put(
        hhId,
        via == hhId ? team(role) : teamVia(role, memberNames.get(via))
      );
    }
  }

  private static void putFirstId(Map<Id, Id> target, Id key, Id value) {
    if (!target.containsKey(key)) {
      target.put(key, value);
    }
  }

  /**
   * Households whose members carry a team row, linked by RelatedHouseholdAccount__c,
   * each with the member that links it. The field is free text, so values are validated
   * and then confirmed as households.
   */
  private Map<Id, Id> householdsLinkedByField(Set<Id> teamIds) {
    Map<Id, Id> candidates = new Map<Id, Id>();
    for (Account a : [
      SELECT Id, RelatedHouseholdAccount__c
      FROM Account
      WHERE Id IN :teamIds AND RelatedHouseholdAccount__c != NULL
      WITH USER_MODE
    ]) {
      Id hhId = toAccountId(a.RelatedHouseholdAccount__c);
      if (hhId != null) {
        putFirstId(candidates, hhId, a.Id);
      }
    }
    Map<Id, Id> out = new Map<Id, Id>();
    if (candidates.isEmpty()) {
      return out;
    }
    Set<Id> candidateIds = candidates.keySet();
    for (Account a : [
      SELECT Id
      FROM Account
      WHERE Id IN :candidateIds AND RecordType.DeveloperName = :HOUSEHOLD_RT
      WITH USER_MODE
    ]) {
      out.put(a.Id, candidates.get(a.Id));
    }
    return out;
  }

  // ── Team roles ───────────────────────────────────────────────────────────

  /**
   * The team roles an advisor actually holds, with how many account and open-opportunity
   * team rows carry each, most used first. Feeds the Role filter, so it only ever offers
   * roles that narrow to something.
   */
  public static List<RoleCount> rolesFor(Id advisorId) {
    Map<String, Integer> counts = new Map<String, Integer>();
    for (AggregateResult ar : [
      SELECT TeamMemberRole role, COUNT(Id) n
      FROM AccountTeamMember
      WHERE UserId = :advisorId AND TeamMemberRole != NULL
      WITH USER_MODE
      GROUP BY TeamMemberRole
      LIMIT 200
    ]) {
      addCount(counts, (String) ar.get('role'), (Integer) ar.get('n'));
    }
    for (AggregateResult ar : [
      SELECT TeamMemberRole role, COUNT(Id) n
      FROM OpportunityTeamMember
      WHERE
        UserId = :advisorId
        AND Opportunity.IsClosed = FALSE
        AND TeamMemberRole != NULL
      WITH USER_MODE
      GROUP BY TeamMemberRole
      LIMIT 200
    ]) {
      addCount(counts, (String) ar.get('role'), (Integer) ar.get('n'));
    }
    List<RoleCount> out = new List<RoleCount>();
    for (String role : counts.keySet()) {
      out.add(new RoleCount(role, counts.get(role)));
    }
    out.sort();
    return out;
  }

  private static void addCount(
    Map<String, Integer> counts,
    String key,
    Integer n
  ) {
    if (String.isBlank(key)) {
      return;
    }
    counts.put(key, (counts.containsKey(key) ? counts.get(key) : 0) + n);
  }

  /** One team role and how many team rows carry it. */
  public class RoleCount implements Comparable {
    @AuraEnabled
    public String value;
    @AuraEnabled
    public Integer count;

    public RoleCount(String value, Integer count) {
      this.value = value;
      this.count = count;
    }

    /** Most-held role first. */
    public Integer compareTo(Object other) {
      RoleCount o = (RoleCount) other;
      if (this.count != o.count) {
        return this.count > o.count ? -1 : 1;
      }
      return this.value.compareTo(o.value);
    }
  }

  // ── Relations ────────────────────────────────────────────────────────────

  private Relation relationFor(Id recordOwnerId, String role) {
    return recordOwnerId == this.ownerId ? owner() : team(role);
  }

  private static Relation owner() {
    return new Relation(REL_OWNER, null, OWNER_LABEL);
  }

  private static Relation team(String role) {
    return new Relation(
      REL_TEAM,
      role,
      String.isBlank(role) ? TEAM_LABEL : TEAM_LABEL + ' · ' + role
    );
  }

  /** "Team via Kari Dale · Advisor": in the book through a member's team row. */
  private static Relation teamVia(String role, String memberName) {
    if (String.isBlank(memberName)) {
      return team(role);
    }
    String label = TEAM_LABEL + ' via ' + memberName;
    Relation r = new Relation(
      REL_TEAM,
      role,
      String.isBlank(role) ? label : label + ' · ' + role
    );
    r.via = memberName;
    return r;
  }

  /** RelatedHouseholdAccount__c is free text; only accept real Account Ids. */
  @TestVisible
  private static Id toAccountId(String raw) {
    if (String.isBlank(raw)) {
      return null;
    }
    try {
      Id candidate = (Id) raw.trim();
      return candidate.getSobjectType() == Account.SObjectType
        ? candidate
        : null;
    } catch (StringException e) {
      return null;
    }
  }

  /** Why a record is in the advisor's book: owned, or on its team with a role. */
  public class Relation {
    /** `owner` or `team`. */
    public final String kind;
    /** The team role, when the relation is a team row. */
    public final String role;
    /** What the badge says: "Owner", "Team · Advisor" or "Team via Kari Dale · Advisor". */
    public final String label;
    /** For a household reached through a member's team row, that member's name. */
    public String via;

    public Relation(String kind, String role, String label) {
      this.kind = kind;
      this.role = role;
      this.label = label;
    }
  }
}
