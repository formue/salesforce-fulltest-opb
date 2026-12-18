/**
 * Tests for AdvisorCockpitService.getPipeline: open opportunities grouped into stage
 * columns, in the org's stage order, with counts and amounts per column, inside the
 * advisor's scope.
 *
 * Runs as a Standard User advisor with the cockpit permission set, so sharing and
 * USER_MODE are exercised. Stages are read from the org, never hard-coded.
 */
@IsTest
private class AdvisorCockpitPipelineTest {
  private static final String ALIAS_A = 'cppA';
  private static final String ALIAS_B = 'cppB';
  private static final Integer BULK_SIZE = 251;

  @TestSetup
  static void makeAdvisors() {
    AdvisorCockpitTestFactory.insertAdvisors(
      new List<String>{ ALIAS_A, ALIAS_B }
    );
    AdvisorCockpitTestFactory.insertDataLoader();
  }

  private static User loader() {
    return AdvisorCockpitTestFactory.dataLoader();
  }

  private static User advisorA() {
    return AdvisorCockpitTestFactory.advisorByAlias(ALIAS_A);
  }

  private static User advisorB() {
    return AdvisorCockpitTestFactory.advisorByAlias(ALIAS_B);
  }

  /** The first two open stages in the org's order. */
  private static List<OpportunityStage> openStages() {
    return [
      SELECT ApiName, SortOrder
      FROM OpportunityStage
      WHERE IsActive = TRUE AND IsClosed = FALSE
      ORDER BY SortOrder
      LIMIT 2
    ];
  }

  private static Opportunity opp(
    String name,
    Id accountId,
    Id ownerId,
    String stage,
    Decimal amount
  ) {
    Opportunity o = AdvisorCockpitTestFactory.openOpportunity(
      name,
      accountId,
      ownerId
    );
    o.StageName = stage;
    o.Amount = amount;
    return o;
  }

  @IsTest
  static void shouldGroupByStageInOrgOrder_WhenAdvisorOwnsDeals() {
    List<OpportunityStage> stages = openStages();
    Account client = new Account(Name = 'Client', OwnerId = advisorA().Id);
    System.runAs(loader()) {
      insert client;
      insert new List<Opportunity>{
        opp('Later stage', client.Id, advisorA().Id, stages[1].ApiName, 300),
        opp('Early big', client.Id, advisorA().Id, stages[0].ApiName, 200),
        opp('Early small', client.Id, advisorA().Id, stages[0].ApiName, 100)
      };
    }

    AdvisorCockpitService.PipelineData p;
    System.runAs(advisorA()) {
      Test.startTest();
      p = AdvisorCockpitService.getPipeline('mine', null);
      Test.stopTest();
    }

    Assert.areEqual(2, p.stages.size(), 'One column per stage with deals');
    Assert.areEqual(stages[0].ApiName, p.stages[0].key, 'Org order first');
    Assert.areEqual(2, p.stages[0].count, 'Two deals in the first stage');
    Assert.areEqual(300, p.stages[0].amount, 'Column total is summed');
    Assert.areEqual(
      'Early big',
      p.stages[0].cards[0].name,
      'Biggest deal tops the column'
    );
    Assert.areEqual(3, p.total, 'Total counts every open deal');
    Assert.areEqual(3, p.shown, 'All deals loaded under the cap');
  }

  @IsTest
  static void shouldWeightAmountsByProbability_WhenDealsHaveAProbability() {
    List<OpportunityStage> stages = openStages();
    Account client = new Account(Name = 'Client', OwnerId = advisorA().Id);
    System.runAs(loader()) {
      insert client;
    }
    Opportunity a = opp(
      'Half',
      client.Id,
      advisorA().Id,
      stages[0].ApiName,
      1000
    );
    a.Probability = 50;
    Opportunity b = opp(
      'Tenth',
      client.Id,
      advisorA().Id,
      stages[0].ApiName,
      500
    );
    b.Probability = 10;
    System.runAs(loader()) {
      insert new List<Opportunity>{ a, b };
    }

    AdvisorCockpitService.PipelineData p;
    System.runAs(advisorA()) {
      Test.startTest();
      p = AdvisorCockpitService.getPipeline('mine', null);
      Test.stopTest();
    }

    // 1000 × 50% + 500 × 10% = 550.
    Assert.areEqual(550, p.stages[0].weightedAmount, 'Stage is weighted');
    Assert.areEqual(550, p.weightedAmount, 'Total is weighted');
    Assert.areEqual(1500, p.totalAmount, 'Unweighted total stays the sum');
  }

  @IsTest
  static void shouldReturnNoColumns_WhenAdvisorHasNoDeals() {
    AdvisorCockpitService.PipelineData p;
    System.runAs(advisorA()) {
      Test.startTest();
      p = AdvisorCockpitService.getPipeline('mine', null);
      Test.stopTest();
    }
    Assert.isTrue(p.stages.isEmpty(), 'No stage columns without deals');
    Assert.areEqual(0, p.total, 'Zero total');
  }

  @IsTest
  static void shouldTagTeamDeal_WhenScopeIsTeamOnly() {
    List<OpportunityStage> stages = openStages();
    Account client = new Account(Name = 'Client', OwnerId = advisorB().Id);
    System.runAs(loader()) {
      insert client;
    }
    Opportunity theirs = opp(
      'Teammate deal',
      client.Id,
      advisorB().Id,
      stages[0].ApiName,
      500
    );
    System.runAs(loader()) {
      insert theirs;
      insert AdvisorCockpitTestFactory.opportunityTeamRow(
        theirs.Id,
        advisorA().Id,
        AdvisorCockpitTestFactory.TEAM_ROLE
      );
    }

    AdvisorCockpitService.PipelineData p;
    System.runAs(advisorA()) {
      Test.startTest();
      p = AdvisorCockpitService.getPipeline('teamonly', null);
      Test.stopTest();
    }
    Assert.areEqual(1, p.total, 'Only the team deal is in team-only');
    Assert.areEqual(
      AdvisorCockpitScope.REL_TEAM,
      p.stages[0].cards[0].relation,
      'The card is tagged as team'
    );
  }

  @IsTest
  static void shouldLoadEveryDeal_WhenBookIsLarge() {
    List<OpportunityStage> stages = openStages();
    Id advisorId = advisorA().Id;
    Account client = new Account(Name = 'Client', OwnerId = advisorId);
    System.runAs(loader()) {
      insert client;
    }
    List<Opportunity> deals = new List<Opportunity>();
    for (Integer i = 0; i < BULK_SIZE; i++) {
      // From 1, not 0: the org requires an Amount on a new opportunity.
      deals.add(
        opp('Deal ' + i, client.Id, advisorId, stages[0].ApiName, i + 1)
      );
    }
    System.runAs(loader()) {
      insert deals;
    }

    AdvisorCockpitService.PipelineData p;
    System.runAs(advisorA()) {
      Test.startTest();
      p = AdvisorCockpitService.getPipeline('mine', null);
      Test.stopTest();
    }
    Assert.areEqual(BULK_SIZE, p.shown, 'Every deal under the cap is loaded');
    Assert.areEqual(BULK_SIZE, p.stages[0].count, 'All in one column');
  }
}
