/**
 * Tests for AdvisorCockpitScope: which records are in an advisor's book in each scope,
 * and how each one is tagged (owner, or team with its role).
 *
 * Data is created as the test-running user and read inside System.runAs for advisor A,
 * so sharing and USER_MODE are exercised. Advisor B owns the "teammate" records; A only
 * sees them through the read access the team rows grant.
 */
@IsTest
private class AdvisorCockpitScopeTest {
  private static final String ALIAS_A = 'cpsA';
  private static final String ALIAS_B = 'cpsB';
  private static final String ROLE = AdvisorCockpitTestFactory.TEAM_ROLE;
  // 150, not 251: the scope reads have no 200-row boundary to cross, and the org's
  // JBSystem_Account_RecordFlow runs out of CPU partway through a 251-row insert.
  private static final Integer BULK_SIZE = 150;

  @TestSetup
  static void makeAdvisors() {
    AdvisorCockpitTestFactory.insertAdvisors(
      new List<String>{ ALIAS_A, ALIAS_B }
    );
    AdvisorCockpitTestFactory.bypassTriggersForRunningUser();
  }

  private static User advisorA() {
    return AdvisorCockpitTestFactory.advisorByAlias(ALIAS_A);
  }

  private static User advisorB() {
    return AdvisorCockpitTestFactory.advisorByAlias(ALIAS_B);
  }

  /** One household owned by A, one owned by B with A on its team. */
  private static Map<String, Id> ownedAndTeamHouseholds() {
    Account mine = AdvisorCockpitTestFactory.household('Mine', advisorA().Id);
    Account theirs = AdvisorCockpitTestFactory.household(
      'Theirs',
      advisorB().Id
    );
    insert new List<Account>{ mine, theirs };
    insert AdvisorCockpitTestFactory.accountTeamRow(
      theirs.Id,
      advisorA().Id,
      ROLE
    );
    return new Map<String, Id>{ 'mine' => mine.Id, 'theirs' => theirs.Id };
  }

  // ── Households ───────────────────────────────────────────────────────────

  @IsTest
  static void shouldReturnOnlyOwnedHouseholds_WhenScopeIsMine() {
    Map<String, Id> ids = ownedAndTeamHouseholds();
    Set<Id> result;
    System.runAs(advisorA()) {
      Test.startTest();
      result = AdvisorCockpitScope.of('mine', advisorA().Id).householdIds();
      Test.stopTest();
    }
    Assert.areEqual(1, result.size(), 'Mine holds the owned household only');
    Assert.isTrue(result.contains(ids.get('mine')), 'Owned household present');
  }

  @IsTest
  static void shouldTagTeamHouseholdWithRole_WhenScopeIsTeam() {
    Map<String, Id> ids = ownedAndTeamHouseholds();
    AdvisorCockpitScope.Relation rel;
    Set<Id> result;
    System.runAs(advisorA()) {
      Test.startTest();
      AdvisorCockpitScope book = AdvisorCockpitScope.of('team', advisorA().Id);
      result = book.householdIds();
      rel = book.householdRelation(ids.get('theirs'));
      Test.stopTest();
    }
    Assert.areEqual(2, result.size(), 'Team adds the teammate household');
    Assert.areEqual(AdvisorCockpitScope.REL_TEAM, rel.kind, 'Tagged as team');
    Assert.areEqual(ROLE, rel.role, 'Carries the team role');
    Assert.areEqual('Team · ' + ROLE, rel.label, 'Badge names the role');
  }

  @IsTest
  static void shouldRoundTripHouseholdRelations_WhenEncoded() {
    Map<String, Id> ids = ownedAndTeamHouseholds();
    Map<Id, AdvisorCockpitScope.Relation> back;
    System.runAs(advisorA()) {
      AdvisorCockpitScope book = AdvisorCockpitScope.of('team', advisorA().Id);
      Map<Id, AdvisorCockpitScope.Relation> original = new Map<Id, AdvisorCockpitScope.Relation>();
      for (Id hhId : book.householdIds()) {
        original.put(hhId, book.householdRelation(hhId));
      }
      back = AdvisorCockpitScope.decodeHouseholds(
        AdvisorCockpitScope.encodeHouseholds(original)
      );
    }
    Assert.areEqual(2, back.size(), 'Both households survive');
    Assert.areEqual(
      AdvisorCockpitScope.REL_OWNER,
      back.get(ids.get('mine')).kind,
      'Owner survives'
    );
    Assert.areEqual(
      'Team · ' + ROLE,
      back.get(ids.get('theirs')).label,
      'Team role and badge survive'
    );
    Assert.isTrue(
      AdvisorCockpitScope.decodeHouseholds(
          AdvisorCockpitScope.encodeHouseholds(
            new Map<Id, AdvisorCockpitScope.Relation>()
          )
        )
        .isEmpty(),
      'An empty book is cached as empty, not as missing'
    );
    Assert.isNull(
      AdvisorCockpitScope.decodeHouseholds(null),
      'Nothing cached reads as missing'
    );
  }

  @IsTest
  static void shouldServeSameHouseholds_WhenReadAgainFromCache() {
    ownedAndTeamHouseholds();
    AdvisorCockpitScope.cacheHouseholds = true;
    Set<Id> first;
    Set<Id> second;
    String nameMine;
    String nameTeam;
    System.runAs(advisorA()) {
      Test.startTest();
      first = AdvisorCockpitScope.of('team', advisorA().Id).householdIds();
      second = AdvisorCockpitScope.of('team', advisorA().Id).householdIds();
      nameMine = AdvisorCockpitScope.of('mine', advisorA().Id)
        .householdCacheName();
      nameTeam = AdvisorCockpitScope.of('team', advisorA().Id)
        .householdCacheName();
      Test.stopTest();
    }
    Assert.areEqual(first, second, 'A cached read returns the same households');
    Assert.areNotEqual(
      nameMine,
      nameTeam,
      'Each scope has its own cache entry'
    );
    Assert.isTrue(nameTeam.length() <= 32, 'The cache name fits the key limit');
  }

  @IsTest
  static void shouldTagOwnedHouseholdAsOwner_WhenScopeIsTeam() {
    Map<String, Id> ids = ownedAndTeamHouseholds();
    AdvisorCockpitScope.Relation rel;
    System.runAs(advisorA()) {
      Test.startTest();
      rel = AdvisorCockpitScope.of('team', advisorA().Id)
        .householdRelation(ids.get('mine'));
      Test.stopTest();
    }
    Assert.areEqual(AdvisorCockpitScope.REL_OWNER, rel.kind, 'Tagged owner');
    Assert.areEqual('Owner', rel.label, 'Owner badge text');
  }

  @IsTest
  static void shouldExcludeOwnedHouseholds_WhenScopeIsTeamOnly() {
    Map<String, Id> ids = ownedAndTeamHouseholds();
    Set<Id> result;
    System.runAs(advisorA()) {
      Test.startTest();
      result = AdvisorCockpitScope.of('teamonly', advisorA().Id).householdIds();
      Test.stopTest();
    }
    Assert.areEqual(1, result.size(), 'Team-only drops owned households');
    Assert.isTrue(result.contains(ids.get('theirs')), 'Team household kept');
  }

  @IsTest
  static void shouldPreferOwner_WhenAdvisorOwnsAndIsOnTeam() {
    Account mine = AdvisorCockpitTestFactory.household('Both', advisorA().Id);
    insert mine;
    insert AdvisorCockpitTestFactory.accountTeamRow(
      mine.Id,
      advisorA().Id,
      ROLE
    );
    AdvisorCockpitScope.Relation rel;
    Set<Id> teamOnly;
    System.runAs(advisorA()) {
      Test.startTest();
      rel = AdvisorCockpitScope.of('team', advisorA().Id)
        .householdRelation(mine.Id);
      teamOnly = AdvisorCockpitScope.of('teamonly', advisorA().Id)
        .householdIds();
      Test.stopTest();
    }
    Assert.areEqual(AdvisorCockpitScope.REL_OWNER, rel.kind, 'Owning wins');
    Assert.isTrue(teamOnly.isEmpty(), 'An owned household is never team-only');
  }

  @IsTest
  static void shouldReachHousehold_WhenTeamRowIsOnMember() {
    Account hh = AdvisorCockpitTestFactory.household('Family', advisorB().Id);
    insert hh;
    Account m = AdvisorCockpitTestFactory.member('Kari', hh.Id, advisorB().Id);
    insert m;
    insert AdvisorCockpitTestFactory.accountTeamRow(m.Id, advisorA().Id, ROLE);
    // Accounts are private in this org, so A is given read on the household by a manual
    // share — not a team row, which would make it a direct hit rather than the hop.
    insert new AccountShare(
      AccountId = hh.Id,
      UserOrGroupId = advisorA().Id,
      AccountAccessLevel = 'Read',
      OpportunityAccessLevel = 'None',
      CaseAccessLevel = 'None'
    );
    AdvisorCockpitScope.Relation rel;
    System.runAs(advisorA()) {
      Test.startTest();
      rel = AdvisorCockpitScope.of('team', advisorA().Id)
        .householdRelation(hh.Id);
      Test.stopTest();
    }
    Assert.isNotNull(rel, 'The household is reached through its member');
    Assert.areEqual(ROLE, rel.role, 'It carries the member\'s team role');
    Assert.areEqual(m.Name, rel.via, 'It names the member that brought it in');
    Assert.isTrue(
      rel.label.startsWith('Team via ' + m.Name),
      'The badge says whose team row it is: ' + rel.label
    );
  }

  @IsTest
  static void shouldTagOwner_WhenScopeIsMine() {
    Map<String, Id> ids = ownedAndTeamHouseholds();
    AdvisorCockpitScope.Relation hhRel;
    AdvisorCockpitScope.Relation accountRel;
    AdvisorCockpitScope.Relation leadRel;
    System.runAs(advisorA()) {
      Test.startTest();
      AdvisorCockpitScope book = AdvisorCockpitScope.of('mine', advisorA().Id);
      hhRel = book.householdRelation(ids.get('mine'));
      accountRel = book.accountRelation(ids.get('mine'), advisorA().Id);
      leadRel = book.leadRelation();
      Test.stopTest();
    }
    Assert.areEqual(
      AdvisorCockpitScope.REL_OWNER,
      hhRel.kind,
      'Every record says how it relates, Mine included'
    );
    Assert.areEqual(
      AdvisorCockpitScope.REL_OWNER,
      accountRel.kind,
      'Owned account'
    );
    Assert.areEqual(AdvisorCockpitScope.REL_OWNER, leadRel.kind, 'Owned lead');
  }

  @IsTest
  static void shouldTreatBlankScopeAsMine_WhenScopeIsBlank() {
    AdvisorCockpitScope book = AdvisorCockpitScope.of(null, advisorA().Id);
    Assert.isTrue(book.includeOwned, 'Blank scope includes owned records');
    Assert.isFalse(book.includeTeam, 'Blank scope adds no team records');
    Assert.areEqual(advisorA().Id, book.ownedId, 'Owned bind is the advisor');
    Assert.isNull(
      book.excludedOwnerId,
      'Nothing is excluded outside team-only'
    );
  }

  @IsTest
  static void shouldNullOwnedBind_WhenScopeIsTeamOnly() {
    AdvisorCockpitScope book = AdvisorCockpitScope.of(
      'teamonly',
      advisorA().Id
    );
    Assert.isNull(book.ownedId, 'Team-only matches no owned record');
    Assert.areEqual(
      advisorA().Id,
      book.excludedOwnerId,
      'Team-only excludes the advisor\'s own records'
    );
  }

  @IsTest
  static void shouldReturnAllOwnedHouseholds_WhenBookIsLarge() {
    insert AdvisorCockpitTestFactory.households(
      'Bulk',
      BULK_SIZE,
      advisorA().Id
    );
    Set<Id> result;
    System.runAs(advisorA()) {
      Test.startTest();
      result = AdvisorCockpitScope.of('team', advisorA().Id).householdIds();
      Test.stopTest();
    }
    Assert.areEqual(
      BULK_SIZE,
      result.size(),
      'Every owned household is in scope'
    );
  }

  // ── Accounts, opportunities and leads ────────────────────────────────────

  @IsTest
  static void shouldTagAccount_WhenAdvisorIsOnItsTeam() {
    Account company = new Account(
      Name = 'Dale Holding',
      OwnerId = advisorB().Id
    );
    insert company;
    insert AdvisorCockpitTestFactory.accountTeamRow(
      company.Id,
      advisorA().Id,
      ROLE
    );
    AdvisorCockpitScope.Relation rel;
    Set<Id> teamIds;
    System.runAs(advisorA()) {
      Test.startTest();
      AdvisorCockpitScope book = AdvisorCockpitScope.of('team', advisorA().Id);
      teamIds = book.teamAccountIds();
      rel = book.accountRelation(company.Id, advisorB().Id);
      Test.stopTest();
    }
    Assert.isTrue(teamIds.contains(company.Id), 'Team account is listed');
    Assert.areEqual(AdvisorCockpitScope.REL_TEAM, rel.kind, 'Tagged as team');
  }

  @IsTest
  static void shouldNarrowTeamRowsToRole_WhenScopeCarriesARole() {
    Account company = new Account(
      Name = 'Dale Holding',
      OwnerId = advisorB().Id
    );
    insert company;
    insert AdvisorCockpitTestFactory.accountTeamRow(
      company.Id,
      advisorA().Id,
      ROLE
    );
    Set<Id> sameRole;
    Set<Id> otherRole;
    String parsedRole;
    System.runAs(advisorA()) {
      Test.startTest();
      AdvisorCockpitScope match = AdvisorCockpitScope.of(
        'team|' + ROLE,
        advisorA().Id
      );
      sameRole = match.teamAccountIds();
      parsedRole = match.teamRole;
      otherRole = AdvisorCockpitScope.of('team|No Such Role', advisorA().Id)
        .teamAccountIds();
      Test.stopTest();
    }
    Assert.areEqual(ROLE, parsedRole, 'The role rides on the scope string');
    Assert.isTrue(sameRole.contains(company.Id), 'Matching role is kept');
    Assert.isTrue(otherRole.isEmpty(), 'Another role narrows to nothing');
  }

  @IsTest
  static void shouldIgnoreRole_WhenScopeIsMine() {
    AdvisorCockpitScope book = AdvisorCockpitScope.of(
      'mine|' + ROLE,
      advisorA().Id
    );
    Assert.isNull(book.teamRole, 'Mine has no team rows to narrow');
    Assert.isNotNull(book.ownedId, 'And is still the owned scope');
  }

  @IsTest
  static void shouldCountRolesHeld_WhenAdvisorIsOnTeams() {
    Account one = new Account(Name = 'One', OwnerId = advisorB().Id);
    Account two = new Account(Name = 'Two', OwnerId = advisorB().Id);
    insert new List<Account>{ one, two };
    insert new List<AccountTeamMember>{
      AdvisorCockpitTestFactory.accountTeamRow(one.Id, advisorA().Id, ROLE),
      AdvisorCockpitTestFactory.accountTeamRow(two.Id, advisorA().Id, ROLE)
    };
    List<AdvisorCockpitScope.RoleCount> roles;
    System.runAs(advisorA()) {
      Test.startTest();
      roles = AdvisorCockpitService.getTeamRoles(null);
      Test.stopTest();
    }
    Assert.areEqual(1, roles.size(), 'One role held');
    Assert.areEqual(ROLE, roles[0].value, 'Named as stored');
    Assert.areEqual(2, roles[0].count, 'Counted per team row');
  }

  @IsTest
  static void shouldLoadNoTeamRows_WhenScopeIsMine() {
    Account company = new Account(
      Name = 'Dale Holding',
      OwnerId = advisorB().Id
    );
    insert company;
    insert AdvisorCockpitTestFactory.accountTeamRow(
      company.Id,
      advisorA().Id,
      ROLE
    );
    Set<Id> teamIds;
    System.runAs(advisorA()) {
      Test.startTest();
      teamIds = AdvisorCockpitScope.of('mine', advisorA().Id).teamAccountIds();
      Test.stopTest();
    }
    Assert.isTrue(teamIds.isEmpty(), 'Mine never reads team rows');
  }

  @IsTest
  static void shouldTagOpportunity_WhenAdvisorIsOnItsTeam() {
    Account client = new Account(Name = 'Client', OwnerId = advisorB().Id);
    insert client;
    Opportunity opp = AdvisorCockpitTestFactory.openOpportunity(
      'Mandate',
      client.Id,
      advisorB().Id
    );
    insert opp;
    insert AdvisorCockpitTestFactory.opportunityTeamRow(
      opp.Id,
      advisorA().Id,
      ROLE
    );
    AdvisorCockpitScope.Relation rel;
    Set<Id> teamIds;
    System.runAs(advisorA()) {
      Test.startTest();
      AdvisorCockpitScope book = AdvisorCockpitScope.of('team', advisorA().Id);
      teamIds = book.teamOpportunityIds();
      rel = book.opportunityRelation(opp.Id, advisorB().Id);
      Test.stopTest();
    }
    Assert.isTrue(teamIds.contains(opp.Id), 'Team opportunity is listed');
    Assert.areEqual('Team · ' + ROLE, rel.label, 'Badge names the role');
  }

  @IsTest
  static void shouldTagLeadsAsOwned_WhenScopeIsTeam() {
    AdvisorCockpitScope.Relation rel = AdvisorCockpitScope.of(
        'team',
        advisorA().Id
      )
      .leadRelation();
    Assert.areEqual(AdvisorCockpitScope.REL_OWNER, rel.kind, 'Leads are owned');
  }

  @IsTest
  static void shouldReturnNullAccountId_WhenTextIsNotAnAccountId() {
    Assert.isNull(
      AdvisorCockpitScope.toAccountId('not-an-id'),
      'Free text is rejected'
    );
  }

  @IsTest
  static void shouldReturnNullAccountId_WhenTextIsBlank() {
    Assert.isNull(AdvisorCockpitScope.toAccountId(' '), 'Blank is rejected');
  }
}
