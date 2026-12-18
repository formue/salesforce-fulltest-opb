/**
 * Tests for AdvisorCockpitService. The focus list and the side panel for every record type.
 *
 * Everything runs inside System.runAs for a test advisor, so sharing and scope are
 * exercised rather than assumed. Past activity is read from Task and Event in tests
 * (see AdvisorCockpitActivity); the archive read has its own test class.
 */
@IsTest
private class AdvisorCockpitDetailTest {
  @TestSetup
  static void makeAdvisors() {
    AdvisorCockpitServiceTestKit.makeAdvisors();
  }

  // ── Focus list and record detail ──────────────────────────────────────────

  @IsTest
  static void unifiedListReportsEveryTypesCountWhateverIsFiltered() {
    User u = AdvisorCockpitServiceTestKit.advisor();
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
    User u = AdvisorCockpitServiceTestKit.advisor();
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
  static void householdDetailCarriesMembersAndEverySection() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Detail Household',
        u.Id
      );
      insert hh;
      // A primary-group member, so the Members section has a person to show.
      Account m = AdvisorCockpitServiceTestKit.acrMember(
        'Detail Member',
        hh.Id,
        u.Id
      );
      insert AdvisorCockpitServiceTestKit.completedTask(
        m.Id,
        Date.today().addDays(-30)
      );
      // No household-linked deal: FSC's own OpportunityTrigger blanks
      // FinServ__Household__c on insert and on update inside a test, so the rows of the
      // Open opportunities section can't be set up here. Real deals keep the link
      // (2,766 open ones in fulltest); the section itself is still checked below.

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

      Map<String, AdvisorCockpitService.DetailSection> byTitle = sectionsByTitle(
        d
      );
      Assert.isFalse(
        byTitle.get('Members and accounts').rows.isEmpty(),
        'The primary-group member is listed.'
      );
      Assert.isTrue(
        byTitle.containsKey('Open opportunities'),
        'The opportunities section is always built, even when empty.'
      );
    }
  }

  @IsTest
  static void aHouseholdWithNothingLinkedStillRendersEverySection() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Bare Household',
        u.Id
      );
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
        byTitle.containsKey('Members and accounts'),
        'The Members section must exist even with no members.'
      );
      Assert.isTrue(
        byTitle.get('Members and accounts').rows.isEmpty(),
        'And it must simply be empty.'
      );
      Assert.isNotNull(
        byTitle.get('Members and accounts').emptyText,
        'An empty section has to say why it is empty.'
      );
    }
  }

  @IsTest
  static void mandateDetailBuildsAFunnelCoveringEveryOpenStage() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Funnel Household',
        u.Id
      );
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
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Odd Stage Household',
        u.Id
      );
      insert hh;
      // Whatever the first picklist value is, the funnel must not drop a stage it does
      // not recognise — that is how 525 mandates would have shown no current step.
      Opportunity o = new Opportunity(
        Name = 'Odd Mandate',
        StageName = 'Closed Lost',
        CloseDate = Date.today().addDays(5),
        // The org rejects a new opportunity without an Amount.
        Amount = 1000,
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
    User u = AdvisorCockpitServiceTestKit.advisor();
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
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Doomed Household',
        u.Id
      );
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
    System.runAs(AdvisorCockpitServiceTestKit.advisor()) {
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

  // ── Account panels ────────────────────────────────────────────────────────

  @IsTest
  static void aBusinessAccountShowsItsProfileAndCollapsesWhatIsMissing() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      // A real business account: the IndustriesBusiness record type, as every business
      // account in the org has. It has no activity, so the panel must skip its
      // ActivityHistories read (see AdvisorCockpitService.withActivity); running that
      // read on an account with no activity crashes the platform in test context.
      Account biz = new Account(
        Name = 'Eskilsson Invest AB',
        RecordTypeId = Schema.SObjectType.Account.getRecordTypeInfosByDeveloperName()
          .get('IndustriesBusiness')
          .getRecordTypeId(),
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
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Wealthy Household',
        u.Id
      );
      insert hh;
      // A real person account. Without the record type the org's automation copies
      // Phone into the person-only mobile field and the insert is rejected.
      Account person = new Account(
        FirstName = 'Member',
        LastName = 'Person',
        RecordTypeId = AdvisorCockpitServiceTestKit.accountRecordTypeId(
          AdvisorCockpitServiceTestKit.PERSON_RT
        ),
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
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Rollup Household',
        u.Id
      );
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
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Test.startTest();
      AdvisorCockpitService.Kpis k = AdvisorCockpitService.getKpis(
        'mine',
        null
      );
      List<AdvisorCockpitService.UnifiedRow> rows = AdvisorCockpitServiceTestKit.householdList();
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
      Assert.isTrue(rows.isEmpty(), 'The list should be empty, not null.');
    }
  }

  @IsTest
  static void aTaskOpensInThePanelWithItsTypedFieldsAndLinks() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Task Household',
        u.Id
      );
      insert hh;
      Task t = new Task(
        WhatId = hh.Id,
        Subject = 'Send the proposal',
        Status = 'Not Started',
        Priority = 'High',
        ActivityDate = Date.today().addDays(-3),
        Description = 'Include the fee schedule.',
        OwnerId = u.Id
      );
      insert t;

      Test.startTest();
      AdvisorCockpitService.RecordDetail d = AdvisorCockpitService.getRecordDetail(
        AdvisorCockpitService.TYPE_TASK,
        t.Id
      );
      Test.stopTest();

      Assert.areEqual(
        'Send the proposal',
        d.name,
        'The header is the subject.'
      );
      Assert.areEqual(
        'Task Household',
        d.subtitle,
        'The subtitle names what the task is related to.'
      );
      Assert.areEqual(
        'critical',
        d.statusVariant,
        'A task past its due date is flagged.'
      );
      Assert.areEqual(
        Date.today().addDays(-3),
        d.task.dueDate,
        'The edit form gets the due date as a typed field.'
      );
      Assert.areEqual(u.Id, d.task.ownerId, 'And the assignee as an Id.');

      Map<String, AdvisorCockpitService.DetailSection> byTitle = sectionsByTitle(
        d
      );
      Assert.areEqual(
        1,
        byTitle.get('Notes').rows.size(),
        'The description shows as a note.'
      );
      Assert.areEqual(
        hh.Id,
        byTitle.get('Related to').rows[0].id,
        'The related record is one click away.'
      );
    }
  }

  @IsTest
  static void showAllPagesOpenTasksAndIgnoresSectionsWithNoDeeperSet() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Paged Household',
        u.Id
      );
      insert hh;
      insert new List<Task>{
        new Task(
          WhatId = hh.Id,
          Subject = 'Overdue one',
          Status = 'Not Started',
          ActivityDate = Date.today().addDays(-5),
          OwnerId = u.Id
        ),
        new Task(
          WhatId = hh.Id,
          Subject = 'Upcoming one',
          Status = 'Not Started',
          ActivityDate = Date.today().addDays(5),
          OwnerId = u.Id
        )
      };

      Test.startTest();
      AdvisorCockpitService.DetailSection first = AdvisorCockpitService.getSectionRows(
        'household',
        hh.Id,
        'tasks',
        0,
        1
      );
      AdvisorCockpitService.DetailSection second = AdvisorCockpitService.getSectionRows(
        'household',
        hh.Id,
        'tasks',
        1,
        1
      );
      AdvisorCockpitService.DetailSection assets = AdvisorCockpitService.getSectionRows(
        'household',
        hh.Id,
        'assets',
        null,
        null
      );
      AdvisorCockpitService.DetailSection members = AdvisorCockpitService.getSectionRows(
        'household',
        hh.Id,
        'members',
        0,
        10
      );
      AdvisorCockpitService.DetailSection blank = AdvisorCockpitService.getSectionRows(
        'household',
        null,
        'tasks',
        0,
        10
      );
      Test.stopTest();

      Assert.areEqual(2, first.total, 'The total counts every open task.');
      Assert.areEqual(
        1,
        first.rows.size(),
        'A page holds only what was asked for.'
      );
      Assert.areEqual(
        'Overdue one',
        first.rows[0].title,
        'The most urgent task comes first.'
      );
      Assert.areEqual(
        'critical',
        first.rows[0].chipVariant,
        'An overdue task is flagged.'
      );
      Assert.areEqual(
        'Upcoming one',
        second.rows[0].title,
        'The offset moves to the next page.'
      );
      Assert.areEqual(
        'ok',
        second.rows[0].chipVariant,
        'A future task is not.'
      );
      Assert.isTrue(
        assets.rows.isEmpty(),
        'A household with no assets pages to an empty section, not an error.'
      );
      Assert.isNull(members, 'Members has no deeper set to fetch.');
      Assert.isNull(blank, 'A missing record Id returns nothing.');
    }
  }
}
