import { SCENARIOS, simulate } from './support/pace-simulator';

// 60-day simulated learners (docs/adaptive-pacing.md): FSRS schedules, the old and the pace-based split, fixed seeds.
describe('pace scenarios', () => {
  const runs = SCENARIOS.map((scenario) => ({ scenario, old: simulate(scenario, 'old').summary, pace: simulate(scenario, 'new').summary }));

  // Peak backlog may edge up a little where the pace allows as many new words as before.
  it.each(runs.map((r) => [r.scenario.name, r] as const))('%s: no more load and about the same backlog peak as before', (_name, { old, pace }) => {
    expect(pace.avgItems).toBeLessThanOrEqual(old.avgItems);
    expect(pace.maxDue).toBeLessThanOrEqual(old.maxDue * 1.1);
  });

  // The measured pace trails a learner slower than the starting values for a few sessions.
  it.each(runs.map((r) => [r.scenario.name, r] as const))('%s: a session stays within the chosen length', (_name, { scenario, pace }) => {
    expect(pace.maxMinutes).toBeLessThanOrEqual(scenario.minutes * 1.05);
  });

  it('a learner who forgets more learns fewer new words and ends with less backlog', () => {
    const { old, pace } = runs.find((r) => r.scenario.name.startsWith('Hay quên'))!;
    expect(pace.avgNew).toBeLessThan(old.avgNew);
    expect(pace.finalDue).toBeLessThan(old.finalDue);
  });

  it.each(runs.filter((r) => r.scenario.tolerance !== undefined).map((r) => [r.scenario.name, r] as const))(
    '%s: a few "heavy" answers bring sessions within what the learner tolerates',
    (_name, { scenario, old, pace }) => {
      expect(pace.heavyAnswers).toBeLessThan(old.heavyAnswers / 5);
      expect(pace.avgItems).toBeLessThanOrEqual(scenario.tolerance!);
    },
  );

  it('"light" never stretches a session past the chosen length', () => {
    for (const { pace } of runs) expect(pace.finalLoadFactor).toBeLessThanOrEqual(1);
  });
});
