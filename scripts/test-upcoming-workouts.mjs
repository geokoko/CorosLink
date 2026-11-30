import assert from "node:assert/strict";
import { buildPlanPreview, buildWorkoutPayload } from "../dist-electron/corosWorkoutBuilder.js";
import { parseUpcomingWorkouts } from "../dist-electron/trainingHubService.js";

const fixture = {
  entities: [
    {
      happenDay: 20260627,
      planProgramId: "101",
      sortNo: 1,
      status: 1
    },
    {
      happenDay: 20260628,
      planProgramId: "102",
      sortNo: 1,
      status: 1
    },
    {
      happenDay: 20260629,
      planProgramId: "103",
      sortNo: 1,
      status: 1
    },
    {
      happenDay: 20260630,
      planProgramId: "104",
      sortNo: 1,
      status: 1
    },
    {
      happenDay: 20260704,
      planProgramId: "105",
      sortNo: 1,
      status: 1
    }
  ],
  programs: [
    {
      id: "p101",
      idInPlan: 101,
      name: "Rolling 400s",
      exerciseNum: 13,
      trainingLoad: 94,
      distance: 0
    },
    {
      id: "p102",
      idInPlan: 102,
      name: "Canada Day road race",
      exerciseNum: 1,
      trainingLoad: 167,
      distance: 500000
    },
    {
      id: "p103",
      idInPlan: 103,
      name: "Taper 400s",
      exerciseNum: 15,
      trainingLoad: 83,
      distance: 0
    },
    {
      id: "p104",
      idInPlan: 104,
      name: "7km Easy Run",
      exerciseNum: 1,
      distance: 700000
    },
    {
      id: "p105",
      idInPlan: 105,
      name: "7.5km Long Run",
      exerciseNum: 1,
      distance: 750000
    }
  ]
};

const workoutsToday = parseUpcomingWorkouts(fixture, "20260627");

assert.equal(workoutsToday.length, 5);
assert.equal(workoutsToday[0]?.name, "Rolling 400s");

const workoutsTomorrow = parseUpcomingWorkouts(fixture, "20260628");

assert.equal(workoutsTomorrow.length, 4);
assert.equal(workoutsTomorrow[0]?.name, "Canada Day road race");
assert.equal(
  workoutsTomorrow.some((workout) => workout.name === "Rolling 400s"),
  false
);

const workouts = workoutsToday;
assert.equal(workouts[0]?.name, "Rolling 400s");
assert.equal(workouts[0]?.volume, "13 set(s)");
assert.equal(workouts[0]?.trainingLoad, 94);
assert.equal(workouts[1]?.volume, "5.00km");
assert.equal(workouts[1]?.trainingLoad, 167);
assert.equal(workouts[2]?.volume, "15 set(s)");
assert.equal(workouts[3]?.volume, "7.00km");
assert.equal(workouts[3]?.trainingLoad, undefined);
assert.equal(workouts[4]?.volume, "7.50km");

// A strength workout shows its sets, not how many exercises it has (exerciseNum).
const strengthVolume = (program, entity = {}) =>
  parseUpcomingWorkouts(
    {
      entities: [{ happenDay: 20260627, planProgramId: "201", ...entity }],
      programs: [{ id: "p201", idInPlan: 201, name: "Upper A", ...program }]
    },
    "20260627"
  )[0]?.volume;
const upperA = [3, 3, 4, 3, 3, 3, 3].map((sets, index) => ({ id: String(index + 1), groupId: "0", exerciseType: 2, sets }));
assert.equal(strengthVolume({ sportType: 4, exerciseNum: 7, totalSets: 7, exercises: upperA }), "22 set(s)");
assert.equal(strengthVolume({ exerciseNum: 7, exercises: upperA }, { sportType: 4 }), "22 set(s)");
// Warm-up and cool-down steps aren't sets, so the Coach's plan preview agrees.
const upperASteps = [
  { kind: "warmup", target_type: "time", target_duration_seconds: 300 },
  ...upperA.map(({ sets }, index) => ({
    kind: "training",
    exercise_name: `Exercise ${index + 1}`,
    exercise_id: String(100 + index),
    target_type: "reps",
    target_reps: 8,
    sets
  })),
  { kind: "cooldown", target_type: "time", target_duration_seconds: 300 }
];
assert.equal(strengthVolume(buildWorkoutPayload("Upper A", upperASteps, "strength")), "22 set(s)");
assert.equal(
  buildPlanPreview("draft", { name: "Plan", workouts: [{ key: "a", name: "Upper A", sport: "strength", steps: upperASteps }] })
    .entries[0].volume,
  "22 sets"
);
assert.equal(strengthVolume({ sportType: 4, exerciseNum: 7, totalSets: 22 }), "22 set(s)");
assert.equal(strengthVolume({ sportType: 4, exerciseNum: 7 }), undefined);

console.log("upcoming workout parsing tests passed");
