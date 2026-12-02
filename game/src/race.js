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
  // two rows of two. The launch crossing starts lap 1. The leader starts on
  // the inside of the first right-hander, so the field sorts itself by pace
  // instead of arriving at the S-bend side by side and wedging there.
  function gridSlot(index) {
    var total = track.total;
    var row = index < 2 ? 0 : 1;          // 0 = front row
    var col = index % 2;                  // 0 = left lane, 1 = right lane
    var u = total - (row === 0 ? 60 : 120);
    var s = track.wrapS(u);
    var p = track.pointAt(s);
    var tan = track.tangentAt(s);
    var lateral = col === 0 ? 11 : -11;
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
      car.lastValid = { x: slot.x, y: slot.y, heading: slot.heading, s: slot.s, u: slot.u };
      cars.push(car);
    }
    return {
      seed: seed || SEED_DEFAULT,
      rng: rng,
      cars: cars,
      player: cars.filter(function (c) { return c.isPlayer; })[0],
      mode: 'countdown',   // countdown | racing (finished is a flag, not a mode)
      clock: 0,            // one continuous simulation clock, from GO, never reset
      countdown: COUNTDOWN,
      goFlash: 0,          // frames of GO! left to show
      lap: 1,              // the lap the player is on
      wetLap: 1,           // the lap whose wet width is currently in force
      pendingWetLap: 0,    // a wider spill waiting for a clear S-bend
      finished: false,     // the player has finished
      finishCount: 0,      // cars finished so far, in crossing order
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
      inPond: track.pointInPond(car.x, car.y),
      half: half
    };
  }

  // Did the car's forward movement this step cross the gate segment at arc
  // position gateS? Returns the fraction of the step at the crossing, or
  // null. A crossing counts only when the movement segment meets the finite
  // gate segment while travelling forward along the road.
  function crossedSegment(x0, y0, x1, y1, gateS) {
    var g = track.gateSegment(gateS);
    var d1x = x1 - x0;
    var d1y = y1 - y0;
    var d2x = g.bx - g.ax;
    var d2y = g.by - g.ay;
    var denom = d1x * d2y - d1y * d2x;
    if (Math.abs(denom) < 1e-9) return null;
    var t = ((g.ax - x0) * d2y - (g.ay - y0) * d2x) / denom;
    var u = ((g.ax - x0) * d1y - (g.ay - y0) * d1x) / denom;
    if (t < 0 || t > 1 || u < 0 || u > 1) return null;
    if (d1x * g.tangent[0] + d1y * g.tangent[1] <= 0) return null;
    return { t: t };
  }

  // Is this car lost — off the screen, deep in the salt, or in a pond?
  // A car a little wide on the shoulder is not lost; one this far out is.
  function shouldRecover(car, surf) {
    if (surf.inPond) return true;
    if (car.x < -24 || car.x > 792 || car.y < -24 || car.y > 504) return true;
    return surf.near.dist > surf.half + 100;
  }

  // Put the car back at its last legal road position, facing forward, with
  // its speed gone and its throttle blocked for a second. Lap, gates and
  // splits are untouched: only the position is recovered.
  function recoverCar(race, car) {
    var lv = car.lastValid;
    car.x = lv.x;
    car.y = lv.y;
    car.heading = lv.heading;
    car.velAngle = lv.heading;
    car.s = lv.s;
    car.u = lv.u;
    car.speed = 0;
    car.steer = 0;
    car.recoverUntil = race.clock + 1.0;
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
      }
      return;
    }
    if (race.mode !== 'racing') return;

    // The single continuous clock: it runs from GO and is never reset, so
    // no car's timing can jump it. Each car times its own laps from its own
    // lap start (car.lapStart), which is reset at every line crossing; the
    // launch crossing is kept separately (car.launchTime), set once, below,
    // so the displayed race time never resets mid-race.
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

    // Phase 1: drive every car to its new pose.
    for (var k = 0; k < cars.length; k++) {
      var car = cars[k];
      car.prevX = car.x;
      car.prevY = car.y;
      car.prevU = car.u;
      car.recovered = false;
      if (car.finished) {
        // A finished car rolls out past the line and stops, then retires:
        // it stays solid, so the cars behind queue up behind it instead
        // of driving through it.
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
      if (car.recoverUntil > race.clock) car.throttle = false;
      var surf = surfaceFor(car, race);
      driving.stepCar(car, dt, surf);
      var near = track.nearestS(car.x, car.y);
      car.s = near.s;
      car.lateral = near.lateral;
      // Unwrapped progress: advance by the signed arc step, so a car that
      // slides backwards a touch does not teleport its lap.
      var ds = near.s - track.wrapS(car.prevU);
      if (ds > track.total / 2) ds -= track.total;
      if (ds < -track.total / 2) ds += track.total;
      car.u = car.prevU + ds;

      if (shouldRecover(car, surf)) {
        recoverCar(race, car);
        car.recovered = true;
      } else if (!surf.offTrack && !surf.inPond) {
        // Still on the road: this is the pose a recovery returns to.
        car.lastValid = { x: car.x, y: car.y, heading: car.heading, s: car.s, u: car.u };
      }
      if (car.finished && car.speed < 2) car.retired = true;
      spawnSpray(race, car, surf);
    }

    // Phase 2: soft contact on the final poses, before any gate is judged,
    // so a push can never move a car across a line one tick early. A
    // retired car is still solid — a stopped car occupies the road, so a
    // late finisher queues behind it instead of driving through it and
    // stopping on top of it (the old skip let all four cars pile up on
    // the same few pixels past the line). Only two retired cars skip the
    // push, since both are already stopped.
    for (var a = 0; a < cars.length; a++) {
      for (var b = a + 1; b < cars.length; b++) {
        if (cars[a].retired && cars[b].retired) continue;
        driving.collide(cars[a], cars[b]);
      }
    }

    // A push moves a car: refresh its arc position from its final pose.
    for (var r = 0; r < cars.length; r++) {
      var rc = cars[r];
      if (rc.recovered) continue;
      var rn = track.nearestS(rc.x, rc.y);
      rc.s = rn.s;
      rc.lateral = rn.lateral;
      var rds = rn.s - track.wrapS(rc.prevU);
      if (rds > track.total / 2) rds -= track.total;
      if (rds < -track.total / 2) rds += track.total;
      rc.u = rc.prevU + rds;
    }

    // Phase 3: gates and the finish, on the settled poses. Cars that
    // finished in this step are ordered by their step fraction, so a car
    // that crossed later in the same step can never outrank the earlier one.
    var finishedNow = [];
    for (var q = 0; q < cars.length; q++) {
      var qc = cars[q];
      if (qc.finished || qc.recovered) continue;
      if (qc.nextGate < 3 && crossedSegment(qc.prevX, qc.prevY, qc.x, qc.y, track.gates[qc.nextGate])) {
        qc.nextGate += 1;
      }
      var fh = crossedSegment(qc.prevX, qc.prevY, qc.x, qc.y, 0);
      if (fh) {
        // The crossing happened part-way through this step.
        var crossTime = race.clock - dt + fh.t * dt;
        if (qc.nextGate === 3) {
          var split = crossTime - qc.lapStart;
          qc.splits.push(split);
          qc.lap += 1;
          qc.lapStart = crossTime;
          qc.nextGate = 0;
          if (qc.lap === TOTAL_LAPS) {
            qc.finished = true;
            qc.finishTime = crossTime;
            qc.finishStep = fh.t;
            finishedNow.push(qc);
            if (qc.isPlayer) {
              race.finished = true;
              race.resultsAt = race.clock;
              race.lap = TOTAL_LAPS;
            }
          } else if (qc.isPlayer) {
            race.lap = qc.lap + 1;
            race.pendingWetLap = qc.lap + 1;
          }
        } else if (qc.lap === 0 && qc.nextGate === 0 && !qc.launched) {
          // Launch crossing just after GO: lap 1 starts here, for this car
          // alone. The clock keeps running; the displayed time stays 0
          // until this crossing (see displayTime). launchTime is set once
          // and never reset, so it stays the race's zero point even as
          // lapStart is reset at every later line crossing.
          qc.launched = true;
          qc.launchTime = crossTime;
          qc.lapStart = crossTime;
        }
      }
    }
    finishedNow.sort(function (a, b) {
      if (a.finishStep !== b.finishStep) return a.finishStep - b.finishStep;
      return a.name < b.name ? -1 : 1;
    });
    for (var f = 0; f < finishedNow.length; f++) {
      finishedNow[f].finishPlace = ++race.finishCount;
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

  // Rank: finished cars first, in their permanent crossing order, then the
  // cars still racing by signed start-relative progress (u, the unwrapped
  // distance along the track: a car still behind the start line has u below
  // the total, so it can never outrank a car that has already crossed it).
  function positions(race) {
    var order = race.cars.slice().sort(function (a, b) {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished) return a.finishPlace - b.finishPlace;
      return b.u - a.u;
    });
    var pos = {};
    for (var i = 0; i < order.length; i++) pos[order[i].name] = i + 1;
    return { order: order, of: pos };
  }

  function formatTime(t) {
    // Round once to whole tenths, then split: 9.97 prints 0:10.0, never
    // 0:010.0, and 59.97 prints 1:00.0, never 0:60.0.
    var tenths = Math.round(t * 10);
    var m = Math.floor(tenths / 600);
    var s = Math.floor(tenths / 10) % 60;
    var th = tenths % 10;
    return m + ':' + (s < 10 ? '0' : '') + s + '.' + th;
  }

  // The one displayed race time, used by the HUD, the results panel and the
  // screenshot metadata alike: before the player's launch crossing it is 0;
  // while racing it is the continuous clock minus the player's launch
  // crossing (launchTime, set once at that crossing — never lapStart,
  // which is reset at every line crossing and would read as the current
  // lap's time instead of the race total); after the finish it is the
  // rounded split total, which is the same total by construction.
  function displayTime(race) {
    var p = race.player;
    if (p.finished) return displaySplits(p).total;
    if (!p.launched) return 0;
    return race.clock - p.launchTime;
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
    displayTime: displayTime,
    displaySplits: displaySplits,
    surfaceFor: surfaceFor
  };
})(typeof window !== 'undefined' ? window : globalThis);
