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
  // stay on the dry outside.
  var RIVALS = [
    { name: 'MARA', color: '#e5484d', stripe: '#ffffff', skill: 0.98, lane: -4, sLane: 13, brakeEarly: 0.80 },
    { name: 'KIP',  color: '#4c8dff', stripe: '#ffe14d', skill: 0.94, lane: -7, sLane: -8, brakeEarly: 1.0 },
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

    // Corner speed: two targets, so a following car is not punished for
    // being behind. Brake for the slowest the road asks for inside the
    // braking distance; accelerate for the limit 20 px ahead. A car brakes
    // at the same place as the car in front, just later in time.
    var brakeDist = (car.speed * car.speed) / (2 * 55) + 10;
    var brakeTarget = 100;
    for (var s = car.s; s < car.s + brakeDist; s += 10) {
      brakeTarget = Math.min(brakeTarget, track.cornerSpeedAt(track.wrapS(s)));
    }
    var accelTarget = track.cornerSpeedAt(track.wrapS(car.s + 20));
    brakeTarget *= car.skill;
    accelTarget *= car.skill;
    if (car.brakeEarly < 1 && track.inRange(car.s, track.wrapS(track.wetS0 - 100), track.wetS0)) {
      brakeTarget *= car.brakeEarly;
      accelTarget *= car.brakeEarly;
    }
    // In the wet patch itself, hold a little back: the inside line is short
    // but slippery, so flat-out usually costs the gain on exit.
    if (car.wet) {
      brakeTarget = Math.min(brakeTarget, 45);
      accelTarget = Math.min(accelTarget, 45);
    }
    if (car.speed < accelTarget - 2) { car.throttle = true; car.brake = false; }
    else if (car.speed > brakeTarget + 5) { car.throttle = false; car.brake = true; }
    else { car.throttle = false; car.brake = false; }
  }

  // The player's autopilot (screenshot mode and the finish roll-out): the same
  // driver, but it takes the dry outside line through the S-bend — wide and
  // grippy beats the short wet inside when the leader brakes for the spill —
  // and cuts the west hairpin tight on the inside.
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

  // A pursuing rival moves to a clear lane on the straight when the car ahead
  // is close and slower. Called once per step for each AI car.
  function updatePassing(track, cars, car) {
    car.passOffset = 0;
    if (car.finished) return;
    for (var i = 0; i < cars.length; i++) {
      var other = cars[i];
      if (other === car || other.finished) continue;
      var du = other.u - car.u;
      if (du > 0 && du < 55 && other.speed < car.speed + 6) {
        // Other is just ahead: take the opposite side of its lane.
        car.passOffset = other.lateral > 0 ? -14 : 14;
        return;
      }
    }
  }

  NS.opponents = {
    RIVALS: RIVALS,
    PLAYER: PLAYER,
    driveCar: driveCar,
    autopilotPlayer: autopilotPlayer,
    updatePassing: updatePassing
  };
})(typeof window !== 'undefined' ? window : globalThis);
