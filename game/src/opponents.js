// Brine Circuit — the three rivals and the autopilot that drives the player
// in screenshot mode. Every car runs the same physics (driving.js); the AI
// only chooses throttle, brake and steering, aiming at a point ahead on the
// centreline, in its preferred lane, at a corner speed it can hold.
(function (global) {
  'use strict';

  var NS = global.BrineCircuit || (global.BrineCircuit = {});

  var clamp = NS.driving.clamp;
  var angleDiff = NS.driving.angleDiff;

  // Rival setups: same physics, different preferred lane, corner speed and
  // bravery. Mara is fastest but brakes early for the spill, which is the
  // player's visible passing opportunity there. sLane is the lane each rival
  // takes through the S-bend itself: Mara cuts the wet inside, the others
  // stay on the dry outside. Mara's inside lane (+17) sits inside the wet
  // band from lap 2 on (the lap-2 band starts at lateral +7.4), so she is
  // genuinely wet and spraying while the player runs the dry outside.
  var RIVALS = [
    { name: 'MARA', color: '#e5484d', stripe: '#ffffff', skill: 0.99, lane: -4, sLane: 17, brakeEarly: 0.80 },
    { name: 'KIP',  color: '#4c8dff', stripe: '#ffffff', skill: 0.94, lane: -7, sLane: -8, brakeEarly: 1.0 },
    { name: 'SOL',  color: '#3dba6e', stripe: '#12351f', skill: 0.91, lane: -6, sLane: -8, brakeEarly: 1.0 }
  ];

  var PLAYER = { name: 'YOU', color: '#ffd447', stripe: '#ffffff', skill: 0.97, lane: -4, brakeEarly: 1.0 };

  // Aim 20-48 px ahead, further with speed, and steer toward it.
  function driveCar(track, car, dt) {
    var look = 20 + 28 * clamp(car.speed / 100, 0, 1);
    var aimS = track.wrapS(car.s + look);
    var aim = track.pointAt(aimS);
    var tan = track.tangentAt(aimS);
    // Aim point shifted into the car's preferred lane (right of travel is +).
    // Through the S-bend each rival takes its own corner lane instead.
    var lane = car.lane;
    if (car.sLane !== undefined && track.inRange(car.s, track.wrapS(track.wetS0 - 40), track.wetS1)) lane = car.sLane;
    // On the straight, a pursuing rival moves to a clear lane to pass.
    if (car.passOffset) lane += car.passOffset;
    var ax = aim[0] - tan[1] * lane;
    var ay = aim[1] + tan[0] * lane;
    // Aim from where the car will be, not where it is: the velocity lags the
    // nose, so steering at the present position overcorrects and weaves.
    var px = car.x + Math.cos(car.velAngle) * car.speed * 0.12;
    var py = car.y + Math.sin(car.velAngle) * car.speed * 0.12;
    var want = Math.atan2(ay - py, ax - px);
    var diff = angleDiff(want, car.heading);
    car.steerTarget = clamp(diff * 2.2, -1, 1);

    // Corner speed: find the slowest the road asks for ahead and how far
    // away it is, then brake when the distance left to that corner is inside
    // the braking distance to its speed. Accelerate only for the limit 20 px
    // ahead. Braking always wins: a car already faster than the corner ahead
    // needs brakes even when the short lookahead still says go.
    var ahead = 300;
    var minSpeed = 100;
    var minDist = ahead;
    for (var s = car.s; s < car.s + ahead; s += 10) {
      var cs = track.cornerSpeedAt(track.wrapS(s));
      if (cs < minSpeed) { minSpeed = cs; minDist = s - car.s; }
    }
    minSpeed *= car.skill;
    if (car.brakeEarly < 1 && track.inRange(car.s, track.wrapS(track.wetS0 - 100), track.wetS0)) {
      minSpeed *= car.brakeEarly;
    }
    var needDist = Math.max(0, (car.speed * car.speed - minSpeed * minSpeed) / (2 * 55));
    var brakeTarget = (minDist <= needDist + 12) ? minSpeed : 100;
    var accelTarget = track.cornerSpeedAt(track.wrapS(car.s + 20)) * car.skill;
    if (car.brakeEarly < 1 && track.inRange(car.s, track.wrapS(track.wetS0 - 100), track.wetS0)) {
      accelTarget *= car.brakeEarly;
    }
    // In the wet patch itself, hold a little back: the inside line is short
    // but slippery, so flat-out usually costs the gain on exit. The AI cap
    // is 55 px/s; the wet drag in driving.js takes the rest, from slip.
    if (car.wet) {
      brakeTarget = Math.min(brakeTarget, 55);
      accelTarget = Math.min(accelTarget, 55);
    }
    if (car.speed > brakeTarget + 2) { car.throttle = false; car.brake = true; }
    else if (car.speed < accelTarget - 2) { car.throttle = true; car.brake = false; }
    else { car.throttle = false; car.brake = false; }
  }

  // The player's autopilot (screenshot mode only): the same driver, but it
  // takes the dry outside line through the S-bend — wide and grippy beats
  // the short wet inside when the leader brakes for the spill — and cuts
  // the west hairpin tight on the inside. (The finish roll-out is not the
  // autopilot: a finished car just brakes to a stop, in race.js.)
  function autopilotPlayer(track, car, dt) {
    var s = car.s;
    var inS = track.inRange(s, track.wrapS(track.wetS0 - 40), track.wetS1);
    var inHairpin = track.inRange(s, track.wrapS(track.gates[0] - 120), track.gates[0]);
    var savedLane = car.lane;
    if (inS) car.lane = -10;        // dry outside line (left of travel here)
    else if (inHairpin) car.lane = 8; // tight inside line (right of travel here)
    else car.lane = -4;
    driveCar(track, car, dt);
    car.lane = savedLane;
  }

  // A pursuing rival moves to a clear lane on a straight when the car ahead
  // is close and slower. Called once per step for each AI car. Passing is a
  // straight-line move only: no offset in the S-bend or when the road ahead
  // asks for a slow corner, the nearest relevant car ahead decides it, the
  // destination lane must be free and must fit on the road.
  function updatePassing(track, cars, car) {
    car.passOffset = 0;
    if (car.finished) return;
    if (track.inRange(car.s, track.wrapS(track.wetS0 - 40), track.wetS1)) return;
    if (track.cornerSpeedAt(track.wrapS(car.s + 60)) < 80) return;
    var best = null;
    var bestDu = Infinity;
    for (var i = 0; i < cars.length; i++) {
      var other = cars[i];
      if (other === car || other.finished) continue;
      // Wrapped distance, so traffic a lap apart still counts as ahead.
      var du = track.wrapS(other.u - car.u);
      if (du > 0 && du < 55 && du < bestDu && other.speed < car.speed) {
        best = other;
        bestDu = du;
      }
    }
    if (!best) return;
    var target = best.lateral > 0 ? -14 : 14;
    var half = track.halfWidthAt(car.s);
    if (Math.abs(car.lane + target) > half - 9) return;
    for (var j = 0; j < cars.length; j++) {
      var o = cars[j];
      if (o === car || o === best) continue;
      var duo = track.wrapS(o.u - car.u);
      if (duo > track.total - 15 || duo < 70) {
        if (Math.abs(o.lateral - (car.lane + target)) < 16) return;
      }
    }
    car.passOffset = target;
  }

  NS.opponents = {
    RIVALS: RIVALS,
    PLAYER: PLAYER,
    driveCar: driveCar,
    autopilotPlayer: autopilotPlayer,
    updatePassing: updatePassing
  };
})(typeof window !== 'undefined' ? window : globalThis);
