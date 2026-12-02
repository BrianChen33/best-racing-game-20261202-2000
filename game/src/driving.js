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
  var WET_DRAG = 0.22;        // wet speed loss per unit steering/slip load
  var CIRCLE_R = 8;           // collision circles, one at each end of the axle
  var CIRCLE_OFF = 7;         // circles sit +-7 px along the heading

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
      launchTime: 0,               // race clock at the launch crossing, set once, never reset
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
      spray: 0,                     // frames of spray left to draw
      slip: 0,                      // |heading - velocity| now, radians
      lastValid: null,              // last on-road pose, for off-track recovery
      recoverUntil: 0,              // sim clock until which throttle is blocked
      launched: false,              // has crossed the start line after GO
      finishPlace: 0,               // permanent finishing order, 0 = not finished
      finishStep: 0,                // fraction of the step at the crossing
      retired: false                // finished and rolled to a stop (drawn faded, still solid)
    };
  }

  // One fixed step. `surface` is { wet, offTrack, inPond, half } for this car.
  function stepCar(car, dt, surface) {
    car.wet = surface.wet;
    car.offTrack = surface.offTrack;

    // Longitudinal: brake first — holding throttle must not defeat the
    // brake — then throttle, then coast, then the shoulder pull.
    if (car.brake) {
      car.speed -= BRAKE_DECEL * dt;
    } else if (car.throttle && !car.finished) {
      car.speed += ACCEL * (1 - car.speed / ACCEL_REF) * dt;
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
    car.slip = Math.abs(angleDiff(car.heading, car.velAngle));

    // Wet salt costs speed in proportion to measurable load: steering input
    // plus the slip between nose and travel direction. A driver can still
    // take the short wet inside line, but sliding through it costs exit
    // speed — the penalty is physics, not an AI decision.
    if (car.wet) {
      var load = Math.abs(car.steer) * 0.6 + car.slip;
      car.speed -= car.speed * WET_DRAG * load * dt;
      car.speed = Math.max(0, car.speed);
    }

    car.x += Math.cos(car.velAngle) * car.speed * dt;
    car.y += Math.sin(car.velAngle) * car.speed * dt;

    // Wet spray while moving fast over the spill.
    if (car.wet && car.speed > 25) car.spray = 6;
    else if (car.spray > 0) car.spray -= 1;
  }

  // Soft contact: two circles along each car's wheelbase, sized so the
  // hitbox contains the painted silhouette instead of only the body core.
  // The painted car is 24 px long (rear wing to nose) and 16 px across
  // (tyre to tyre); circles of radius 8 at +-7 px make a 30x16 capsule
  // that contains that silhouette with a little margin, so two cars in
  // contact can never have their paint overlap — the old radius-6
  // capsule was only 26x12, and diagonally offset cars slipped past its
  // circles entirely while their bodies interpenetrated by several px
  // (the lap-2 tailgating pair sat ~7 px overlapped with its circles
  // 15.7 px apart, past the old 12 px contact distance). A legitimate
  // side-by-side pass still fits: the cars only touch when their
  // silhouettes are about to, not while they are still 20 px apart.
  // The deepest overlapping pair decides the push, so two pairs touching
  // at once do not double-separate the cars. Exactly coincident centres
  // get a deterministic push along the first car's sideways axis instead
  // of no separation at all. A retired (stopped) car is solid but does
  // not get shoved: the rolling car does all the stopping.
  function circleCentres(car) {
    var cx = Math.cos(car.heading);
    var cy = Math.sin(car.heading);
    return [
      [car.x - cx * CIRCLE_OFF, car.y - cy * CIRCLE_OFF],
      [car.x + cx * CIRCLE_OFF, car.y + cy * CIRCLE_OFF]
    ];
  }

  function collide(a, b) {
    var pa = circleCentres(a);
    var pb = circleCentres(b);
    var min = CIRCLE_R * 2;
    var bestD = min;
    var nx = 0;
    var ny = 0;
    for (var i = 0; i < 2; i++) {
      for (var j = 0; j < 2; j++) {
        var dx = pb[j][0] - pa[i][0];
        var dy = pb[j][1] - pa[i][1];
        var d = Math.hypot(dx, dy);
        if (d < bestD) {
          bestD = d;
          if (d < 0.001) {
            nx = -Math.sin(a.heading);
            ny = Math.cos(a.heading);
          } else {
            nx = dx / d;
            ny = dy / d;
          }
        }
      }
    }
    if (bestD >= min) return;
    // A retired car holds its place: the rolling car does all the moving.
    // Two retired cars are both stopped, so there is nothing to resolve.
    if (a.retired && b.retired) return;
    var push = (min - bestD) / 2;
    if (a.retired) { b.x += nx * push * 2; b.y += ny * push * 2; }
    else if (b.retired) { a.x -= nx * push * 2; a.y -= ny * push * 2; }
    else { a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push; }
    var diff = a.speed - b.speed;
    if (Math.abs(diff) > 1) {
      var share = diff * 0.1;
      if (diff > 0) { a.speed -= share; b.speed += share * 0.5; }
      else { b.speed += share; a.speed -= share * 0.5; }
    }
  }

  NS.driving = {
    TOP_SPEED: TOP_SPEED,
    CIRCLE_R: CIRCLE_R,
    CIRCLE_OFF: CIRCLE_OFF,
    makeCar: makeCar,
    stepCar: stepCar,
    collide: collide,
    clamp: clamp,
    angleDiff: angleDiff,
    yawRate: yawRate,
    kmh: function (speed) { return Math.round(speed * 1.2); }
  };
})(typeof window !== 'undefined' ? window : globalThis);
