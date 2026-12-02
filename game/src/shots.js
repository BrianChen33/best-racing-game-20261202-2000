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

  // How far apart are two cars' drawn silhouettes? The painted car is
  // bigger than its 22x13 body: the tyres stick out to +-8 px across, the
  // rear wing to -12 px behind, the nose to +11 px ahead — so the check
  // uses a 24x16 rect centred on the car, which covers every solid painted
  // part. The return is the SAT separation on the best axis: positive
  // means the silhouettes are that many logical pixels clear of each
  // other, zero means exactly touching, negative means overlapping by
  // that much. A body-only check misses exactly this: two cars whose
  // bodies merely touch already have tyres (and shadow) on each other,
  // which reads as a collision at thumbnail size.
  function carCorners(car) {
    var c = Math.cos(car.heading), s = Math.sin(car.heading);
    var L = 12, W = 8;
    var combos = [[L, W], [L, -W], [-L, W], [-L, -W]];
    var pts = [];
    for (var i = 0; i < 4; i++) {
      var a = combos[i][0], b = combos[i][1];
      pts.push([car.x + c * a - s * b, car.y + s * a + c * b]);
    }
    return pts;
  }

  // SAT separation of two cars' silhouettes, in logical pixels.
  function silhouetteGap(a, b) {
    var ca = carCorners(a), cb = carCorners(b);
    var axes = [];
    axes.push([Math.cos(a.heading), Math.sin(a.heading)]);
    axes.push([-Math.sin(a.heading), Math.cos(a.heading)]);
    axes.push([Math.cos(b.heading), Math.sin(b.heading)]);
    axes.push([-Math.sin(b.heading), Math.cos(b.heading)]);
    var best = -Infinity;
    for (var k = 0; k < axes.length; k++) {
      var ax = axes[k][0], ay = axes[k][1];
      var minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (var i = 0; i < 4; i++) {
        var pa = ca[i][0] * ax + ca[i][1] * ay;
        var pb = cb[i][0] * ax + cb[i][1] * ay;
        if (pa < minA) minA = pa; if (pa > maxA) maxA = pa;
        if (pb < minB) minB = pb; if (pb > maxB) maxB = pb;
      }
      var gap = Math.max(minB - maxA, minA - maxB);
      if (gap > best) best = gap;
    }
    return best;
  }

  // The smallest silhouette gap over every pair of cars on track.
  function minSilhouetteGap(race) {
    var cars = race.cars;
    var worst = Infinity;
    for (var i = 0; i < cars.length; i++) {
      for (var j = i + 1; j < cars.length; j++) {
        var g = silhouetteGap(cars[i], cars[j]);
        if (g < worst) worst = g;
      }
    }
    return worst;
  }

  // Every pair of cars clear of each other by at least minGap logical
  // pixels — not just the duelling pair, and not just non-overlapping:
  // touching silhouettes still read as a rub, so a shot needs real
  // daylight between all four cars.
  function clearSilhouettes(race, minGap) {
    return minSilhouetteGap(race) >= minGap;
  }

  var CLEARANCE = 4; // logical pixels of daylight between any two cars

  function allOnRoad(race) {
    for (var i = 0; i < race.cars.length; i++) {
      var c = race.cars[i];
      if (track.nearestS(c.x, c.y).dist > track.halfWidthAt(c.s)) return false;
    }
    return true;
  }

  // Conditions, checked after every step. Each returns true on the frame to
  // capture, or a string naming why the frame is not the shot yet.
  var CONDITIONS = {
    // Cover: the wet-line battle on lap 2 — the player ahead on the dry
    // outside, Mara chasing on the wet inside throwing spray. The player
    // leads here now, not chases: with contact that matches the painted
    // silhouettes, a rival can no longer sit on the leader's tail
    // overlapping its rear corner, so the chase costs it the straight and
    // it arrives at the bend a few lengths back instead of on the leader's
    // bumper. The duel is the same corner and the same choice — the
    // picture is the moment just after the pass, the leader holding the
    // dry line while the rival sprays through the wet inside behind it.
    // The paddlewheel sits beside the bend.
    cover: function (race) {
      var p = race.player;
      if (p.lap !== 1) return 'lap is ' + (p.lap + 1);
      if (race.wetLap !== 2) return 'wet lap is ' + race.wetLap;
      if (!track.inSBend(p.s)) return 'player not in the S-bend';
      if (raceNS.positions(race).of[p.name] !== 1) return 'position is not 1st';
      var mara = null;
      for (var i = 0; i < race.cars.length; i++) {
        if (race.cars[i].name === 'MARA') mara = race.cars[i];
      }
      if (!mara) return 'no Mara';
      if (!track.inSBend(mara.s)) return 'Mara not in the S-bend';
      var half = track.halfWidthAt(p.s);
      var wetW = track.wetFraction(race.wetLap) * half * 2;
      if (mara.lateral < half - wetW) return 'Mara not on the wet inside';
      if (p.lateral >= half - wetW) return 'player not on the dry outside';
      if (!mara.wet || mara.speed < 25) return 'Mara not spraying';
      var k = kmh(p);
      if (k < 65 || k > 100) return 'speed ' + Math.round(k) + ' km/h';
      // The chase, a few lengths back: close enough that both cars read
      // as one duel in the bend, far enough apart to be clean.
      var gap = Math.hypot(mara.x - p.x, mara.y - p.y);
      if (gap < 40 || gap > 70) return 'duel gap ' + Math.round(gap) + ' px';
      if (!clearSilhouettes(race, CLEARANCE)) return 'cars closer than ' + CLEARANCE + ' px somewhere (min gap ' + Math.round(minSilhouetteGap(race) * 10) / 10 + ')';
      return true;
    },
    // A clean finish-line crossing: the player just past the stripe on lap
    // 2, every car on the road and no silhouettes overlapping. The rival
    // sits on the player's tail at the stripe itself, so the window runs
    // to 200 px past the line — far enough for the pair to separate, close
    // enough that the stripe is still in frame behind the player.
    crossing: function (race) {
      var p = race.player;
      if (p.lap !== 1) return 'lap is ' + (p.lap + 1);
      var s = track.wrapS(p.u);
      if (s < 5 || s > 200) return 'past the line by ' + Math.round(s) + ' px';
      var pos = raceNS.positions(race).of[p.name];
      if (pos !== 1 && pos !== 2) return 'position is ' + pos;
      if (kmh(p) < 80) return 'speed ' + Math.round(kmh(p)) + ' km/h';
      if (!allOnRoad(race)) return 'a car is off the road';
      if (!clearSilhouettes(race, CLEARANCE)) return 'cars closer than ' + CLEARANCE + ' px somewhere (min gap ' + Math.round(minSilhouetteGap(race) * 10) / 10 + ')';
      return true;
    },
    // Final lap, the player clearly ahead on the run to the line.
    final: function (race) {
      var p = race.player;
      if (p.lap !== 2) return 'lap is ' + (p.lap + 1);
      if (raceNS.positions(race).of[p.name] !== 1) return 'player not leading';
      // Out of the east return and onto the bottom straight, finish stripe
      // still ahead to the left (s runs 1230..1500 on the straight).
      var s = track.wrapS(p.u);
      if (s < 1230 || s > 1500) return 'not on the final straight, s=' + Math.round(s);
      if (kmh(p) < 70) return 'speed ' + Math.round(kmh(p)) + ' km/h';
      // The nearest rival well behind: clear silhouette space, not a rub.
      var gap = Infinity;
      for (var i = 0; i < race.cars.length; i++) {
        var c = race.cars[i];
        if (c === p) continue;
        var d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < gap) gap = d;
      }
      if (gap < 36) return 'nearest rival only ' + Math.round(gap) + ' px behind';
      if (!allOnRoad(race)) return 'a car is off the road';
      if (!clearSilhouettes(race, CLEARANCE)) return 'cars closer than ' + CLEARANCE + ' px somewhere (min gap ' + Math.round(minSilhouetteGap(race) * 10) / 10 + ')';
      return true;
    },
    // The finish: the player has won and rolled to a stop, splits readable.
    finish: function (race) {
      var p = race.player;
      if (!p.finished) return 'player has not finished';
      if (p.finishPlace !== 1) return 'player finished ' + p.finishPlace;
      if (p.speed > 0.35) return 'still rolling at ' + Math.round(kmh(p)) + ' km/h';
      if (!clearSilhouettes(race, CLEARANCE)) return 'cars closer than ' + CLEARANCE + ' px somewhere (min gap ' + Math.round(minSilhouetteGap(race) * 10) / 10 + ')';
      return true;
    }
  };

  // Step the race until the named scene's condition holds. Returns
  // { ok, steps, why } — why names the last failing reason when not found.
  function stageShot(name, race) {
    var cond = CONDITIONS[name];
    if (!cond) return { ok: false, steps: 0, why: 'unknown shot: ' + name };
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
    // The splits and the total are the panel's own calculation, so the
    // metadata can never disagree with what the finish screenshot shows.
    var shown = raceNS.displaySplits(p);
    return {
      lap: (p.finished ? 3 : p.lap + 1) + '/3',
      position: (pos.of[p.name] || 4) + '/4',
      speedKmh: Math.round(kmh(p)),
      time: raceNS.formatTime(raceNS.displayTime(race)),
      splits: shown.splits,
      total: shown.total
    };
  }

  NS.shots = {
    stageShot: stageShot,
    describe: describe,
    silhouetteGap: silhouetteGap,
    minSilhouetteGap: minSilhouetteGap,
    clearSilhouettes: clearSilhouettes,
    CLEARANCE: CLEARANCE,
    CONDITIONS: CONDITIONS
  };
})(typeof window !== 'undefined' ? window : globalThis);
