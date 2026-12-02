// Brine Circuit — track geometry: a closed Catmull-Rom centreline, arc-length
// lookups, lap gates, the paddlewheel S-bend wet patch and the salt ponds.
// Plain classic script; attaches to window.BrineCircuit. No DOM, no network.
(function (global) {
  'use strict';

  var NS = global.BrineCircuit || (global.BrineCircuit = {});

  // Clockwise loop, north up. The finish straight runs along the bottom
  // (y = 389) with cars travelling right to left; the line sits at x = 370.
  var WAYPOINTS = [
    [370, 389], [240, 389], [150, 389], [105, 372], [82, 330], [78, 296],
    [84, 252], [108, 205], [150, 165], [210, 140], [300, 126], [400, 122],
    [480, 128], [530, 138], [560, 148], [585, 170], [598, 200], [595, 225],
    [620, 245], [655, 250], [680, 265], [690, 300], [692, 345], [686, 389],
    [560, 389], [460, 389]
  ];

  var ROAD_HALF = 19;       // road is 38 px wide
  var ROAD_HALF_WIDE = 23;  // 46 px through the S-bend
  var FINISH_X = 370;
  var FINISH_Y = 389;

  // Three evaporation ponds in the infield (never overlapping the road).
  var PONDS = [
    { x: 300, y: 250, rx: 95, ry: 58, color: '#35b8b2', name: 'turquoise' },
    { x: 480, y: 212, rx: 85, ry: 46, color: '#f0a3b8', name: 'rose' },
    { x: 320, y: 320, rx: 75, ry: 34, color: '#a8d8b0', name: 'mint' }
  ];

  // The orange paddlewheel beside the S-bend apex: the visible source of the spill.
  var WHEEL = { x: 645, y: 175, r: 24 };

  function catmullRom(p0, p1, p2, p3, t) {
    var t2 = t * t;
    var t3 = t2 * t;
    return [
      0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
      0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
    ];
  }

  function buildCentreline() {
    var pts = [];
    var n = WAYPOINTS.length;
    for (var i = 0; i < n; i++) {
      var p0 = WAYPOINTS[(i - 1 + n) % n];
      var p1 = WAYPOINTS[i];
      var p2 = WAYPOINTS[(i + 1) % n];
      var p3 = WAYPOINTS[(i + 2) % n];
      var segLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      var steps = Math.max(2, Math.ceil(segLen / 3));
      for (var k = 0; k < steps; k++) {
        pts.push(catmullRom(p0, p1, p2, p3, k / steps));
      }
    }
    // Cumulative arc length.
    var cum = [0];
    for (var j = 1; j <= pts.length; j++) {
      var a = pts[j - 1];
      var b = pts[j % pts.length];
      cum.push(cum[j - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    return { pts: pts, cum: cum, total: cum[pts.length] };
  }

  var CL = buildCentreline();

  function wrapS(s) {
    var t = CL.total;
    s = s % t;
    return s < 0 ? s + t : s;
  }

  function indexAt(s) {
    s = wrapS(s);
    var lo = 0;
    var hi = CL.cum.length - 1;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (CL.cum[mid] <= s) lo = mid + 1; else hi = mid;
    }
    return Math.max(0, lo - 1);
  }

  function pointAt(s) {
    var i = indexAt(s);
    var n = CL.pts.length;
    var a = CL.pts[i];
    var b = CL.pts[(i + 1) % n];
    var span = CL.cum[i + 1] - CL.cum[i] || 1;
    var f = (wrapS(s) - CL.cum[i]) / span;
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }

  function tangentAt(s) {
    var p0 = pointAt(s - 2);
    var p1 = pointAt(s + 2);
    var dx = p1[0] - p0[0];
    var dy = p1[1] - p0[1];
    var len = Math.hypot(dx, dy) || 1;
    return [dx / len, dy / len];
  }

  function nearestS(x, y) {
    var best = 0;
    var bestD = Infinity;
    var pts = CL.pts;
    for (var i = 0; i < pts.length; i++) {
      var dx = pts[i][0] - x;
      var dy = pts[i][1] - y;
      var d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    // Refine between neighbours by projecting onto the two adjacent segments.
    var n = pts.length;
    var a = pts[best];
    var b = pts[(best + 1) % n];
    var c = pts[(best - 1 + n) % n];
    var s = CL.cum[best];
    var dab = project(a, b, x, y);
    var dca = project(c, a, x, y);
    var useB = dab.d < dca.d;
    var seg = useB ? [a, b] : [c, a];
    var pr = useB ? dab : dca;
    var sBase = useB ? CL.cum[best] : CL.cum[(best - 1 + n) % n];
    var segLen = Math.hypot(seg[1][0] - seg[0][0], seg[1][1] - seg[0][1]) || 1;
    s = wrapS(sBase + pr.t * segLen);
    var np = pointAt(s);
    var tan = tangentAt(s);
    var vx = x - np[0];
    var vy = y - np[1];
    // Lateral offset: positive = right of the direction of travel.
    var lateral = tan[0] * vy - tan[1] * vx;
    var dist = Math.hypot(vx, vy);
    return { s: s, lateral: lateral, dist: dist, point: np, tangent: tan };
  }

  function project(a, b, x, y) {
    var abx = b[0] - a[0];
    var aby = b[1] - a[1];
    var len2 = abx * abx + aby * aby || 1;
    var t = ((x - a[0]) * abx + (y - a[1]) * aby) / len2;
    t = Math.max(0, Math.min(1, t));
    var px = a[0] + abx * t;
    var py = a[1] + aby * t;
    var dx = x - px;
    var dy = y - py;
    return { t: t, d: dx * dx + dy * dy };
  }

  // The S-bend widens: half-width 23 px between these arc positions.
  var S_WIDE0 = wrapS(nearestS(530, 138).s - 10);
  var S_WIDE1 = wrapS(nearestS(655, 250).s + 10);

  function halfWidthAt(s) {
    return inRange(s, S_WIDE0, S_WIDE1) ? ROAD_HALF_WIDE : ROAD_HALF;
  }

  function inRange(s, a, b) {
    s = wrapS(s); a = wrapS(a); b = wrapS(b);
    if (a <= b) return s >= a && s <= b;
    return s >= a || s <= b;
  }

  // Lap gates, in order after the finish line: past the west hairpin, past the
  // S-bend, at the east return. A lap only counts after all three, in sequence.
  var GATES = [
    nearestS(150, 165).s,
    nearestS(655, 250).s,
    nearestS(690, 300).s
  ];

  // A gate is a finite segment across the drivable corridor at its arc
  // position: road width plus the curb tolerance, so a car must actually
  // drive through the gate on the road — crossing the same arc position on
  // the salt flats, or cutting the infield, does not count. The finish line
  // is gate 0 in the same sense (arc position 0).
  function gateSegment(s) {
    var p = pointAt(s);
    var tan = tangentAt(s);
    var half = halfWidthAt(s) + 4;
    var nx = -tan[1];
    var ny = tan[0];
    return {
      ax: p[0] - nx * half, ay: p[1] - ny * half,
      bx: p[0] + nx * half, by: p[1] + ny * half,
      tangent: tan
    };
  }

  // A car whose centre is inside a pond is in the water, not on a shoulder:
  // the ponds are never part of the drivable surface.
  function pointInPond(x, y) {
    for (var i = 0; i < PONDS.length; i++) {
      var p = PONDS[i];
      var dx = (x - p.x) / p.rx;
      var dy = (y - p.y) / p.ry;
      if (dx * dx + dy * dy <= 1) return true;
    }
    return false;
  }

  // The wet patch: the inside lane of the S-bend's first (right-hand) curve.
  // Inside of a right-hander is the right of travel = positive lateral.
  var WET_S0 = nearestS(545, 145).s;
  var WET_S1 = nearestS(600, 215).s;

  // Inner fraction of the road that is wet, by lap: a narrow damp apex on lap 1,
  // the inner third on lap 2, the inner half on lap 3.
  function wetFraction(lap) {
    if (lap <= 1) return 0.15;
    if (lap === 2) return 0.34;
    return 0.5;
  }

  function isWet(s, lateral, lap) {
    if (!inRange(s, WET_S0, WET_S1)) return false;
    var half = halfWidthAt(s);
    var wetW = wetFraction(lap) * half * 2;
    // Wet only on the asphalt inside lane: the spill ends at the inside
    // road edge, so salt beyond the shoulder is never wet.
    return lateral >= half - wetW && lateral <= half;
  }

  function inSBend(s) {
    return inRange(s, WET_S0, WET_S1);
  }

  // Corner speed profile: how fast the road can be taken at each arc position,
  // from the heading change over a 60 px window. Tuned so the hairpin wants
  // about 40 km/h and the sweepers stay near flat out.
  var speedProfile = (function () {
    var prof = new Float32Array(CL.pts.length);
    for (var i = 0; i < CL.pts.length; i++) {
      var s = CL.cum[i];
      var t0 = tangentAt(s - 30);
      var t1 = tangentAt(s + 30);
      var dot = Math.max(-1, Math.min(1, t0[0] * t1[0] + t0[1] * t1[1]));
      var dh = Math.acos(dot);
      prof[i] = Math.max(34, Math.min(100, 100 - 95 * Math.pow(dh, 1.5)));
    }
    // Smooth once over ~30 px of arc so the target speed never jumps
    // between the S-bend's two apices and the AI stops hunting brake/throttle.
    // (One narrow pass: the corners themselves must stay slow.)
    for (var pass = 0; pass < 1; pass++) {
      var sm = new Float32Array(CL.pts.length);
      var n = CL.pts.length;
      for (var j = 0; j < n; j++) {
        var sum = 0;
        var cnt = 0;
        for (var k = -5; k <= 5; k++) {
          sum += prof[(j + k + n) % n];
          cnt++;
        }
        sm[j] = sum / cnt;
      }
      prof = sm;
    }
    // The S-bend is a fast corner on dry salt: raise its floor so a dry car
    // takes it near 72 px/s (86 km/h) and the wet inside, capped at 55, is a
    // real penalty instead of hiding under the corner limit.
    for (var j = 0; j < CL.pts.length; j++) {
      if (CL.cum[j] >= 840 && CL.cum[j] <= 1160) prof[j] = Math.max(prof[j], 72);
    }
    return prof;
  })();

  function cornerSpeedAt(s) {
    return speedProfile[indexAt(s)];
  }

  NS.track = {
    total: CL.total,
    points: CL.pts,
    cum: CL.cum,
    waypoints: WAYPOINTS,
    roadHalf: ROAD_HALF,
    roadHalfWide: ROAD_HALF_WIDE,
    finishX: FINISH_X,
    finishY: FINISH_Y,
    ponds: PONDS,
    wheel: WHEEL,
    gates: GATES,
    wetS0: WET_S0,
    wetS1: WET_S1,
    wrapS: wrapS,
    pointAt: pointAt,
    tangentAt: tangentAt,
    nearestS: nearestS,
    halfWidthAt: halfWidthAt,
    cornerSpeedAt: cornerSpeedAt,
    wetFraction: wetFraction,
    isWet: isWet,
    inSBend: inSBend,
    inRange: inRange,
    gateSegment: gateSegment,
    pointInPond: pointInPond
  };
})(typeof window !== 'undefined' ? window : globalThis);
