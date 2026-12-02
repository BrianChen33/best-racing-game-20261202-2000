// Brine Circuit — deterministic screenshot scenes. Each scene plays the real
// race forward from a fresh start with a fixed seed, every car on autopilot,
// and stops at the first step where the frame matches the shot's brief. The
// same seed always gives the same frame, and every number on the HUD is the
// race's own number at that instant — nothing is posed by hand.
(function (global) {
  'use strict';

  var NS = global.BrineCircuit || (global.BrineCircuit = {});
  var track = NS.track;
  var raceNS = NS.race;

  var STEP = raceNS.STEP;
  var MAX_STEPS = 24000; // 400 s of race, far past three laps

  function kmh(car) { return car.speed * 1.2; }

  function leaderOf(race) {
    return raceNS.positions(race).order[0];
  }

  // Conditions, checked after every step. Each returns true on the frame to
  // capture, or a string naming why the frame is not the shot yet.
  var CONDITIONS = {
    cover: function (race) {
      var p = race.player;
      if (p.lap !== 1) return 'lap is ' + (p.lap + 1);
      var s = track.wrapS(p.u);
      // A few car lengths past the stripe, so the car silhouette stays
      // clean of the checkers.
      if (s < 40 || s > 130) return 'past the line by ' + Math.round(s) + ' px';
      var k = kmh(p);
      if (k < 95 || k > 115) return 'speed ' + Math.round(k) + ' km/h';
      if (raceNS.positions(race).of[p.name] !== 2) return 'position is not 2nd';
      return true;
    },
    wet: function (race) {
      var p = race.player;
      if (p.lap !== 1) return 'lap is ' + (p.lap + 1);
      if (!track.inSBend(p.s)) return 'player not in the S-bend';
      var lead = leaderOf(race);
      if (lead === p) return 'player is leading';
      if (!track.inSBend(lead.s)) return 'leader not in the S-bend';
      if (track.wrapS(lead.u) - track.wrapS(p.u) < 5) return 'leader not ahead';
      var half = track.halfWidthAt(p.s);
      var wetW = track.wetFraction(race.wetLap) * half * 2;
      if (lead.lateral < half - wetW) return 'leader not on the wet inside';
      if (p.lateral >= half - wetW) return 'player not on the dry outside';
      var k = kmh(p);
      if (k < 60 || k > 100) return 'speed ' + Math.round(k) + ' km/h';
      return true;
    },
    final: function (race) {
      var p = race.player;
      if (p.lap !== 2) return 'lap is ' + (p.lap + 1);
      if (raceNS.positions(race).of[p.name] !== 1) return 'player not leading';
      // Out of the east return and onto the bottom straight, finish stripe
      // still ahead to the left (s runs 1230..1500 on the straight).
      var s = track.wrapS(p.u);
      if (s < 1230 || s > 1500) return 'not on the final straight, s=' + Math.round(s);
      if (kmh(p) < 70) return 'speed ' + Math.round(kmh(p)) + ' km/h';
      return true;
    },
    finish: function (race) {
      var p = race.player;
      if (!p.finished) return 'player has not finished';
      if (p.speed > 0.35) return 'still rolling at ' + Math.round(kmh(p)) + ' km/h';
      return true;
    }
  };

  // Step the race until the named scene's condition holds. Returns
  // { ok, steps, why } — why names the last failing reason when not found.
  function stageShot(name, race) {
    var cond = CONDITIONS[name] || CONDITIONS.cover;
    // Skip the countdown instantly: the race starts at GO.
    race.mode = 'racing';
    race.countdown = 0;
    var why = 'no step taken';
    for (var i = 0; i < MAX_STEPS; i++) {
      var hit = cond(race);
      if (hit === true) return { ok: true, steps: i, why: 'matched' };
      why = hit;
      raceNS.stepRace(race, STEP, null);
      if (race.clock > 400) break;
    }
    return { ok: false, steps: MAX_STEPS, why: why };
  }

  function describe(race) {
    var p = race.player;
    var pos = raceNS.positions(race);
    return {
      lap: (p.finished ? 3 : p.lap + 1) + '/3',
      position: (pos.of[p.name] || 4) + '/4',
      speedKmh: Math.round(kmh(p)),
      time: raceNS.formatTime(p.finished ? p.finishTime : race.clock),
      splits: p.splits.map(function (s) { return Math.round(s * 10) / 10; })
    };
  }

  NS.shots = {
    stageShot: stageShot,
    describe: describe,
    CONDITIONS: CONDITIONS
  };
})(typeof window !== 'undefined' ? window : globalThis);
