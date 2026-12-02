// Brine Circuit — driving physics for one car. Speed in px/s (100 px/s is
// 120 km/h: 3 px per metre). Heading is where the nose points; the velocity
// follows it with a lag, so the car drifts — longer on wet salt.
(function (global) {
  'use strict';

  var NS = global.BrineCircuit || (global.BrineCircuit = {});

  var TOP_SPEED = 100;        // px/s = 120 km/h
  var ACCEL = 42;             // dv/dt = ACCEL * (1 - v / 108) under throttle
  var ACCEL_REF = 108;
  var BRAKE_DECEL = 55;       // px/s^2: 100 -> 50 km/h in about 0.9 s
  var COAST_DECEL = 8;
  var SHOULDER_SPEED = 40;    // 48 km/h: salt shoulders pull the car down here
  var DRY_LAG = 0.10;         // velocity follows the nose, seconds
  var WET_LAG = 0.25;
  var CAR_RADIUS = 8;         // collision circle, less than half the car length

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function angleDiff(a, b) {
    var d = a - b;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  // Steering rate: ~130 deg/s at 55 km/h tapering to ~80 deg/s at 120 km/h,
  // fading out near standstill. `steer` is -1..1, already ramped by the caller.
  function yawRate(speed, steer) {
    var kmh = speed * 1.2;
    var deg = 130 + (80 - 130) * clamp(kmh / 120, 0, 1);
    var standstill = clamp(speed / 12, 0, 1);
    return (deg * Math.PI / 180) * steer * standstill;
  }

  function makeCar(opts) {
    return {
      x: opts.x, y: opts.y,
      heading: opts.heading,       // nose direction, radians
      velAngle: opts.heading,      // travel direction, lags the nose
      speed: 0,
      steer: 0,                    // ramped steering input, -1..1
      throttle: false,
      brake: false,
      wet: false,
      offTrack: false,
      lateral: 0,
      s: opts.s || 0,              // arc position on the centreline
      u: opts.u || 0,              // unwrapped distance along the track
      lap: 0,                      // completed laps
      nextGate: 0,                 // index of the next gate to clear
      lapStart: 0,                 // race clock at the start of this lap
      splits: [],                  // lap times, seconds
      finished: false,
      finishTime: 0,
      color: opts.color,
      stripe: opts.stripe || '#ffffff',
      name: opts.name || 'car',
      isPlayer: !!opts.isPlayer,
      // AI / autopilot tuning, set by opponents.js
      skill: opts.skill || 1,
      lane: opts.lane || 0,
      spray: 0                     // frames of spray left to draw
    };
  }

  // One fixed step. `surface` is { wet, offTrack, halfWidth } for this car.
  function stepCar(car, dt, surface) {
    car.wet = surface.wet;
    car.offTrack = surface.offTrack;

    // Longitudinal: throttle, brake, coast, then the shoulder pull.
    if (car.throttle && !car.finished) {
      car.speed += ACCEL * (1 - car.speed / ACCEL_REF) * dt;
    } else if (car.brake) {
      car.speed -= BRAKE_DECEL * dt;
    } else {
      car.speed -= COAST_DECEL * dt;
    }
    if (car.offTrack && car.speed > SHOULDER_SPEED) {
      car.speed -= (car.speed - SHOULDER_SPEED) * (1 - Math.exp(-dt / 0.25));
    }
    car.speed = clamp(car.speed, 0, TOP_SPEED);

    // Steering: ramp the input toward its target, then rotate the nose.
    var target = car.steerTarget || 0;
    var ramp = target !== 0 ? dt / 0.12 : dt / 0.09;
    if (car.steer < target) car.steer = Math.min(target, car.steer + ramp);
    else if (car.steer > target) car.steer = Math.max(target, car.steer - ramp);
    car.heading += yawRate(car.speed, car.steer) * dt;

    // The travel direction chases the nose: quick on dry asphalt, lazy on wet.
    var tau = car.wet ? WET_LAG : DRY_LAG;
    var k = 1 - Math.exp(-dt / tau);
    car.velAngle += angleDiff(car.heading, car.velAngle) * k;

    car.x += Math.cos(car.velAngle) * car.speed * dt;
    car.y += Math.sin(car.velAngle) * car.speed * dt;

    // Wet spray while moving fast over the spill.
    if (car.wet && car.speed > 25) car.spray = 6;
    else if (car.spray > 0) car.spray -= 1;
  }

  // Soft contact: push overlapping cars apart and share a little of the
  // faster car's speed with the slower one, so a side-by-side race can
  // continue instead of both cars bleeding speed every step.
  function collide(a, b) {
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var d = Math.hypot(dx, dy);
    var min = CAR_RADIUS * 2;
    if (d >= min || d < 0.001) return;
    var nx = dx / d;
    var ny = dy / d;
    var push = (min - d) / 2;
    a.x -= nx * push; a.y -= ny * push;
    b.x += nx * push; b.y += ny * push;
    var diff = a.speed - b.speed;
    if (Math.abs(diff) > 1) {
      var share = diff * 0.1;
      if (diff > 0) { a.speed -= share; b.speed += share * 0.5; }
      else { b.speed += share; a.speed -= share * 0.5; }
    }
  }

  NS.driving = {
    TOP_SPEED: TOP_SPEED,
    CAR_RADIUS: CAR_RADIUS,
    makeCar: makeCar,
    stepCar: stepCar,
    collide: collide,
    clamp: clamp,
    angleDiff: angleDiff,
    yawRate: yawRate,
    kmh: function (speed) { return Math.round(speed * 1.2); }
  };
})(typeof window !== 'undefined' ? window : globalThis);
