/**
 * Tests for AdvisorCockpitService. Last contact: the member-to-household rollup, the contact split by type, the
 * recency filters, annual review, birthdays and the book counts.
 *
 * Everything runs inside System.runAs for a test advisor, so sharing and scope are
 * exercised rather than assumed. Past activity is read from Task and Event in tests
 * (see AdvisorCockpitActivity); the archive read has its own test class.
 */
@IsTest
private class AdvisorCockpitRecencyTest {
  @TestSetup
  static void makeAdvisors() {
    AdvisorCockpitServiceTestKit.makeAdvisors();
  }

  // ── Recency ───────────────────────────────────────────────────────────────

  @IsTest
  static void recencyIsTheLatestOfTaskAndEventRegardlessOfWhichIsNewer() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account taskNewer = AdvisorCockpitServiceTestKit.household(
        'Task Newer',
        u.Id
      );
      Account eventNewer = AdvisorCockpitServiceTestKit.household(
        'Event Newer',
        u.Id
      );
      insert new List<Account>{ taskNewer, eventNewer };

      insert new List<Task>{
        AdvisorCockpitServiceTestKit.completedTask(
          taskNewer.Id,
          Date.today().addDays(-5)
        ),
        AdvisorCockpitServiceTestKit.completedTask(
          eventNewer.Id,
          Date.today().addDays(-40)
        )
      };
      insert new List<Event>{
        AdvisorCockpitServiceTestKit.pastEvent(
          taskNewer.Id,
          Date.today().addDays(-40)
        ),
        AdvisorCockpitServiceTestKit.pastEvent(
          eventNewer.Id,
          Date.today().addDays(-5)
        )
      };

      Test.startTest();
      Map<Id, AdvisorCockpitService.UnifiedRow> rows = AdvisorCockpitServiceTestKit.households();
      Test.stopTest();

      Assert.areEqual(
        5,
        rows.get(taskNewer.Id).attentionDays,
        'When the Task is newer than the Event, the Task date should win.'
      );
      Assert.areEqual(
        5,
        rows.get(eventNewer.Id).attentionDays,
        'When the Event is newer than the Task, the Event date should win.'
      );
    }
  }

  @IsTest
  static void activityOnAMemberRollsUpToItsHousehold() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Rollup Household',
        u.Id
      );
      insert hh;
      Account m = AdvisorCockpitServiceTestKit.member(
        'Rollup Member',
        hh.Id,
        u.Id
      );
      insert m;
      insert AdvisorCockpitServiceTestKit.completedTask(
        m.Id,
        Date.today().addDays(-10)
      );

      Test.startTest();
      Map<Id, AdvisorCockpitService.UnifiedRow> rows = AdvisorCockpitServiceTestKit.households();
      Test.stopTest();

      Assert.areEqual(
        10,
        rows.get(hh.Id).attentionDays,
        'Activity logged on a member should set the household recency — in this org ' +
        'only 3.7% of households carry activity directly, so this is the main path.'
      );
    }
  }

  @IsTest
  static void activityRollsUpAlongTheAcrEdgeToo() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'ACR Household',
        u.Id
      );
      insert hh;
      Account m = AdvisorCockpitServiceTestKit.acrMember(
        'ACR Member',
        hh.Id,
        u.Id
      );
      insert AdvisorCockpitServiceTestKit.completedTask(
        m.Id,
        Date.today().addDays(-12)
      );

      Test.startTest();
      Map<Id, AdvisorCockpitService.UnifiedRow> rows = AdvisorCockpitServiceTestKit.households();
      Test.stopTest();

      Assert.areEqual(
        12,
        rows.get(hh.Id).attentionDays,
        'The ACR primary-group edge is the FSC-standard path and must roll up too; ' +
        'it carries 43,364 rows in this org against the custom field\'s 43,424.'
      );
    }
  }

  @IsTest
  static void aMemberOfTwoHouseholdsCountsForBoth() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account viaAcr = AdvisorCockpitServiceTestKit.household('Via ACR', u.Id);
      Account viaField = AdvisorCockpitServiceTestKit.household(
        'Via Field',
        u.Id
      );
      insert new List<Account>{ viaAcr, viaField };

      // One member reachable from two different households, one edge each. Collapsing
      // the map to a single entry used to drop one of them to "never contacted".
      Account m = AdvisorCockpitServiceTestKit.acrMember(
        'Shared Member',
        viaAcr.Id,
        u.Id
      );
      m.RelatedHouseholdAccount__c = viaField.Id;
      update m;
      insert AdvisorCockpitServiceTestKit.completedTask(
        m.Id,
        Date.today().addDays(-15)
      );

      Test.startTest();
      Map<Id, AdvisorCockpitService.UnifiedRow> rows = AdvisorCockpitServiceTestKit.households();
      Test.stopTest();

      Assert.areEqual(
        15,
        rows.get(viaAcr.Id).attentionDays,
        'The household reached by the ACR edge must keep the member activity.'
      );
      Assert.areEqual(
        15,
        rows.get(viaField.Id).attentionDays,
        'The household reached by the custom-field edge must keep it as well — neither ' +
        'edge may silently win and strand the other household as never contacted.'
      );
    }
  }

  @IsTest
  static void aHouseholdKeepsItsOwnActivityEvenWhenItIsAlsoAMember() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account parent = AdvisorCockpitServiceTestKit.household(
        'Parent Household',
        u.Id
      );
      insert parent;
      Account child = AdvisorCockpitServiceTestKit.household(
        'Child Household',
        u.Id
      );
      // RelatedHouseholdAccount__c is free text with no referential integrity, so a
      // household pointing at another household is possible. Its own activity must
      // still count for itself.
      child.RelatedHouseholdAccount__c = parent.Id;
      insert child;
      insert AdvisorCockpitServiceTestKit.completedTask(
        child.Id,
        Date.today().addDays(-20)
      );

      Test.startTest();
      Map<Id, AdvisorCockpitService.UnifiedRow> rows = AdvisorCockpitServiceTestKit.households();
      Test.stopTest();

      Assert.areEqual(
        20,
        rows.get(child.Id).attentionDays,
        'Self-attribution must win: a household that also looks like a member must not ' +
        'hand its own activity away and read as never contacted.'
      );
      Assert.areEqual(
        20,
        rows.get(parent.Id).attentionDays,
        'And the household it points at still receives it, because the rollup is additive.'
      );
    }
  }

  @IsTest
  static void futureAndOpenActivityAreIgnored() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account future = AdvisorCockpitServiceTestKit.household(
        'Future Booked',
        u.Id
      );
      Account open = AdvisorCockpitServiceTestKit.household('Open Task', u.Id);
      insert new List<Account>{ future, open };

      insert AdvisorCockpitServiceTestKit.completedTask(
        future.Id,
        Date.today().addDays(30)
      );
      insert new Task(
        WhatId = open.Id,
        Subject = 'Todo',
        Status = 'Not Started',
        ActivityDate = Date.today().addDays(-3)
      );

      Test.startTest();
      Map<Id, AdvisorCockpitService.UnifiedRow> rows = AdvisorCockpitServiceTestKit.households();
      Test.stopTest();

      Assert.isNull(
        rows.get(future.Id).attentionDays,
        'A meeting booked in the future must not count as contact already made.'
      );
      Assert.areEqual(
        'never',
        rows.get(future.Id).attentionVariant,
        'A household whose only activity is in the future is still never contacted.'
      );
      Assert.isNull(
        rows.get(open.Id).attentionDays,
        'An open task is not a completed touchpoint, so it must not count as contact.'
      );
    }
  }

  @IsTest
  static void householdsWithNoActivityAreKeptAndRankedWorst() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account quiet = AdvisorCockpitServiceTestKit.household(
        'AAA Never Contacted',
        u.Id
      );
      Account recent = AdvisorCockpitServiceTestKit.household(
        'BBB Recently Contacted',
        u.Id
      );
      insert new List<Account>{ quiet, recent };
      insert AdvisorCockpitServiceTestKit.completedTask(
        recent.Id,
        Date.today().addDays(-2)
      );

      Test.startTest();
      List<AdvisorCockpitService.UnifiedRow> rows = AdvisorCockpitServiceTestKit.householdList();
      Test.stopTest();

      Assert.areEqual(
        2,
        rows.size(),
        'A household with no activity must stay in the list, not be dropped.'
      );
      Assert.areEqual(
        quiet.Id,
        rows[0].id,
        'Never-contacted households rank worst and so come first.'
      );
      Assert.areEqual(
        'never',
        rows[0].attentionVariant,
        'Status should be never for no activity.'
      );
      Assert.areEqual(
        'ok',
        rows[1].attentionVariant,
        'A household contacted two days ago is inside the 60-day threshold.'
      );
    }
  }

  @IsTest
  static void statusThresholdsFollowOverdueAndCriticalDays() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account ok = AdvisorCockpitServiceTestKit.household('Ok', u.Id);
      Account overdue = AdvisorCockpitServiceTestKit.household('Overdue', u.Id);
      Account critical = AdvisorCockpitServiceTestKit.household(
        'Critical',
        u.Id
      );
      insert new List<Account>{ ok, overdue, critical };
      insert new List<Task>{
        AdvisorCockpitServiceTestKit.completedTask(
          ok.Id,
          Date.today().addDays(-10)
        ),
        AdvisorCockpitServiceTestKit.completedTask(
          overdue.Id,
          Date.today().addDays(-70)
        ),
        AdvisorCockpitServiceTestKit.completedTask(
          critical.Id,
          Date.today().addDays(-120)
        )
      };

      Test.startTest();
      Map<Id, AdvisorCockpitService.UnifiedRow> rows = AdvisorCockpitServiceTestKit.households();
      Test.stopTest();

      Assert.areEqual(
        'ok',
        rows.get(ok.Id).attentionVariant,
        '10 days is inside 60.'
      );
      Assert.areEqual(
        'overdue',
        rows.get(overdue.Id).attentionVariant,
        '70 days is past 60 but inside 90.'
      );
      Assert.areEqual(
        'critical',
        rows.get(critical.Id).attentionVariant,
        '120 days is past 90.'
      );
      Assert.areEqual(
        70,
        rows.get(overdue.Id).attentionDays,
        'attentionDays should be the gap between the activity and today.'
      );
    }
  }

  // ── Contact by type, recency filters, annual review, birthdays ───────────

  private static Task emailTask(Id whatId, Date d) {
    Task t = AdvisorCockpitServiceTestKit.completedTask(whatId, d);
    t.Subject = 'Sent proposal';
    t.TaskSubtype = 'Email';
    return t;
  }

  private static AdvisorCockpitService.UnifiedRow householdRow(
    String cohortFilter,
    Id householdId
  ) {
    for (
      AdvisorCockpitService.UnifiedRow r : AdvisorCockpitService.getUnifiedList(
          'mine',
          null,
          'household',
          cohortFilter,
          null
        )
        .rows
    ) {
      if (r.id == householdId) {
        return r;
      }
    }
    return null;
  }

  @IsTest
  static void shouldSplitContactByType_AndIgnorePlainTasks() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household('Split Family', u.Id);
      insert hh;
      Account m = AdvisorCockpitServiceTestKit.member(
        'Kari Split',
        hh.Id,
        u.Id
      );
      insert m;
      insert new List<Task>{
        AdvisorCockpitServiceTestKit.completedTask(
          m.Id,
          Date.today().addDays(-10)
        ),
        emailTask(hh.Id, Date.today().addDays(-40)),
        AdvisorCockpitServiceTestKit.plainTask(hh.Id, Date.today().addDays(-2))
      };
      insert AdvisorCockpitServiceTestKit.pastEvent(
        m.Id,
        Date.today().addDays(-200)
      );

      Test.startTest();
      AdvisorCockpitService.UnifiedRow r = householdRow('', hh.Id);
      Test.stopTest();

      Assert.areEqual(
        10,
        r.attentionDays,
        'The plain task two days ago is work, not contact; the call is the last contact.'
      );
      Assert.areEqual('call', r.lastContactKind, 'Named as a call');
      Assert.areEqual(10, r.lastCallDays, 'Last call, from the member');
      Assert.areEqual(40, r.lastEmailDays, 'Last email, on the household');
      Assert.areEqual(200, r.lastEventDays, 'Last event, from the member');
    }
  }

  @IsTest
  static void shouldCountTypedPlainTaskAsCall() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Typed Call Family',
        u.Id
      );
      insert hh;
      Task t = AdvisorCockpitServiceTestKit.plainTask(
        hh.Id,
        Date.today().addDays(-7)
      );
      t.Type = 'Customer Call';
      insert t;

      Test.startTest();
      AdvisorCockpitService.UnifiedRow r = householdRow('', hh.Id);
      Test.stopTest();

      Assert.areEqual(
        7,
        r.lastCallDays,
        'A task typed Customer Call is a call'
      );
      Assert.areEqual('call', r.lastContactKind, 'And is the last contact');
    }
  }

  @IsTest
  static void shouldFilterCustomersByRecencyAndType() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account fresh = AdvisorCockpitServiceTestKit.household('Fresh', u.Id);
      Account stale = AdvisorCockpitServiceTestKit.household('Stale', u.Id);
      Account never = AdvisorCockpitServiceTestKit.household('Never', u.Id);
      insert new List<Account>{ fresh, stale, never };
      insert new List<Task>{
        AdvisorCockpitServiceTestKit.completedTask(
          fresh.Id,
          Date.today().addDays(-10)
        ),
        AdvisorCockpitServiceTestKit.completedTask(
          stale.Id,
          Date.today().addDays(-200)
        )
      };

      Test.startTest();
      Set<Id> threeMonths = idsOf('nc3m');
      Set<Id> twelveMonths = idsOf('nc12m');
      Set<Id> noEvent = idsOf('nc3m|event');
      AdvisorCockpitService.UnifiedList all = AdvisorCockpitService.getUnifiedList(
        'mine',
        null,
        'household',
        'nc3m',
        null
      );
      Test.stopTest();

      Assert.isFalse(threeMonths.contains(fresh.Id), 'Contacted 10 days ago');
      Assert.isTrue(
        threeMonths.contains(stale.Id),
        'Not contacted in 3 months'
      );
      Assert.isTrue(
        threeMonths.contains(never.Id),
        'Never contacted counts too'
      );
      Assert.isFalse(
        twelveMonths.contains(stale.Id),
        'Contacted inside 12 months'
      );
      Assert.isTrue(twelveMonths.contains(never.Id), 'Never contacted');
      Assert.isTrue(
        noEvent.contains(fresh.Id),
        'Called recently but no event in 3 months'
      );
      Assert.areEqual(
        3,
        all.shown,
        'Shown counts what was loaded, not filtered'
      );
      Map<String, Integer> counts = new Map<String, Integer>();
      for (AdvisorCockpitService.CohortCount c : all.recency) {
        counts.put(c.key, c.count);
      }
      Assert.areEqual(3, counts.get(''), 'All customers');
      Assert.areEqual(2, counts.get('nc3m'), 'Not contacted in 3 months');
      Assert.areEqual(1, counts.get('nc12m'), 'Not contacted in 12 months');
    }
  }

  private static Set<Id> idsOf(String cohortFilter) {
    Set<Id> out = new Set<Id>();
    for (
      AdvisorCockpitService.UnifiedRow r : AdvisorCockpitService.getUnifiedList(
          'mine',
          null,
          'household',
          cohortFilter,
          null
        )
        .rows
    ) {
      out.add((Id) r.id);
    }
    return out;
  }

  @IsTest
  static void shouldAssignNewCohorts_OnTheThreeSixTwelveMonthScale() {
    Assert.areEqual('never', AdvisorCockpitService.cohortFor(null), 'Never');
    Assert.areEqual(
      'recent',
      AdvisorCockpitService.cohortFor(90),
      'In 3 months'
    );
    Assert.areEqual('m3to6', AdvisorCockpitService.cohortFor(91), '3–6 months');
    Assert.areEqual(
      'm6to12',
      AdvisorCockpitService.cohortFor(181),
      '6–12 months'
    );
    Assert.areEqual(
      'over12m',
      AdvisorCockpitService.cohortFor(366),
      'Over a year'
    );
  }

  @IsTest
  static void shouldUseSoonestReviewAcrossHouseholdAndMembers() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Review Family',
        u.Id
      );
      // Closed a year ago plus 60 days: the household's own review expires in ~59 days.
      hh.Doc_Closed_Date__c = Date.today().addDays(60).addYears(-1);
      insert hh;
      Account m = AdvisorCockpitServiceTestKit.member(
        'Kari Review',
        hh.Id,
        u.Id
      );
      // The member's has already run out.
      m.Doc_Closed_Date__c = Date.today().addDays(-5).addYears(-1);
      insert m;

      Test.startTest();
      AdvisorCockpitService.UnifiedRow r = householdRow('', hh.Id);
      AdvisorCockpitService.WorkQueue q = AdvisorCockpitService.getWorkQueue(
        'mine',
        null
      );
      Test.stopTest();

      Assert.isNotNull(r.reviewDays, 'A review is recorded');
      Assert.isTrue(
        r.reviewDays < 0,
        'The member\'s expired review wins: ' + r.reviewDays
      );
      Assert.areEqual('Kari Review', r.reviewSource, 'And says whose it is');
      Boolean listed = false;
      for (AdvisorCockpitService.QueueGroup g : q.groups) {
        for (AdvisorCockpitService.QueueItem i : g.items) {
          if (i.id == hh.Id && i.status == 'review') {
            listed = true;
          }
        }
      }
      Assert.isTrue(listed, 'An expired review joins This week');
    }
  }

  @IsTest
  static void shouldFindNextBirthday_AcrossYearEndAndLeapDay() {
    Date leapling = Date.newInstance(1980, 2, 29);
    Assert.areEqual(
      Date.newInstance(2027, 2, 28),
      AdvisorCockpitService.nextBirthday(
        leapling,
        Date.newInstance(2027, 1, 10)
      ),
      'A 29 February birthday falls on 28 February outside leap years'
    );
    Assert.areEqual(
      Date.newInstance(2028, 2, 29),
      AdvisorCockpitService.nextBirthday(
        leapling,
        Date.newInstance(2028, 1, 10)
      ),
      'And on 29 February in a leap year'
    );
    Assert.areEqual(
      Date.newInstance(2027, 1, 3),
      AdvisorCockpitService.nextBirthday(
        Date.newInstance(1966, 1, 3),
        Date.newInstance(2026, 12, 20)
      ),
      'A January birthday seen from December is next year\'s'
    );
  }

  @IsTest
  static void shouldListUpcomingBirthdays_AndSkipNewYearPlaceholders() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    Id personRt = Schema.SObjectType.Account.getRecordTypeInfosByDeveloperName()
      .get('PersonAccount')
      .getRecordTypeId();
    Date soon = Date.today().addDays(5);
    System.runAs(u) {
      insert new List<Account>{
        new Account(
          RecordTypeId = personRt,
          FirstName = 'Soon',
          LastName = 'Birthday',
          PersonBirthdate = Date.newInstance(1966, soon.month(), soon.day()),
          OwnerId = u.Id
        ),
        new Account(
          RecordTypeId = personRt,
          FirstName = 'Placeholder',
          LastName = 'Birthday',
          PersonBirthdate = Date.newInstance(1970, 1, 1),
          OwnerId = u.Id
        )
      };

      Test.startTest();
      AdvisorCockpitService.Birthdays week = AdvisorCockpitService.getBirthdays(
        'mine',
        null,
        28
      );
      AdvisorCockpitService.Birthdays year = AdvisorCockpitService.getBirthdays(
        'mine',
        null,
        366
      );
      Test.stopTest();

      Assert.areEqual(
        1,
        week.rows.size(),
        'The birthday in five days is listed'
      );
      Assert.areEqual(5, week.rows[0].inDays, 'In five days');
      Assert.areEqual('owner', week.rows[0].relation, 'Marked as owned');
      Assert.areEqual(
        soon.year() - 1966,
        week.rows[0].turningAge,
        'Turning age'
      );
      Assert.areEqual(
        1,
        year.placeholderCount,
        '1 January is counted as a placeholder, not listed'
      );
      for (AdvisorCockpitService.BirthdayRow r : year.rows) {
        Assert.areNotEqual('Placeholder Birthday', r.name, 'Never listed');
      }
    }
  }

  @IsTest
  static void shouldLogMeetingAsEvent_AndEmailAsEmailTask() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Logged Family',
        u.Id
      );
      insert hh;

      Test.startTest();
      Id eventId = AdvisorCockpitService.logTouchpoint(
        hh.Id,
        'Met at the office',
        null,
        'meeting'
      );
      Id emailId = AdvisorCockpitService.logTouchpoint(
        hh.Id,
        'Sent the report',
        null,
        'email'
      );
      Test.stopTest();

      Event e = [SELECT WhatId, EndDateTime FROM Event WHERE Id = :eventId];
      Assert.areEqual(hh.Id, e.WhatId, 'The meeting is on the household');
      Assert.isTrue(e.EndDateTime <= Datetime.now(), 'And already happened');
      Task t = [SELECT TaskSubtype FROM Task WHERE Id = :emailId];
      Assert.areEqual('Email', t.TaskSubtype, 'An email lands as an email');
    }
  }

  @IsTest
  static void shouldCountBookByTypeAndRelation() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      insert new List<Account>{
        AdvisorCockpitServiceTestKit.household('Owned One', u.Id),
        AdvisorCockpitServiceTestKit.household('Owned Two', u.Id)
      };
    }

    Test.startTest();
    AdvisorCockpitService.Kpis k;
    System.runAs(u) {
      k = AdvisorCockpitService.getKpis('team', null);
    }
    Test.stopTest();

    Assert.areEqual(2, k.householdsOwned, 'Two owned households');
    Assert.areEqual(0, k.householdsTeam, 'No team households');
    Assert.areEqual(0, k.personsOwned + k.personsTeam, 'No Person Accounts');
  }

  @IsTest
  static void anAccountTypeMapsToCustomerProspectOrOther() {
    // Pure mapping: no data, so it runs whatever the org's Account automation does.
    System.assertEquals(
      AdvisorCockpitService.SEGMENT_CUSTOMER,
      AdvisorCockpitService.segmentOf('Customer'),
      'Customer is a customer'
    );
    for (
      String prospect : new List<String>{
        'Prospect',
        'Primary Prospect',
        'Related Prospect'
      }
    ) {
      System.assertEquals(
        AdvisorCockpitService.SEGMENT_PROSPECT,
        AdvisorCockpitService.segmentOf(prospect),
        prospect + ' is a prospect'
      );
    }
    for (
      String other : new List<String>{
        'Other',
        'Customer Contact',
        'Terminated agreement',
        'Supplier',
        null
      }
    ) {
      System.assertEquals(
        AdvisorCockpitService.SEGMENT_OTHER,
        AdvisorCockpitService.segmentOf(other),
        String.valueOf(other) + ' is other'
      );
    }
  }
}
