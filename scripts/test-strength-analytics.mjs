import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const repoRoot = path.resolve(import.meta.dirname, "..");
const bust = Date.now();
const load = async (...segments) => {
  const url = pathToFileURL(path.join(repoRoot, ...segments));
  return import(`${url.href}?cacheBust=${bust}`);
};

const { resolveCorosExerciseTargets, resolveExerciseTargets, MUSCLES } = await load(
  "src",
  "strength",
  "muscles.ts"
);
const {
  buildStrengthAnalytics,
  buildWeekSeries,
  estimateOneRepMax,
  formatVolumeKg,
  formatWeightKg,
  pendingNotice,
  weekKeyOf
} = await load(
  "src",
  "strength",
  "strengthAnalytics.ts"
);

// ---- Muscle resolution ----

const shareOf = (name, muscle) =>
  resolveExerciseTargets(name).activations.find((a) => a.muscle === muscle)?.share ?? 0;

// A compound press credits the prime mover most and the assistance partially.
assert.ok(shareOf("Bench Press", "chest") > shareOf("Bench Press", "triceps"));
assert.ok(shareOf("Bench Press", "triceps") > 0);
assert.equal(shareOf("Bench Press", "quads"), 0);

// Activations always sum to 1 so a set is never double-counted.
for (const name of ["Squats", "Deadlifts", "Pull Ups", "Planks", "Two Arm Kettlebell Swings"]) {
  const total = resolveExerciseTargets(name).activations.reduce((sum, a) => sum + a.share, 0);
  assert.ok(Math.abs(total - 1) < 1e-9, `${name} activations should sum to 1`);
}

// Exceptions must beat the broader rules that would otherwise swallow them.
assert.ok(shareOf("Plank Row", "lats") > 0, "Plank Row is a back exercise");
assert.ok(shareOf("Pike Push Up", "shoulders") > shareOf("Pike Push Up", "chest"));
assert.ok(shareOf("Close Grip Bench Press", "triceps") > shareOf("Close Grip Bench Press", "chest"));
assert.ok(shareOf("Behind The Neck Pulldowns", "lats") > 0, "not a neck exercise");
assert.ok(shareOf("Lying Leg Curls", "hamstrings") === 1, "leg curl is not a biceps curl");
assert.ok(shareOf("Inverse Nordic Curl", "quads") === 1);

// Body regions from unstructured sessions resolve too.
assert.ok(shareOf("Legs & Hips", "quads") > 0);
assert.ok(shareOf("Arms", "biceps") > 0 && shareOf("Arms", "triceps") > 0);

// COROS S4208 means only "Full Body"; it cannot support specific attribution.
const genericCorosTargets = resolveCorosExerciseTargets("S4208", "Full Body");
assert.equal(genericCorosTargets.generic, true);
assert.equal(genericCorosTargets.activations.length, 0);
assert.equal(shareOf("Full Body", "quads"), 0);

// Recovery work carries no training credit.
for (const name of ["Quadriceps Stretch", "Foam Rolling Quads", "Warm Up", "Rest"]) {
  const targets = resolveExerciseTargets(name);
  assert.equal(targets.mobility, true, `${name} should be mobility`);
  assert.equal(targets.activations.length, 0);
}

// ---- Epley estimate ----

assert.equal(estimateOneRepMax(100, 1), 100);
assert.ok(Math.abs(estimateOneRepMax(100, 10) - 133.33) < 0.01);
assert.equal(estimateOneRepMax(0, 10), 0, "bodyweight sets have no 1RM estimate");
assert.equal(estimateOneRepMax(100, 40), 0, "rep counts outside the usable range are ignored");
assert.equal(formatWeightKg(10, "metric"), "10 kg");
assert.equal(formatWeightKg(10, "imperial"), "22.0 lb");
assert.equal(formatVolumeKg(1_000, "metric"), "1.0 tonnes");
assert.equal(formatVolumeKg(1_000, "imperial"), "2,205 lb");

// ---- Aggregation ----

const DAY = 86400;
const now = Math.floor(Date.now() / 1000);

const session = (activityId, startTime, exercises) => ({
  activityId,
  sportType: 402,
  name: "Gym",
  startTime,
  duration: 3600,
  trainingLoad: 40,
  detail: {
    summary: {
      sets: exercises.reduce((n, e) => n + e.entries.length, 0),
      totalReps: 0,
      totalWeightKg: 0,
      exercises: exercises.length,
      calories: 300,
      durationSec: 3600
    },
    exercises
  }
});

const exercise = (nameKey, entries) => ({
  nameKey,
  sets: entries.length,
  totalReps: entries.reduce((n, e) => n + e.reps, 0),
  entries: entries.map((entry) => ({ restSec: 90, calories: 8, workSec: 40, ...entry }))
});

const sessions = [
  // T1041 = Bench Press, T1061 = Squats
  session("a", now - 3 * DAY, [
    exercise("T1041", [
      { reps: 10, weightKg: 60 },
      { reps: 8, weightKg: 70 },
      { reps: 6, weightKg: 80 }
    ]),
    exercise("T1061", [
      { reps: 10, weightKg: 100 },
      { reps: 10, weightKg: 100 }
    ])
  ]),
  session("b", now - 17 * DAY, [
    exercise("T1041", [
      { reps: 10, weightKg: 50 },
      { reps: 8, weightKg: 60 }
    ]),
    // T1010 = Planks (bodyweight, no volume load)
    exercise("T1010", [{ reps: 1, weightKg: 0, workSec: 60 }])
  ])
];

const analytics = buildStrengthAnalytics(sessions, 90);

assert.equal(analytics.summary.sessions, 2);
assert.equal(analytics.summary.sets, 8);
assert.equal(analytics.attributedSets, 8);
assert.equal(analytics.genericSets, 0);

// Volume load is Σ reps × weight across every set.
const expectedVolume = 10 * 60 + 8 * 70 + 6 * 80 + 2 * 10 * 100 + 10 * 50 + 8 * 60;
assert.equal(Math.round(analytics.summary.volumeKg), expectedVolume);

assert.equal(analytics.summary.heaviestLift?.name, "Squats");
assert.equal(analytics.summary.heaviestLift?.weightKg, 100);
assert.equal(analytics.summary.bestE1rm?.name, "Squats");

// Chest leads the bench work; quads lead the squats; nothing lands on the neck.
const chest = analytics.muscleById.chest;
const quads = analytics.muscleById.quads;
assert.ok(chest.sets > 0 && quads.sets > 0);
assert.equal(analytics.muscleById.neck.sets, 0);
assert.equal(analytics.muscleById.neck.lastTrained, undefined);

// Unknown custom names fall back to Hevy's exercise-template muscle metadata.
const providerFallback = buildStrengthAnalytics(
  [
    session("hevy-custom", now, [
      {
        ...exercise("Uncatalogued Lever Movement", [{ reps: 10, weightKg: 40 }]),
        primaryMuscleGroup: "quadriceps",
        secondaryMuscleGroups: ["glutes"]
      }
    ])
  ],
  30
);
assert.ok(providerFallback.muscleById.quads.sets > 0);
assert.ok(providerFallback.muscleById.glutes.sets > 0);

// A provider that explicitly supplies full-body metadata can still attribute it;
// only COROS's S4208 placeholder is confidence-gated.
const providerFullBody = buildStrengthAnalytics(
  [
    session("provider-full-body", now, [
      {
        ...exercise("Full Body", [{ reps: 10, weightKg: 20 }]),
        primaryMuscleGroup: "full_body"
      }
    ])
  ],
  30
);
assert.equal(providerFullBody.genericSets, 0);
assert.equal(providerFullBody.attributedSets, 1);
assert.ok(providerFullBody.muscleById.quads.sets > 0);

// Generic COROS sessions remain in workout totals without colouring the body.
const genericCoros = buildStrengthAnalytics(
  [
    session("coros-generic", now, [
      exercise("S4208", [
        { reps: 12, weightKg: 0 },
        { reps: 10, weightKg: 0 },
        { reps: 8, weightKg: 0 }
      ])
    ])
  ],
  30
);
assert.equal(genericCoros.summary.sets, 3);
assert.equal(genericCoros.genericSets, 3);
assert.equal(genericCoros.attributedSets, 0);
assert.equal(
  genericCoros.muscles.reduce((sum, stat) => sum + stat.sets, 0),
  0
);
assert.equal(genericCoros.muscleById.quads.lastTrained, undefined);

// Credited sets never exceed the sets actually performed.
const creditedSets = analytics.muscles.reduce((sum, stat) => sum + stat.sets, 0);
assert.ok(creditedSets <= analytics.summary.sets + 1e-9);

// The plank is the only thing hitting the obliques and it carries no load, so
// they accrue sets and time but no volume.
assert.ok(analytics.muscleById.obliques.sets > 0);
assert.equal(analytics.muscleById.obliques.volumeKg, 0);
assert.ok(analytics.muscleById.obliques.workSec > 0);

// Every muscle appears exactly once, zero-filled.
assert.equal(analytics.muscles.length, MUSCLES.length);

// Bench press progressed 50→80 kg top set across the two sessions.
const bench = analytics.exercises.find((e) => e.name === "Bench Press");
assert.ok(bench, "bench press should be tracked");
assert.equal(bench.sessions, 2);
assert.equal(bench.bestWeightKg, 80);
assert.ok(bench.e1rmTrendKg > 0, "e1RM should trend up from the older session");
assert.deepEqual(
  bench.history.map((point) => point.topWeightKg),
  [60, 80],
  "history is chronological"
);

// Weeks are bucketed and ordered oldest first.
assert.ok(analytics.weeks.length >= 2);
assert.ok(analytics.weeks[0].weekStart < analytics.weeks[analytics.weeks.length - 1].weekStart);

// Push/pull/legs/core shares are populated from the credited sets.
assert.ok(analytics.balance.push > 0 && analytics.balance.legs > 0);

// ---- Weekly series across clock changes ----
// Run under TZ=Europe/Athens and TZ=America/New_York too (see package.json): a
// calendar week is 169 hours when the clocks go back and 167 when they go
// forward. Dates are built in local time so the checks hold in any zone.

const localSec = (year, monthIndex, day, hour, minute = 0) =>
  Math.floor(new Date(year, monthIndex, day, hour, minute).getTime() / 1000);

const assertWholeWeeks = (series, label) => {
  for (const [index, point] of series.entries()) {
    const monday = new Date(point.weekStart * 1000);
    assert.equal(monday.getDay(), 1, `${label}: ${point.key} starts on a Monday`);
    assert.equal(point.key, weekKeyOf(point.weekStart * 1000), `${label}: ${point.key} is its own week`);
    if (index > 0) {
      const previous = new Date(series[index - 1].weekStart * 1000);
      previous.setDate(previous.getDate() + 7);
      assert.equal(weekKeyOf(previous.getTime()), point.key, `${label}: weeks follow each other`);
    }
  }
};

{
  // Europe and the US go back an hour on 25 Oct and 1 Nov 2026.
  const autumn = [
    session("before", localSec(2026, 9, 20, 18), [exercise("T1061", [{ reps: 5, weightKg: 100 }])]),
    session("after", localSec(2026, 10, 25, 18), [exercise("T1061", [{ reps: 5, weightKg: 100 }, { reps: 5, weightKg: 100 }])]),
    // Late on a Sunday: the last hour of a 169-hour week.
    session("sunday-late", localSec(2026, 10, 29, 23, 30), [exercise("T1041", [{ reps: 8, weightKg: 60 }])])
  ];
  const autumnNow = new Date(2026, 10, 29, 23, 45).getTime();
  const autumnAnalytics = buildStrengthAnalytics(autumn, 90);
  const autumnSeries = buildWeekSeries(autumnAnalytics.weeks, 90, autumnNow);
  assertWholeWeeks(autumnSeries, "autumn");
  assert.equal(autumnSeries.at(-1).key, "20261123", "the series ends on the current week");
  assert.equal(autumnSeries.reduce((n, point) => n + point.sets, 0), 4, "every set lands in a week");
  assert.equal(autumnSeries.reduce((n, point) => n + point.sessions, 0), 3, "every session lands in a week");
  assert.deepEqual(
    autumnSeries.filter((point) => point.sessions > 0).map((point) => [point.key, point.sessions, point.sets]),
    [["20261019", 1, 1], ["20261123", 2, 3]]
  );
  // A muscle's weekly sets use the same weeks.
  assert.deepEqual(
    autumnAnalytics.muscleById.quads.weekly.map((point) => point.key),
    autumnAnalytics.weeks.map((week) => week.key)
  );
}

{
  // Europe and the US go forward an hour on 28 and 14 Mar 2027.
  const spring = [
    session("march", localSec(2027, 2, 10, 7), [exercise("T1061", [{ reps: 5, weightKg: 100 }])]),
    session("april", localSec(2027, 3, 5, 0, 30), [exercise("T1061", [{ reps: 5, weightKg: 100 }])])
  ];
  const springSeries = buildWeekSeries(buildStrengthAnalytics(spring, 60).weeks, 60, new Date(2027, 3, 5, 9).getTime());
  assertWholeWeeks(springSeries, "spring");
  assert.equal(springSeries.at(-1).key, "20270405");
  assert.equal(springSeries.reduce((n, point) => n + point.sessions, 0), 2, "every session lands in a week");
}

{
  // Sessions load from midnight `days` days ago (windowStartEpochSeconds in
  // electron/strengthHistoryService.ts). One on that first day is in the chart
  // whatever the weekday, also when the day is a Sunday.
  for (const days of [30, 90, 180, 365]) {
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const now = new Date(2026, 10, 23 + weekday, 12);
      const first = new Date(now);
      first.setHours(0, 0, 0, 0);
      first.setDate(first.getDate() - days);
      const label = `${days} days from ${now.toDateString()}`;
      const sessions = [first, now].map((date, index) =>
        session(`edge-${index}`, Math.floor(date.getTime() / 1000), [exercise("T1061", [{ reps: 5, weightKg: 100 }])])
      );
      const series = buildWeekSeries(buildStrengthAnalytics(sessions, days).weeks, days, now.getTime());
      assertWholeWeeks(series, label);
      assert.equal(series[0].key, weekKeyOf(first.getTime()), `${label}: starts in the first day's week`);
      assert.equal(series.reduce((n, point) => n + point.sessions, 0), 2, `${label}: every session lands in a week`);
    }
  }
}

// An empty history must not throw or divide by zero.
const emptyAnalytics = buildStrengthAnalytics([], 90);
assert.equal(emptyAnalytics.summary.sessions, 0);
assert.equal(emptyAnalytics.summary.avgSessionVolumeKg, 0);
assert.equal(emptyAnalytics.muscleMax.sets, 0);
assert.equal(emptyAnalytics.muscles.length, MUSCLES.length);

// ---- Pending notice ----

assert.equal(pendingNotice({ coros: 0, strava: 0 }), null);
assert.equal(pendingNotice({ coros: 1, strava: 0 }), "Reading 1 more session from COROS. The map fills in as it arrives.");
assert.equal(pendingNotice({ coros: 3, strava: 0 }), "Reading 3 more sessions from COROS. The map fills in as they arrive.");
assert.equal(pendingNotice({ coros: 0, strava: 1 }), "Reading notes for 1 more session from Strava.");
assert.equal(pendingNotice({ coros: 0, strava: 4 }), "Reading notes for 4 more sessions from Strava.");
assert.equal(pendingNotice({ coros: 1, strava: 1 }), "Reading 2 more sessions from COROS and Strava. The map fills in as they arrive.");
assert.equal(pendingNotice({ coros: 1_234, strava: 0 }), "Reading 1,234 more sessions from COROS. The map fills in as they arrive.");

console.log("strength-analytics tests passed");
