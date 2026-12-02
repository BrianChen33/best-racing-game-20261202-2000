// Brine Circuit — the race itself: countdown, lap gates, positions, timing,
// splits, the finish roll-out and the results. Pure simulation: no DOM, no
// canvas, so a headless harness can run the same race the browser shows.
(function (global) {
  'use strict';

  var NS = global.BrineCircuit || (global.BrineCircuit = {});
  var track = NS.track;
  var driving = NS.driving;
  var opponents = NS.opponents;

  var STEP = 1 / 60;
  var TOTAL_LAPS = 3;
  var COUNTDOWN = 3.0;
  var SEED_DEFAULT = 20261203;

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Grid: just before the stripe (east of it, since cars travel west here),
  // two rows of two. The launch crossing starts lap 1.
  function gridSlot(index) {
    var total = track.total;
    var row = index < 2 ? 0 : 1;          // 0 = front row
    var col = index % 2;                  // 0 = left lane, 1 = right lane
    var u = total - (row === 0 ? 60 : 120);
    var s = track.wrapS(u);
    var p = track.pointAt(s);
    var tan = track.tangentAt(s);
    var lateral = col === 0 ? -11 : 11;
    return {
      x: p[0] - tan[1] * lateral,
      y: p[1] + tan[0] * lateral,
      heading: Math.atan2(tan[1], tan[0]),
      s: s, u: u
    };
  }

  function createRace(seed) {
    var rng = mulberry32(seed || SEED_DEFAULT);
    var cars = [];
    // Player starts 2nd on the grid, on the leader's tail: clean air from
    // the start, and the race is won or lost at the S-bend, not in traffic.
    var order = [opponents.RIVALS[0], opponents.PLAYER, opponents.RIVALS[1], opponents.RIVALS[2]];
    for (var i = 0; i < 4; i++) {
      var setup = order[i];
      var slot = gridSlot(i);
      var car = driving.makeCar({
        x: slot.x, y: slot.y, heading: slot.heading, s: slot.s, u: slot.u,
        color: setup.color, stripe: setup.stripe, name: setup.name,
        isPlayer: setup === opponents.PLAYER, skill: setup.skill, lane: setup.lane
      });
      car.brakeEarly = setup.brakeEarly;
      car.sLane = setup.sLane;
      car.lapStart = 0;
      cars.push(car);
    }
    return {
      seed: seed || SEED_DEFAULT,
      rng: rng,
      cars: cars,
      player: cars.filter(function (c) { return c.isPlayer; })[0],
      mode: 'countdown',   // countdown | racing (finished is a flag, not a mode)
      clock: 0,            // race clock, runs from the launch crossing
      timingStarted: false, // the clock starts when the player crosses the line
      countdown: COUNTDOWN,
      goFlash: 0,          // frames of GO! left to show
      lap: 1,              // the lap the player is on
      wetLap: 1,           // the lap whose wet width is currently in force
      pendingWetLap: 0,    // a wider spill waiting for a clear S-bend
      finished: false,
      resultsAt: 0,
      particles: [],       // spray / dust puffs {x,y,vx,vy,life,color}
      wheelAngle: 0,
      paused: false,
      started: false       // player has pressed Start (or the shot staged it)
    };
  }

  function surfaceFor(car, race) {
    var near = track.nearestS(car.x, car.y);
    var half = track.halfWidthAt(near.s);
    return {
      near: near,
      wet: track.isWet(near.s, near.lateral, race.wetLap),
      offTrack: near.dist > half + 2,
      half: half
    };
  }

  function crossGate(uPrev, uNow, gateS) {
    // Has the car crossed the absolute gate position between uPrev and uNow?
    var total = track.total;
    var base = Math.floor(uPrev / total) * total;
    var g = gateS + base;
    if (g <= uPrev) g += total;
    return uNow >= g && uPrev < g;
  }

  function crossedFinish(uPrev, uNow) {
    var total = track.total;
    return Math.floor(uNow / total) > Math.floor(uPrev / total);
  }

  function stepRace(race, dt, input) {
    // input: {throttle, brake, steerTarget} for the human player, or null
    // when the autopilot drives the player (screenshot mode).
    if (race.paused) return;
    race.wheelAngle += dt * 0.6;

    if (race.mode === 'countdown') {
      race.countdown -= dt;
      if (race.countdown <= 0) {
        race.mode = 'racing';
        race.goFlash = 45;
        for (var i = 0; i < race.cars.length; i++) race.cars[i].lapStart = 0;
      }
      return;
    }
    if (race.mode !== 'racing') return;

    race.clock += dt;
    if (race.goFlash > 0) race.goFlash -= 1;

    // The spill only widens when the S-bend is clear, and every car sees the
    // same surface at any instant.
    if (race.pendingWetLap) {
      var clear = true;
      for (var c = 0; c < race.cars.length; c++) {
        if (track.inSBend(race.cars[c].s)) { clear = false; break; }
      }
      if (clear) { race.wetLap = race.pendingWetLap; race.pendingWetLap = 0; }
    }

    var cars = race.cars;
    for (var k = 0; k < cars.length; k++) {
      var car = cars[k];
      if (car.finished || race.finished) {
        // Roll out past the line and stop. Once the player has finished,
        // the whole field rolls out instead of piling into the stopped car.
        car.throttle = false;
        car.brake = car.speed > 2;
        car.steerTarget = 0;
      } else if (car.isPlayer && input) {
        car.throttle = !!input.throttle;
        car.brake = !!input.brake;
        car.steerTarget = input.steerTarget || 0;
      } else if (car.isPlayer) {
        opponents.autopilotPlayer(track, car, dt);
      } else {
        opponents.updatePassing(track, cars, car);
        opponents.driveCar(track, car, dt);
      }

      var uPrev = car.u;
      var surf = surfaceFor(car, race);
      driving.stepCar(car, dt, surf);
      var near = track.nearestS(car.x, car.y);
      car.s = near.s;
      car.lateral = near.lateral;
      // Unwrapped progress: advance by the signed arc step, so a car that
      // slides backwards a touch does not teleport its lap.
      var ds = near.s - track.wrapS(uPrev);
      if (ds > track.total / 2) ds -= track.total;
      if (ds < -track.total / 2) ds += track.total;
      car.u = uPrev + ds;

      if (!car.finished) {
        // Gates, in order.
        if (car.nextGate < 3 && crossGate(uPrev, car.u, track.gates[car.nextGate])) {
          car.nextGate += 1;
        }
        // Finish crossing.
        if (crossedFinish(uPrev, car.u)) {
          if (car.nextGate === 3) {
            var split = race.clock - car.lapStart;
            car.splits.push(split);
            car.lap += 1;
            car.lapStart = race.clock;
            car.nextGate = 0;
            if (car.lap === TOTAL_LAPS) {
              car.finished = true;
              car.finishTime = race.clock;
              if (car.isPlayer) {
                // The player's clock freezes at the crossing instant; the
                // race itself keeps running while the car rolls to a stop.
                race.finished = true;
                race.resultsAt = race.clock;
                race.lap = TOTAL_LAPS;
              }
            } else if (car.isPlayer) {
              race.lap = car.lap + 1;
              race.pendingWetLap = car.lap + 1;
            }
          } else if (car.lap === 0 && car.nextGate === 0) {
            // Launch crossing just after GO: lap 1 starts, not a lap done.
            // The race clock starts here too, so the frozen finish time is
            // exactly the sum of the lap splits.
            car.lapStart = race.clock;
            if (car.isPlayer && !race.timingStarted) {
              race.timingStarted = true;
              race.clock = 0;
              for (var q = 0; q < cars.length; q++) cars[q].lapStart = 0;
            }
          }
        }
      }
      spawnSpray(race, car, surf);
    }

    // Soft contact between every pair.
    for (var a = 0; a < cars.length; a++) {
      for (var b = a + 1; b < cars.length; b++) driving.collide(cars[a], cars[b]);
    }

    // Particles fade.
    for (var p = race.particles.length - 1; p >= 0; p--) {
      var pt = race.particles[p];
      pt.life -= dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      if (pt.life <= 0) race.particles.splice(p, 1);
    }
  }

  function spawnSpray(race, car, surf) {
    var rng = race.rng;
    if (car.wet && car.speed > 25 && race.particles.length < 220) {
      for (var i = 0; i < 2; i++) {
        var back = car.heading + Math.PI + (rng() - 0.5) * 0.9;
        race.particles.push({
          x: car.x + Math.cos(back) * 10, y: car.y + Math.sin(back) * 10,
          vx: Math.cos(back) * 30 + (rng() - 0.5) * 20,
          vy: Math.sin(back) * 30 + (rng() - 0.5) * 20,
          life: 0.35 + rng() * 0.3, color: '#bcd6e2'
        });
      }
    } else if (surf.offTrack && car.speed > 30 && race.particles.length < 220) {
      var back2 = car.heading + Math.PI + (rng() - 0.5) * 0.7;
      race.particles.push({
        x: car.x + Math.cos(back2) * 10, y: car.y + Math.sin(back2) * 10,
        vx: Math.cos(back2) * 18, vy: Math.sin(back2) * 18,
        life: 0.3 + rng() * 0.25, color: '#d8cdb2'
      });
    }
  }

  // Rank by completed laps, then distance along the current lap.
  function positions(race) {
    var order = race.cars.slice().sort(function (a, b) {
      var pa = a.lap * track.total + track.wrapS(a.u);
      var pb = b.lap * track.total + track.wrapS(b.u);
      return pb - pa;
    });
    var pos = {};
    for (var i = 0; i < order.length; i++) pos[order[i].name] = i + 1;
    return { order: order, of: pos };
  }

  function formatTime(t) {
    var m = Math.floor(t / 60);
    var s = t - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  }

  // Displayed splits, rounded to tenths, whose sum is exactly the displayed
  // total: the total is the exact total rounded to tenths, and the last
  // split absorbs any rounding drift, so the panel always reconciles.
  function displaySplits(car) {
    var shown = car.splits.map(function (s) { return Math.round(s * 10) / 10; });
    var exactTotal = car.splits.reduce(function (a, b) { return a + b; }, 0);
    var total = Math.round(exactTotal * 10) / 10;
    var sum = shown.reduce(function (a, b) { return a + b; }, 0);
    var diff = Math.round((total - sum) * 10) / 10;
    if (diff !== 0 && shown.length > 0) {
      shown[shown.length - 1] = Math.round((shown[shown.length - 1] + diff) * 10) / 10;
    }
    return { splits: shown, total: total };
  }

  NS.race = {
    STEP: STEP,
    TOTAL_LAPS: TOTAL_LAPS,
    COUNTDOWN: COUNTDOWN,
    createRace: createRace,
    stepRace: stepRace,
    positions: positions,
    formatTime: formatTime,
    displaySplits: displaySplits,
    surfaceFor: surfaceFor
  };
})(typeof window !== 'undefined' ? window : globalThis);
