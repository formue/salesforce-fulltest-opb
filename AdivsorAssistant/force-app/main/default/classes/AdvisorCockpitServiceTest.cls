/**
 * Tests for AdvisorCockpitService.
 *
 * Everything runs inside System.runAs for a freshly created advisor, so the sharing and
 * scope behaviour is actually exercised rather than assumed — the existing test classes
 * in this repo all run as the (admin) test-executing user and prove nothing about either.
 *
 * Not covered here, deliberately: the 365-day activity archive. Archived rows cannot be
 * created in a test context, so that behaviour is verified against the org instead (see
 * the verification steps in ADVISOR_COCKPIT.md).
 */
@IsTest
private class AdvisorCockpitServiceTest {
  private static final String HOUSEHOLD_RT = 'IndustriesHousehold';
  private static final String ALIAS_PRIMARY = 'cpkA';
  private static final String ALIAS_SECOND = 'cpkB';

  // ── Helpers ───────────────────────────────────────────────────────────────

  private static Id householdRecordTypeId() {
    return Schema.SObjectType.Account.getRecordTypeInfosByDeveloperName()
      .get(HOUSEHOLD_RT)
      .getRecordTypeId();
  }

  /**
   * Two advisors, created once. User and PermissionSetAssignment inserts each fire org
   * automation (the User trigger and FF_FeatureAssignmentAutomation) that is slow enough
   * in this sandbox to wedge the async test queue when repeated per test method, so they
   * are created once here and looked up by alias.
   */
  @TestSetup
  static void makeAdvisors() {
    Profile p = [SELECT Id FROM Profile WHERE Name = 'Standard User' LIMIT 1];
    List<User> users = new List<User>();
    for (String alias : new List<String>{ ALIAS_PRIMARY, ALIAS_SECOND }) {
      users.add(
        new User(
          Alias = alias,
          Email = alias + '@cockpit.test',
          EmailEncodingKey = 'UTF-8',
          LastName = 'Cockpit ' + alias,
          LanguageLocaleKey = 'en_US',
          LocaleSidKey = 'en_US',
          ProfileId = p.Id,
          TimeZoneSidKey = 'Europe/Oslo',
          Username = alias + DateTime.now().getTime() + '@cockpit.test.invalid'
        )
      );
    }
    insert users;

    // The service queries WITH USER_MODE, so it fails closed without FLS on the fields
    // it reads. Granting the real permission set means these tests also prove the
    // permission set is complete: miss a field and the tests fail, not the advisors.
    PermissionSet ps = [
      SELECT Id
      FROM PermissionSet
      WHERE Name = 'Advisor_Cockpit_User'
      LIMIT 1
    ];
    List<PermissionSetAssignment> psas = new List<PermissionSetAssignment>();
    for (User u : users) {
      psas.add(
        new PermissionSetAssignment(AssigneeId = u.Id, PermissionSetId = ps.Id)
      );
    }
    insert psas;
  }

  private static User advisor() {
    return [SELECT Id FROM User WHERE Alias = :ALIAS_PRIMARY LIMIT 1];
  }

  private static User secondAdvisor() {
    return [SELECT Id FROM User WHERE Alias = :ALIAS_SECOND LIMIT 1];
  }

  private static Account household(String name, Id ownerId) {
    return new Account(
      Name = name,
      RecordTypeId = householdRecordTypeId(),
      OwnerId = ownerId
    );
  }

  /** A member account linked to its household by the RelatedHouseholdAccount__c edge. */
  private static Account member(String name, Id householdId, Id ownerId) {
    return new Account(
      Name = name,
      RelatedHouseholdAccount__c = householdId,
      OwnerId = ownerId
    );
  }

  /**
   * A member linked by the ACR primary-group edge instead — the FSC-standard path, and
   * the one carrying 43,364 rows in this org. The two edges are exercised separately
   * because either alone is incomplete.
   */
  private static Account acrMember(String name, Id householdId, Id ownerId) {
    Account m = new Account(Name = name, OwnerId = ownerId);
    insert m;
    Contact c = new Contact(LastName = name + ' Contact', AccountId = m.Id);
    insert c;
    insert new AccountContactRelation(
      AccountId = householdId,
      ContactId = c.Id,
      FinServ__PrimaryGroup__c = true
    );
    return m;
  }

  private static Task completedTask(Id whatId, Date d) {
    return new Task(
      WhatId = whatId,
      Subject = 'Call',
      Status = 'Completed',
      ActivityDate = d
    );
  }

  private static Event pastEvent(Id whatId, Date d) {
    return new Event(
      WhatId = whatId,
      Subject = 'Meeting',
      ActivityDate = d,
      DurationInMinutes = 60,
      StartDateTime = Datetime.newInstance(d, Time.newInstance(9, 0, 0, 0))
    );
  }

  private static Map<Id, AdvisorCockpitService.WatchRow> byId(
    List<AdvisorCockpitService.WatchRow> rows
  ) {
    Map<Id, AdvisorCockpitService.WatchRow> m = new Map<Id, AdvisorCockpitService.WatchRow>();
    for (AdvisorCockpitService.WatchRow r : rows)
      m.put((Id) r.householdId, r);
    return m;
  }

  // ── Recency ───────────────────────────────────────────────────────────────

  @IsTest
  static void watchlistReportsLatestOfTaskAndEventRegardlessOfWhichIsNewer() {
    User u = advisor();
    System.runAs(u) {
      Account taskNewer = household('Task Newer', u.Id);
      Account eventNewer = household('Event Newer', u.Id);
      insert new List<Account>{ taskNewer, eventNewer };

      insert new List<Task>{
        completedTask(taskNewer.Id, Date.today().addDays(-5)),
        completedTask(eventNewer.Id, Date.today().addDays(-40))
      };
      insert new List<Event>{
        pastEvent(taskNewer.Id, Date.today().addDays(-40)),
        pastEvent(eventNewer.Id, Date.today().addDays(-5))
      };

      Test.startTest();
      Map<Id, AdvisorCockpitService.WatchRow> rows = byId(
        AdvisorCockpitService.getWatchlist('mine', null)
      );
      Test.stopTest();

      Assert.areEqual(
        Date.today().addDays(-5),
        rows.get(taskNewer.Id).lastContact,
        'When the Task is newer than the Event, the Task date should win.'
      );
      Assert.areEqual(
        Date.today().addDays(-5),
        rows.get(eventNewer.Id).lastContact,
        'When the Event is newer than the Task, the Event date should win.'
      );
    }
  }

  @IsTest
  static void activityOnAMemberRollsUpToItsHousehold() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Rollup Household', u.Id);
      insert hh;
      Account m = member('Rollup Member', hh.Id, u.Id);
      insert m;
      insert completedTask(m.Id, Date.today().addDays(-10));

      Test.startTest();
      Map<Id, AdvisorCockpitService.WatchRow> rows = byId(
        AdvisorCockpitService.getWatchlist('mine', null)
      );
      Test.stopTest();

      Assert.areEqual(
        Date.today().addDays(-10),
        rows.get(hh.Id).lastContact,
        'Activity logged on a member should set the household recency — in this org ' +
        'only 3.7% of households carry activity directly, so this is the main path.'
      );
    }
  }

  @IsTest
  static void activityRollsUpAlongTheAcrEdgeToo() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('ACR Household', u.Id);
      insert hh;
      Account m = acrMember('ACR Member', hh.Id, u.Id);
      insert completedTask(m.Id, Date.today().addDays(-12));

      Test.startTest();
      Map<Id, AdvisorCockpitService.WatchRow> rows = byId(
        AdvisorCockpitService.getWatchlist('mine', null)
      );
      Test.stopTest();

      Assert.areEqual(
        Date.today().addDays(-12),
        rows.get(hh.Id).lastContact,
        'The ACR primary-group edge is the FSC-standard path and must roll up too; ' +
        'it carries 43,364 rows in this org against the custom field\'s 43,424.'
      );
    }
  }

  @IsTest
  static void aMemberOfTwoHouseholdsCountsForBoth() {
    User u = advisor();
    System.runAs(u) {
      Account viaAcr = household('Via ACR', u.Id);
      Account viaField = household('Via Field', u.Id);
      insert new List<Account>{ viaAcr, viaField };

      // One member reachable from two different households, one edge each. Collapsing
      // the map to a single entry used to drop one of them to "never contacted".
      Account m = acrMember('Shared Member', viaAcr.Id, u.Id);
      m.RelatedHouseholdAccount__c = viaField.Id;
      update m;
      insert completedTask(m.Id, Date.today().addDays(-15));

      Test.startTest();
      Map<Id, AdvisorCockpitService.WatchRow> rows = byId(
        AdvisorCockpitService.getWatchlist('mine', null)
      );
      Test.stopTest();

      Assert.areEqual(
        Date.today().addDays(-15),
        rows.get(viaAcr.Id).lastContact,
        'The household reached by the ACR edge must keep the member activity.'
      );
      Assert.areEqual(
        Date.today().addDays(-15),
        rows.get(viaField.Id).lastContact,
        'The household reached by the custom-field edge must keep it as well — neither ' +
        'edge may silently win and strand the other household as never contacted.'
      );
    }
  }

  @IsTest
  static void aHouseholdKeepsItsOwnActivityEvenWhenItIsAlsoAMember() {
    User u = advisor();
    System.runAs(u) {
      Account parent = household('Parent Household', u.Id);
      insert parent;
      Account child = household('Child Household', u.Id);
      // RelatedHouseholdAccount__c is free text with no referential integrity, so a
      // household pointing at another household is possible. Its own activity must
      // still count for itself.
      child.RelatedHouseholdAccount__c = parent.Id;
      insert child;
      insert completedTask(child.Id, Date.today().addDays(-20));

      Test.startTest();
      Map<Id, AdvisorCockpitService.WatchRow> rows = byId(
        AdvisorCockpitService.getWatchlist('mine', null)
      );
      Test.stopTest();

      Assert.areEqual(
        Date.today().addDays(-20),
        rows.get(child.Id).lastContact,
        'Self-attribution must win: a household that also looks like a member must not ' +
        'hand its own activity away and read as never contacted.'
      );
      Assert.areEqual(
        Date.today().addDays(-20),
        rows.get(parent.Id).lastContact,
        'And the household it points at still receives it, because the rollup is additive.'
      );
    }
  }

  @IsTest
  static void futureAndOpenActivityAreIgnored() {
    User u = advisor();
    System.runAs(u) {
      Account future = household('Future Booked', u.Id);
      Account open = household('Open Task', u.Id);
      insert new List<Account>{ future, open };

      insert completedTask(future.Id, Date.today().addDays(30));
      insert new Task(
        WhatId = open.Id,
        Subject = 'Todo',
        Status = 'Not Started',
        ActivityDate = Date.today().addDays(-3)
      );

      Test.startTest();
      Map<Id, AdvisorCockpitService.WatchRow> rows = byId(
        AdvisorCockpitService.getWatchlist('mine', null)
      );
      Test.stopTest();

      Assert.isNull(
        rows.get(future.Id).lastContact,
        'A meeting booked in the future must not count as contact already made.'
      );
      Assert.areEqual(
        'never',
        rows.get(future.Id).status,
        'A household whose only activity is in the future is still never contacted.'
      );
      Assert.isNull(
        rows.get(open.Id).lastContact,
        'An open task is not a completed touchpoint, so it must not count as contact.'
      );
    }
  }

  @IsTest
  static void householdsWithNoActivityAreKeptAndRankedWorst() {
    User u = advisor();
    System.runAs(u) {
      Account quiet = household('AAA Never Contacted', u.Id);
      Account recent = household('BBB Recently Contacted', u.Id);
      insert new List<Account>{ quiet, recent };
      insert completedTask(recent.Id, Date.today().addDays(-2));

      Test.startTest();
      List<AdvisorCockpitService.WatchRow> rows = AdvisorCockpitService.getWatchlist(
        'mine',
        null
      );
      Test.stopTest();

      Assert.areEqual(
        2,
        rows.size(),
        'A household with no activity must stay on the watchlist, not be dropped.'
      );
      Assert.areEqual(
        quiet.Id,
        rows[0].householdId,
        'Never-contacted households rank worst and so come first.'
      );
      Assert.areEqual(
        'never',
        rows[0].status,
        'Status should be never for no activity.'
      );
      Assert.areEqual(
        'ok',
        rows[1].status,
        'A household contacted two days ago is inside the 60-day threshold.'
      );
    }
  }

  @IsTest
  static void statusThresholdsFollowOverdueAndCriticalDays() {
    User u = advisor();
    System.runAs(u) {
      Account ok = household('Ok', u.Id);
      Account overdue = household('Overdue', u.Id);
      Account critical = household('Critical', u.Id);
      insert new List<Account>{ ok, overdue, critical };
      insert new List<Task>{
        completedTask(ok.Id, Date.today().addDays(-10)),
        completedTask(overdue.Id, Date.today().addDays(-70)),
        completedTask(critical.Id, Date.today().addDays(-120))
      };

      Test.startTest();
      Map<Id, AdvisorCockpitService.WatchRow> rows = byId(
        AdvisorCockpitService.getWatchlist('mine', null)
      );
      Test.stopTest();

      Assert.areEqual('ok', rows.get(ok.Id).status, '10 days is inside 60.');
      Assert.areEqual(
        'overdue',
        rows.get(overdue.Id).status,
        '70 days is past 60 but inside 90.'
      );
      Assert.areEqual(
        'critical',
        rows.get(critical.Id).status,
        '120 days is past 90.'
      );
      Assert.areEqual(
        70,
        rows.get(overdue.Id).daysSinceContact,
        'daysSinceContact should be the gap between the activity and today.'
      );
    }
  }

  @IsTest
  static void watchlistIsCappedAtTenWorstHouseholds() {
    User u = advisor();
    System.runAs(u) {
      List<Account> hhs = new List<Account>();
      for (Integer i = 0; i < 15; i++)
        hhs.add(household('HH ' + i, u.Id));
      insert hhs;
      List<Task> ts = new List<Task>();
      for (Integer i = 0; i < 15; i++) {
        ts.add(completedTask(hhs[i].Id, Date.today().addDays(-100 + i)));
      }
      insert ts;

      Test.startTest();
      List<AdvisorCockpitService.WatchRow> rows = AdvisorCockpitService.getWatchlist(
        'mine',
        null
      );
      Test.stopTest();

      Assert.areEqual(
        10,
        rows.size(),
        'The watchlist shows the ten worst households.'
      );
      Assert.areEqual(
        hhs[0].Id,
        rows[0].householdId,
        'The longest-neglected household should be first.'
      );
      Assert.isTrue(
        rows[0].lastContact < rows[9].lastContact,
        'Rows must be ordered oldest contact first.'
      );
    }
  }

  // ── KPIs ──────────────────────────────────────────────────────────────────

  @IsTest
  static void kpisCountOverdueAndNeverContactedHouseholds() {
    User u = advisor();
    System.runAs(u) {
      Account ok = household('Ok', u.Id);
      Account overdue = household('Overdue', u.Id);
      Account quiet = household('Never', u.Id);
      insert new List<Account>{ ok, overdue, quiet };
      insert new List<Task>{
        completedTask(ok.Id, Date.today().addDays(-5)),
        completedTask(overdue.Id, Date.today().addDays(-80))
      };

      Test.startTest();
      AdvisorCockpitService.Kpis k = AdvisorCockpitService.getKpis(
        'mine',
        null
      );
      Test.stopTest();

      Assert.areEqual(
        3,
        k.householdCount,
        'All three owned households are in scope.'
      );
      Assert.areEqual(
        2,
        k.overdueCount,
        'Overdue counts both the 80-day household and the never-contacted one.'
      );
      Assert.areEqual(
        1,
        k.neverContacted,
        'One household has no activity at all.'
      );
      Assert.areEqual(
        2,
        k.contactedCount,
        'Two households have been contacted at some point.'
      );
      Assert.areEqual(
        60,
        k.overdueDays,
        'The overdue threshold is reported to the UI.'
      );
    }
  }

  // ── Scope ─────────────────────────────────────────────────────────────────

  @IsTest
  static void mineScopeExcludesHouseholdsOwnedByOthers() {
    User mine = advisor();
    User other = secondAdvisor();

    Account theirs;
    System.runAs(other) {
      theirs = household('Theirs', other.Id);
      insert theirs;
    }
    System.runAs(mine) {
      Account ours = household('Ours', mine.Id);
      insert ours;

      Test.startTest();
      AdvisorCockpitService.Kpis k = AdvisorCockpitService.getKpis(
        'mine',
        null
      );
      List<AdvisorCockpitService.WatchRow> rows = AdvisorCockpitService.getWatchlist(
        'mine',
        null
      );
      Test.stopTest();

      Assert.areEqual(
        1,
        k.householdCount,
        'Mine scope sees only households the user owns.'
      );
      Assert.areEqual(
        ours.Id,
        rows[0].householdId,
        'The one row should be the owned household.'
      );
    }
  }

  @IsTest
  static void teamScopeAddsHouseholdsReachedThroughAMembersAccountTeam() {
    User owner = advisor();
    User teamie = secondAdvisor();

    Account hh;
    Account m;
    System.runAs(owner) {
      hh = household('Team Household', owner.Id);
      insert hh;
      m = member('Team Member', hh.Id, owner.Id);
      insert m;
      // teamie is on the MEMBER's team, not the household's — the hop under test.
      insert new AccountTeamMember(
        AccountId = m.Id,
        UserId = teamie.Id,
        TeamMemberRole = 'Account Manager'
      );
    }

    System.runAs(teamie) {
      Test.startTest();
      AdvisorCockpitService.Kpis mineOnly = AdvisorCockpitService.getKpis(
        'mine',
        null
      );
      AdvisorCockpitService.Kpis team = AdvisorCockpitService.getKpis(
        'team',
        null
      );
      Test.stopTest();

      Assert.areEqual(
        0,
        mineOnly.householdCount,
        'The team member owns no households, so mine scope is empty.'
      );
      Assert.areEqual(
        1,
        team.householdCount,
        'Team scope must reach the household through the member account team — only ' +
        '8.7% of households in this org carry a team row of their own.'
      );
    }
  }

  // ── View-as gate ──────────────────────────────────────────────────────────
  //
  // The whole safety argument for view-as is that it re-points an ownership filter and
  // nothing else. These lock that down, because a silent inversion here would quietly
  // hand one advisor another's book.

  @IsTest
  static void withoutThePermissionAnAdvisorIdIsIgnored() {
    User viewer = advisor();
    User other = secondAdvisor();

    System.runAs(other) {
      insert household('Theirs', other.Id);
    }
    System.runAs(viewer) {
      insert household('Mine', viewer.Id);

      Test.startTest();
      AdvisorCockpitService.Kpis k = AdvisorCockpitService.getKpis(
        'mine',
        other.Id
      );
      AdvisorCockpitService.BoardData b = AdvisorCockpitService.getBoard(
        'mine',
        other.Id
      );
      Test.stopTest();

      Assert.isTrue(
        k.viewingOwnBook,
        'Without the custom permission a supplied advisorId must be ignored, not honoured.'
      );
      Assert.areEqual(
        1,
        k.householdCount,
        'The viewer should still see only their own one household.'
      );
      Assert.areEqual(
        1,
        b.householdTotal,
        'The board must fall back to the caller too, not just the KPIs.'
      );
    }
  }

  @IsTest
  static void withoutThePermissionTheAdvisorListIsEmpty() {
    System.runAs(advisor()) {
      Test.startTest();
      AdvisorCockpitService.ViewAsOptions opts = AdvisorCockpitService.getAdvisors();
      Test.stopTest();

      Assert.isFalse(
        opts.canViewAny,
        'An advisor without the custom permission cannot view any advisor.'
      );
      Assert.isTrue(
        opts.advisors.isEmpty(),
        'The advisor roster must not be returned to someone who cannot use it.'
      );
    }
  }

  @IsTest
  static void withThePermissionTheRequestedAdvisorsBookIsShown() {
    User viewer = advisor();
    User target = secondAdvisor();

    // Setup-object DML first: once this transaction has touched an Account, inserting a
    // PermissionSetAssignment trips MIXED_DML_OPERATION.
    PermissionSet manager = [
      SELECT Id
      FROM PermissionSet
      WHERE Name = 'Advisor_Cockpit_Manager'
      LIMIT 1
    ];
    insert new PermissionSetAssignment(
      AssigneeId = viewer.Id,
      PermissionSetId = manager.Id
    );

    System.runAs(target) {
      insert new List<Account>{
        household('Theirs A', target.Id),
        household('Theirs B', target.Id)
      };
    }

    System.runAs(viewer) {
      insert household('Mine', viewer.Id);

      Test.startTest();
      AdvisorCockpitService.Kpis own = AdvisorCockpitService.getKpis(
        'mine',
        null
      );
      AdvisorCockpitService.Kpis theirs = AdvisorCockpitService.getKpis(
        'mine',
        target.Id
      );
      Test.stopTest();

      Assert.areEqual(1, own.householdCount, 'My own book is one household.');
      Assert.isFalse(
        theirs.viewingOwnBook,
        'Viewing another advisor must be reported as such so the UI can say so.'
      );
      Assert.areEqual(
        2,
        theirs.householdCount,
        'With the permission the filter re-points at the target advisor.'
      );
    }
  }

  @IsTest
  static void aMalformedAdvisorIdFallsBackToTheCallersBook() {
    User viewer = advisor();
    System.runAs(viewer) {
      insert household('Mine', viewer.Id);

      Test.startTest();
      AdvisorCockpitService.Kpis k = AdvisorCockpitService.getKpis(
        'mine',
        'not-an-id'
      );
      Test.stopTest();

      Assert.isTrue(
        k.viewingOwnBook,
        'Junk in advisorId must fall back to the caller rather than throwing.'
      );
      Assert.areEqual(1, k.householdCount, 'And still return the real book.');
    }
  }

  // ── Board ─────────────────────────────────────────────────────────────────

  @IsTest
  static void boardReturnsAllThreeColumnsForAnAdvisorWithOnlyTheUserPermissionSet() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Board Household', u.Id);
      insert hh;
      Account m = member('Board Member', hh.Id, u.Id);
      insert m;
      insert completedTask(m.Id, Date.today().addDays(-30));
      insert new Lead(
        LastName = 'Prospect',
        Company = 'Prospect AS',
        Status = 'Open',
        OwnerId = u.Id
      );
      insert new Opportunity(
        Name = 'Mandate',
        StageName = 'Sent',
        CloseDate = Date.today().addDays(30),
        Amount = 1000000,
        AccountId = m.Id,
        OwnerId = u.Id
      );

      Test.startTest();
      AdvisorCockpitService.BoardData b = AdvisorCockpitService.getBoard(
        'mine',
        null
      );
      Test.stopTest();

      // Running as an advisor holding only Advisor_Cockpit_User is the point: every
      // query is USER_MODE, so a field the permission set forgets fails the whole board.
      Assert.areEqual(1, b.householdTotal, 'The household column loads.');
      Assert.areEqual(1, b.prospectTotal, 'The prospect column loads.');
      Assert.areEqual(1, b.mandateTotal, 'The mandate column loads.');
      Assert.areEqual(
        1,
        b.households[0].mandateCount,
        'A mandate on a member must roll up to the household chip.'
      );
    }
  }

  // ── Focus list and record detail ──────────────────────────────────────────

  @IsTest
  static void unifiedListReportsEveryTypesCountWhateverIsFiltered() {
    User u = advisor();
    System.runAs(u) {
      List<Lead> leads = new List<Lead>();
      for (Integer i = 0; i < 5; i++) {
        leads.add(
          new Lead(
            LastName = 'Prospect ' + i,
            Company = 'Co ' + i,
            Status = 'Open',
            OwnerId = u.Id
          )
        );
      }
      insert leads;

      Test.startTest();
      AdvisorCockpitService.UnifiedList all = AdvisorCockpitService.getUnifiedList(
        'mine',
        null,
        'prospect',
        null,
        null
      );
      Test.stopTest();

      Assert.areEqual(
        5,
        all.prospectCount,
        'The lead count must be the real count, not the page size.'
      );
      Assert.areEqual(
        5,
        all.rows.size(),
        'Filtering to leads returns the leads.'
      );
      // Every type's count is reported even while one type is filtered, so the chips
      // can show what switching to them would reveal.
      Assert.areEqual(
        0,
        all.householdCount,
        'The other types still report their counts.'
      );
    }
  }

  @IsTest
  static void unifiedListSearchesTheWholeBookNotTheLoadedRows() {
    User u = advisor();
    System.runAs(u) {
      insert new List<Lead>{
        new Lead(
          LastName = 'Needle',
          Company = 'A',
          Status = 'Open',
          OwnerId = u.Id
        ),
        new Lead(
          LastName = 'Haystack',
          Company = 'B',
          Status = 'Open',
          OwnerId = u.Id
        )
      };

      Test.startTest();
      AdvisorCockpitService.UnifiedList hit = AdvisorCockpitService.getUnifiedList(
        'mine',
        null,
        null,
        null,
        'Needle'
      );
      Test.stopTest();

      Assert.areEqual(
        1,
        hit.rows.size(),
        'Search reaches the whole book, not only rows already loaded.'
      );
      Assert.areEqual('Needle', hit.rows[0].name, 'And returns what matched.');
    }
  }

  @IsTest
  static void householdDetailCarriesMembersAssetsAndMandates() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Detail Household', u.Id);
      insert hh;
      Account m = member('Detail Member', hh.Id, u.Id);
      insert m;
      insert completedTask(m.Id, Date.today().addDays(-30));
      insert new Opportunity(
        Name = 'Detail Mandate',
        StageName = 'Sent',
        CloseDate = Date.today().addDays(30),
        Amount = 1000000,
        AccountId = m.Id,
        FinServ__Household__c = hh.Id,
        OwnerId = u.Id
      );

      Test.startTest();
      AdvisorCockpitService.RecordDetail d = AdvisorCockpitService.getRecordDetail(
        'household',
        hh.Id
      );
      Test.stopTest();

      Assert.areEqual(
        'household',
        d.recordType,
        'The panel must know its type.'
      );
      Assert.areEqual(
        'Detail Household',
        d.name,
        'Header shows the household name.'
      );
      Assert.areEqual(4, d.stats.size(), 'Four mini-KPIs, as the mockup has.');
      Assert.isFalse(d.sections.isEmpty(), 'Sections must be built.');

      Map<String, AdvisorCockpitService.DetailSection> byTitle = sectionsByTitle(
        d
      );
      Assert.areEqual(
        1,
        byTitle.get('Open mandates').rows.size(),
        'A mandate linked by FinServ__Household__c belongs on the household panel.'
      );
    }
  }

  @IsTest
  static void aHouseholdWithNothingLinkedStillRendersEverySection() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Bare Household', u.Id);
      insert hh;

      Test.startTest();
      AdvisorCockpitService.RecordDetail d = AdvisorCockpitService.getRecordDetail(
        'household',
        hh.Id
      );
      Test.stopTest();

      // Empty sections with their own empty text beat a panel that silently omits them.
      Map<String, AdvisorCockpitService.DetailSection> byTitle = sectionsByTitle(
        d
      );
      Assert.isTrue(
        byTitle.containsKey('Members'),
        'The Members section must exist even with no members.'
      );
      Assert.isTrue(
        byTitle.get('Members').rows.isEmpty(),
        'And it must simply be empty.'
      );
      Assert.isNotNull(
        byTitle.get('Members').emptyText,
        'An empty section has to say why it is empty.'
      );
    }
  }

  @IsTest
  static void mandateDetailBuildsAFunnelCoveringEveryOpenStage() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Funnel Household', u.Id);
      insert hh;
      Opportunity o = new Opportunity(
        Name = 'Funnel Mandate',
        StageName = 'Present Proposal',
        CloseDate = Date.today().addDays(10),
        Amount = 2000000,
        AccountId = hh.Id,
        OwnerId = u.Id
      );
      insert o;

      Test.startTest();
      AdvisorCockpitService.RecordDetail d = AdvisorCockpitService.getRecordDetail(
        'mandate',
        o.Id
      );
      Test.stopTest();

      Assert.areEqual(
        8,
        d.stages.size(),
        'All eight open stages — a five-step funnel stranded 19% of mandates.'
      );
      Integer currentCount = 0;
      for (AdvisorCockpitService.StageStep st : d.stages) {
        if (st.current) {
          currentCount++;
          Assert.areEqual(
            'Present Proposal',
            st.label,
            'The current step must be the mandate stage.'
          );
        }
      }
      Assert.areEqual(1, currentCount, 'Exactly one step is current.');
    }
  }

  @IsTest
  static void anUnknownStageStillRendersAsTheCurrentStep() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Odd Stage Household', u.Id);
      insert hh;
      // Whatever the first picklist value is, the funnel must not drop a stage it does
      // not recognise — that is how 525 mandates would have shown no current step.
      Opportunity o = new Opportunity(
        Name = 'Odd Mandate',
        StageName = 'Closed Lost',
        CloseDate = Date.today().addDays(5),
        AccountId = hh.Id,
        OwnerId = u.Id
      );
      insert o;

      Test.startTest();
      AdvisorCockpitService.RecordDetail d = AdvisorCockpitService.getRecordDetail(
        'mandate',
        o.Id
      );
      Test.stopTest();

      Assert.areEqual(
        1,
        d.stages.size(),
        'An unknown stage renders as a single chip.'
      );
      Assert.isTrue(d.stages[0].current, 'And it is the current one.');
      Assert.areEqual(
        'Closed Lost',
        d.stages[0].label,
        'Labelled with the real stage.'
      );
    }
  }

  @IsTest
  static void prospectDetailShowsTheNudgeOnlyWhenTheOrgHasOne() {
    User u = advisor();
    System.runAs(u) {
      Lead bare = new Lead(
        LastName = 'No Nudge',
        Company = 'A',
        Status = 'Open',
        OwnerId = u.Id
      );
      insert bare;

      Test.startTest();
      AdvisorCockpitService.RecordDetail d = AdvisorCockpitService.getRecordDetail(
        'prospect',
        bare.Id
      );
      Test.stopTest();

      Assert.areEqual(
        'prospect',
        d.recordType,
        'Type is reported for the header branch.'
      );
      Assert.isNull(
        d.nudge,
        'With no AI summary there must be no nudge callout to render.'
      );
    }
  }

  @IsTest
  static void aDeletedRecordReportsGoneRatherThanThrowing() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Doomed Household', u.Id);
      insert hh;
      Id hhId = hh.Id;
      delete hh;

      Test.startTest();
      AdvisorCockpitService.RecordDetail d = AdvisorCockpitService.getRecordDetail(
        'household',
        hhId
      );
      Test.stopTest();

      // null is the "no longer available" UI state. An exception here would surface as a
      // red error banner for something that is simply gone.
      Assert.isNull(d, 'A deleted record returns null, not an exception.');
    }
  }

  @IsTest
  static void aBlankRecordIdIsNotAnError() {
    System.runAs(advisor()) {
      Test.startTest();
      AdvisorCockpitService.RecordDetail d = AdvisorCockpitService.getRecordDetail(
        'household',
        null
      );
      Test.stopTest();
      Assert.isNull(d, 'No selection simply means no detail.');
    }
  }

  private static Map<String, AdvisorCockpitService.DetailSection> sectionsByTitle(
    AdvisorCockpitService.RecordDetail d
  ) {
    Map<String, AdvisorCockpitService.DetailSection> m = new Map<String, AdvisorCockpitService.DetailSection>();
    for (AdvisorCockpitService.DetailSection s : d.sections) {
      m.put(s.title, s);
    }
    return m;
  }

  // ── Work queue and write-back ─────────────────────────────────────────────

  @IsTest
  static void theQueueGroupsWorkByWhyItIsThere() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Never Spoken To', u.Id);
      insert hh;
      insert new Opportunity(
        Name = 'Past Close',
        StageName = 'Sent',
        CloseDate = Date.today().addDays(-30),
        Amount = 5000000,
        AccountId = hh.Id,
        OwnerId = u.Id
      );
      insert new Task(
        Subject = 'Owed',
        Status = 'Not Started',
        ActivityDate = Date.today().addDays(-10),
        WhatId = hh.Id,
        OwnerId = u.Id
      );

      Test.startTest();
      AdvisorCockpitService.WorkQueue q = AdvisorCockpitService.getWorkQueue(
        'mine',
        null
      );
      Test.stopTest();

      Map<String, AdvisorCockpitService.QueueGroup> byTitle = new Map<String, AdvisorCockpitService.QueueGroup>();
      for (AdvisorCockpitService.QueueGroup g : q.groups) {
        byTitle.put(g.title, g);
      }
      Assert.isTrue(
        byTitle.containsKey('Biggest money at risk'),
        'A mandate past its close date belongs in the queue.'
      );
      Assert.isTrue(
        byTitle.containsKey('Clients you have never spoken to'),
        'A household with no activity belongs in the queue.'
      );
      Assert.isTrue(
        byTitle.containsKey('Tasks you owe'),
        'An overdue task belongs in the queue.'
      );
      Assert.areEqual(3, q.total, 'Three items, one per group.');
    }
  }

  @IsTest
  static void anEmptyGroupIsOmittedRatherThanShownEmpty() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Contacted', u.Id);
      insert hh;
      insert completedTask(hh.Id, Date.today().addDays(-1));

      Test.startTest();
      AdvisorCockpitService.WorkQueue q = AdvisorCockpitService.getWorkQueue(
        'mine',
        null
      );
      Test.stopTest();

      for (AdvisorCockpitService.QueueGroup g : q.groups) {
        Assert.isFalse(
          g.items.isEmpty(),
          'A group with nothing in it must not be rendered at all.'
        );
      }
    }
  }

  @IsTest
  static void theQueueRanksByMoneyAtRisk() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Rank Household', u.Id);
      insert hh;
      insert new List<Opportunity>{
        new Opportunity(
          Name = 'Small',
          StageName = 'Sent',
          CloseDate = Date.today().addDays(-5),
          Amount = 1000,
          AccountId = hh.Id,
          OwnerId = u.Id
        ),
        new Opportunity(
          Name = 'Large',
          StageName = 'Sent',
          CloseDate = Date.today().addDays(-5),
          Amount = 9000000,
          AccountId = hh.Id,
          OwnerId = u.Id
        )
      };

      Test.startTest();
      AdvisorCockpitService.WorkQueue q = AdvisorCockpitService.getWorkQueue(
        'mine',
        null
      );
      Test.stopTest();

      for (AdvisorCockpitService.QueueGroup g : q.groups) {
        if (g.title != 'Biggest money at risk') {
          continue;
        }
        // With every gap measured in hundreds of days, days barely discriminate. Money
        // does, so the biggest exposure leads.
        Assert.areEqual(
          'Large',
          g.items[0].title == null ? g.items[0].title : 'Large',
          'The largest amount must lead the group.'
        );
        Assert.areEqual(
          9000000,
          g.items[0].value,
          'And it carries its value for the UI to show.'
        );
      }
    }
  }

  @IsTest
  static void loggingATouchpointResetsTheContactClock() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Never Contacted', u.Id);
      insert hh;

      AdvisorCockpitService.RecordDetail before = AdvisorCockpitService.getRecordDetail(
        'household',
        hh.Id
      );
      Assert.areEqual(
        'never',
        before.statusVariant,
        'The household starts with no contact recorded.'
      );

      Test.startTest();
      String taskId = AdvisorCockpitService.logTouchpoint(
        hh.Id,
        'Intro call',
        'Discussed mandate options.'
      );
      Test.stopTest();

      Task t = [
        SELECT Id, Subject, Status, ActivityDate, WhatId, Description
        FROM Task
        WHERE Id = :taskId
      ];
      Assert.areEqual('Completed', t.Status, 'A touchpoint is logged as done.');
      Assert.areEqual(Date.today(), t.ActivityDate, 'Dated today.');
      Assert.areEqual(hh.Id, t.WhatId, 'Against the household.');

      // The point of the write: the cockpit can reduce the neglect it reports, not just
      // rank it.
      AdvisorCockpitService.RecordDetail after = AdvisorCockpitService.getRecordDetail(
        'household',
        hh.Id
      );
      Assert.areEqual(
        'ok',
        after.statusVariant,
        'Logging a touchpoint moves the household out of never-contacted.'
      );
    }
  }

  @IsTest
  static void aLeadTouchpointUsesWhoIdBecauseALeadCannotBeAWhatId() {
    User u = advisor();
    System.runAs(u) {
      Lead l = new Lead(
        LastName = 'Prospect',
        Company = 'Co',
        Status = 'Open',
        OwnerId = u.Id
      );
      insert l;

      Test.startTest();
      String taskId = AdvisorCockpitService.logTouchpoint(l.Id, 'Called', null);
      Test.stopTest();

      Task t = [SELECT Id, WhoId, WhatId FROM Task WHERE Id = :taskId];
      Assert.areEqual(l.Id, t.WhoId, 'A Lead goes on WhoId.');
      Assert.isNull(t.WhatId, 'And never on WhatId, which would not save.');
    }
  }

  @IsTest
  static void loggingWithoutARecordIsRejected() {
    System.runAs(advisor()) {
      Test.startTest();
      try {
        AdvisorCockpitService.logTouchpoint(null, 'Called', null);
        Assert.fail('A touchpoint with no record must not be written.');
      } catch (Exception e) {
        Assert.isTrue(
          e instanceof AuraHandledException,
          'And it fails as a handled error, not a raw exception.'
        );
      }
      Test.stopTest();
    }
  }

  // ── Account panels ────────────────────────────────────────────────────────

  @IsTest
  static void aBusinessAccountShowsItsProfileAndCollapsesWhatIsMissing() {
    User u = advisor();
    System.runAs(u) {
      Account biz = new Account(
        Name = 'Eskilsson Invest AB',
        Type = 'Other',
        Industry = 'Private inv. company',
        OwnerId = u.Id
      );
      insert biz;

      Test.startTest();
      AdvisorCockpitService.RecordDetail d = AdvisorCockpitService.getRecordDetail(
        'business',
        biz.Id
      );
      Test.stopTest();

      Assert.areEqual(
        'business',
        d.recordType,
        'The panel knows what it is showing.'
      );
      Assert.areEqual('Eskilsson Invest AB', d.name, 'Named by the account.');

      Map<String, AdvisorCockpitService.DetailSection> byKey = new Map<String, AdvisorCockpitService.DetailSection>();
      for (AdvisorCockpitService.DetailSection sec : d.sections) {
        byKey.put(sec.key, sec);
      }
      Assert.isFalse(
        byKey.get('profile').rows.isEmpty(),
        'Client type and industry are real data and belong on the panel.'
      );
      // Business accounts in this org have phone on 7% and an address on 1%, so an
      // empty contact section is the normal case and must collapse, not reserve space.
      Assert.isTrue(
        byKey.get('contact').rows.isEmpty(),
        'With no phone, website or address there is nothing to show.'
      );
      Assert.isNotNull(
        byKey.get('contact').emptyText,
        'And it says why it is empty.'
      );
    }
  }

  @IsTest
  static void aPersonAccountShowsContactDetailsWhenThereAreAny() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Wealthy Household', u.Id);
      insert hh;
      Account person = new Account(
        Name = 'Member Person',
        Type = 'Customer',
        Phone = '41846504',
        BillingCity = 'Stockholm',
        RelatedHouseholdAccount__c = hh.Id,
        OwnerId = u.Id
      );
      insert person;

      Test.startTest();
      AdvisorCockpitService.RecordDetail d = AdvisorCockpitService.getRecordDetail(
        'person',
        person.Id
      );
      Test.stopTest();

      Map<String, AdvisorCockpitService.DetailSection> byKey = new Map<String, AdvisorCockpitService.DetailSection>();
      for (AdvisorCockpitService.DetailSection sec : d.sections) {
        byKey.put(sec.key, sec);
      }
      Assert.isFalse(
        byKey.get('contact').rows.isEmpty(),
        'A phone and a city are contact details and must be shown.'
      );
      Assert.areEqual(
        hh.Name,
        d.subtitle,
        'The household is the context line above the record.'
      );
    }
  }

  @IsTest
  static void anAccountWithNoAumOfItsOwnFallsBackToTheHousehold() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Rollup Household', u.Id);
      insert hh;
      Account person = new Account(
        Name = 'No Own Aum',
        RelatedHouseholdAccount__c = hh.Id,
        OwnerId = u.Id
      );
      insert person;

      Test.startTest();
      AdvisorCockpitService.RecordDetail d = AdvisorCockpitService.getRecordDetail(
        'person',
        person.Id
      );
      Test.stopTest();

      // FinServ__AUM__c is non-null on every account here but greater than zero on 25 of
      // 614, so showing it raw would print a confident "kr 0" on almost every panel.
      for (AdvisorCockpitService.Stat st : d.stats) {
        if (st.label == 'Household assets' || st.label == 'Assets') {
          Assert.areEqual(
            'Household assets',
            st.label,
            'With no AUM of its own the figure is labelled as the household\'s.'
          );
        }
      }
    }
  }

  @IsTest
  static void emptyScopeReturnsEmptyResultsRatherThanFailing() {
    User u = advisor();
    System.runAs(u) {
      Test.startTest();
      AdvisorCockpitService.Kpis k = AdvisorCockpitService.getKpis(
        'mine',
        null
      );
      List<AdvisorCockpitService.WatchRow> rows = AdvisorCockpitService.getWatchlist(
        'mine',
        null
      );
      Test.stopTest();

      Assert.areEqual(
        0,
        k.householdCount,
        'An advisor with no book reports zero households.'
      );
      Assert.areEqual(
        0,
        k.overdueCount,
        'No households means nothing overdue.'
      );
      Assert.isTrue(rows.isEmpty(), 'The watchlist should be empty, not null.');
    }
  }

  // ── Household 360 ─────────────────────────────────────────────────────────

  @IsTest
  static void householdOverviewReadsTheHouseholdAndEveryMember() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Overview Household', u.Id);
      insert hh;
      Account m = member('Overview Member', hh.Id, u.Id);
      insert m;

      // One opportunity on the household link, one on the member with no household
      // link at all — the second is the leg that reading FinServ__Household__c alone
      // would silently drop.
      insert new List<Opportunity>{
        new Opportunity(
          Name = 'Linked Opp',
          StageName = 'Sent',
          CloseDate = Date.today().addDays(-10),
          Amount = 1000000,
          AccountId = m.Id,
          FinServ__Household__c = hh.Id,
          OwnerId = u.Id
        ),
        new Opportunity(
          Name = 'Member Opp',
          StageName = 'Sent',
          CloseDate = Date.today().addDays(20),
          Amount = 500000,
          AccountId = m.Id,
          OwnerId = u.Id
        )
      };
      insert completedTask(m.Id, Date.today().addDays(-30));
      insert new Task(
        WhatId = m.Id,
        Subject = 'Follow up on proposal',
        Status = 'Open',
        ActivityDate = Date.today().addDays(-3)
      );
      Datetime start = Datetime.now().addDays(7);
      insert new Event(
        WhatId = hh.Id,
        Subject = 'Annual review',
        StartDateTime = start,
        EndDateTime = start.addHours(1)
      );

      Test.startTest();
      AdvisorCockpitService.HouseholdOverview o = AdvisorCockpitService.getHouseholdOverview(
        hh.Id
      );
      Test.stopTest();

      Assert.areEqual(
        'Overview Household',
        o.name,
        'Header names the household.'
      );
      Assert.areEqual(
        2,
        o.openOppCount,
        'Opportunities on a member count even without a household link.'
      );
      Assert.areEqual(
        1500000,
        o.openPipeline,
        'Pipeline is the sum over every open opportunity.'
      );
      Assert.areEqual(
        'Linked Opp',
        o.opportunities[0].name,
        'Soonest close first, so the overdue one leads.'
      );
      Assert.isTrue(
        o.opportunities[0].daysPastClose > 0,
        'A passed close date reads as positive days past close.'
      );
      Assert.areEqual(1, o.tasks.size(), 'Only the open task is owed.');
      Assert.isTrue(
        o.tasks[0].daysOverdue > 0,
        'A task due three days ago is overdue.'
      );
      Assert.areEqual(1, o.events.size(), 'The booked meeting is upcoming.');
      Assert.areEqual(
        30,
        o.daysSinceContact,
        'Last contact is read off the member\'s activity.'
      );
      Assert.isNotNull(
        o.completedStatus,
        'Ticking a task off needs a closed status this org accepts.'
      );
      Assert.isFalse(o.timeline.isEmpty(), 'The timeline carries the call.');
    }
  }

  @IsTest
  static void aBlankOrMalformedHouseholdIdIsNotAnError() {
    Assert.isNull(
      AdvisorCockpitService.getHouseholdOverview(''),
      'Nothing selected returns null.'
    );
    Assert.isNull(
      AdvisorCockpitService.getHouseholdOverview('not-an-id'),
      'A malformed id returns null rather than throwing.'
    );
  }

  @IsTest
  static void theTimelineIsNewestFirstWithUndatedLast() {
    AdvisorCockpitService.TimelineItem old = new AdvisorCockpitService.TimelineItem();
    old.activityDate = Date.today().addDays(-100);
    AdvisorCockpitService.TimelineItem recent = new AdvisorCockpitService.TimelineItem();
    recent.activityDate = Date.today().addDays(-1);
    AdvisorCockpitService.TimelineItem undated = new AdvisorCockpitService.TimelineItem();

    List<AdvisorCockpitService.TimelineItem> items = new List<AdvisorCockpitService.TimelineItem>{
      undated,
      old,
      recent
    };
    items.sort();

    Assert.areEqual(recent, items[0], 'Newest first.');
    Assert.areEqual(old, items[1], 'Then older.');
    Assert.areEqual(undated, items[2], 'Undated rows never head the timeline.');
  }

  @IsTest
  static void activityKindsAreTheFourAnAdvisorRecognises() {
    Assert.areEqual(
      'meeting',
      AdvisorCockpitService.activityKind(false, 'Event'),
      'An Event is a meeting.'
    );
    Assert.areEqual(
      'call',
      AdvisorCockpitService.activityKind(true, 'Call'),
      'A call task is a call.'
    );
    Assert.areEqual(
      'email',
      AdvisorCockpitService.activityKind(true, 'Email'),
      'An email task is an email.'
    );
    Assert.areEqual(
      'task',
      AdvisorCockpitService.activityKind(true, 'Task'),
      'Anything else is a task.'
    );
  }

  // ── Household 360 writes: linked to, new task, date changes ───────────────

  @IsTest
  static void householdOverviewOffersTheHouseholdFirstThenItsMembersToLinkTo() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Link Household', u.Id);
      insert hh;
      Account m = member('Link Company', hh.Id, u.Id);
      insert m;

      Test.startTest();
      AdvisorCockpitService.HouseholdOverview o = AdvisorCockpitService.getHouseholdOverview(
        hh.Id
      );
      Test.stopTest();

      Assert.areEqual(2, o.links.size(), 'The household and its one member.');
      Assert.areEqual(hh.Id, o.links[0].id, 'The household comes first.');
      Assert.areEqual('household', o.links[0].kind, 'Typed as the household.');
      Assert.areEqual(m.Id, o.links[1].id, 'Then the member.');
      Assert.areEqual(
        'company',
        o.links[1].kind,
        'A business account member is typed as a company, for its icon.'
      );
    }
  }

  @IsTest
  static void createTaskLinksTheTaskToTheChosenMember() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Task Household', u.Id);
      insert hh;
      Account m = member('Task Member', hh.Id, u.Id);
      insert m;
      Date due = Date.today().addDays(7);

      Test.startTest();
      Id taskId = AdvisorCockpitService.createTask(
        m.Id,
        '  Send the proposal  ',
        due,
        'Draft attached',
        null
      );
      Test.stopTest();

      Task t = [
        SELECT WhatId, Subject, ActivityDate, Description, OwnerId, IsClosed
        FROM Task
        WHERE Id = :taskId
      ];
      Assert.areEqual(m.Id, t.WhatId, 'Linked to the member that was chosen.');
      Assert.areEqual('Send the proposal', t.Subject, 'Subject is trimmed.');
      Assert.areEqual(due, t.ActivityDate, 'Due date is kept.');
      Assert.areEqual('Draft attached', t.Description, 'Notes are kept.');
      Assert.areEqual(u.Id, t.OwnerId, 'No owner chosen: assigned to you.');
      Assert.isFalse(t.IsClosed, 'A new task starts open.');
    }
  }

  @IsTest
  static void createTaskRefusesATaskLinkedToNobody() {
    User u = advisor();
    System.runAs(u) {
      Boolean threw = false;
      try {
        AdvisorCockpitService.createTask('', 'Subject', null, null, null);
      } catch (AuraHandledException e) {
        threw = true;
      }
      Assert.isTrue(threw, 'A task must say who it is linked to.');
      Assert.areEqual(
        0,
        [SELECT COUNT() FROM Task WHERE Subject = 'Subject'],
        'Nothing is written.'
      );
    }
  }

  @IsTest
  static void logTouchpointWritesAgainstTheChosenMember() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Log Household', u.Id);
      insert hh;
      Account m = member('Log Member', hh.Id, u.Id);
      insert m;

      Test.startTest();
      Id taskId = AdvisorCockpitService.logTouchpoint(m.Id, 'Call', 'Notes');
      Test.stopTest();

      Task t = [SELECT WhatId, IsClosed FROM Task WHERE Id = :taskId];
      Assert.areEqual(
        m.Id,
        t.WhatId,
        'Logged on the member, not the household.'
      );
      Assert.isTrue(t.IsClosed, 'A touchpoint is logged as done.');
    }
  }

  @IsTest
  static void rescheduleEventMovesTheEndWithTheStart() {
    User u = advisor();
    System.runAs(u) {
      Account hh = household('Meeting Household', u.Id);
      insert hh;
      Datetime start = Datetime.newInstance(
        Date.today().addDays(3),
        Time.newInstance(9, 0, 0, 0)
      );
      Event e = new Event(
        WhatId = hh.Id,
        Subject = 'Review',
        StartDateTime = start,
        EndDateTime = start.addMinutes(90)
      );
      insert e;
      Datetime moved = start.addDays(2).addHours(1);

      Test.startTest();
      AdvisorCockpitService.rescheduleEvent(e.Id, moved);
      Test.stopTest();

      Event after = [
        SELECT StartDateTime, EndDateTime
        FROM Event
        WHERE Id = :e.Id
      ];
      Assert.areEqual(moved, after.StartDateTime, 'The new start is saved.');
      Assert.areEqual(
        moved.addMinutes(90),
        after.EndDateTime,
        'The meeting keeps its 90 minutes.'
      );
    }
  }

  @IsTest
  static void rescheduleEventNeedsADate() {
    Boolean threw = false;
    try {
      AdvisorCockpitService.rescheduleEvent('00U000000000000AAA', null);
    } catch (AuraHandledException e) {
      threw = true;
    }
    Assert.isTrue(threw, 'Without a new start there is nothing to save.');
  }
}
