// Brine Circuit — canvas rendering. Logical canvas 768 x 480, HUD band on top
// (y 0-64), the whole circuit below it. Everything is drawn from the race
// state; nothing is loaded from the network.
(function (global) {
  'use strict';

  var NS = global.BrineCircuit || (global.BrineCircuit = {});
  var track = NS.track;
  var driving = NS.driving;
  var raceNS = NS.race;

  var W = 768;
  var H = 480;
  var HUD_H = 64;

  var LAND = '#ede6d0';
  var ASPHALT = '#393447';
  var EDGE = '#f7f1de';
  var HUD_BG = '#171d2b';
  var INK = '#f5efe0';
  var MUTED = '#9aa3b2';
  var PLAYER_YELLOW = '#ffd447';
  var ORANGE = '#ff7a1a';

  // Deterministic speckle for the salt flats (fixed table, no Math.random).
  var SPECKLE = [];
  (function () {
    var a = 1234567;
    for (var i = 0; i < 160; i++) {
      a = (a * 1103515245 + 12345) & 0x7fffffff;
      SPECKLE.push([(a % 760) + 4, 70 + ((a >> 7) % 400), (a >> 14) % 3 + 1]);
    }
  })();

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function strokeCentreline(ctx, width, style, dash) {
    var pts = track.points;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = width;
    ctx.strokeStyle = style;
    if (dash) ctx.setLineDash(dash); else ctx.setLineDash([]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // The road as a ribbon whose width follows the physics: the same
  // halfWidthAt the cars drive on, edge first, then asphalt on top, so the
  // painted road, its edges and the wet spill never disagree about where
  // the road is. The centre dashes stay a plain centreline stroke.
  function drawRoad(ctx) {
    var step = 6;
    var total = track.total;
    function ribbon(extra, style) {
      var left = [];
      var right = [];
      for (var s = 0; s < total; s += step) {
        var p = track.pointAt(s);
        var tan = track.tangentAt(s);
        var half = track.halfWidthAt(s) + extra;
        var nx = -tan[1];
        var ny = tan[0];
        left.push([p[0] + nx * half, p[1] + ny * half]);
        right.push([p[0] - nx * half, p[1] - ny * half]);
      }
      ctx.fillStyle = style;
      ctx.beginPath();
      ctx.moveTo(left[0][0], left[0][1]);
      for (var i = 1; i < left.length; i++) ctx.lineTo(left[i][0], left[i][1]);
      for (var j = right.length - 1; j >= 0; j--) ctx.lineTo(right[j][0], right[j][1]);
      ctx.closePath();
      ctx.fill();
    }
    ribbon(4, EDGE);
    ribbon(0, ASPHALT);
  }

  function drawPonds(ctx) {
    for (var i = 0; i < track.ponds.length; i++) {
      var p = track.ponds[i];
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.rx, p.ry, 0, 0, Math.PI * 2);
      ctx.fill();
      // A darker inner sheen and a few pale glints.
      ctx.fillStyle = 'rgba(0,0,0,0.08)';
      ctx.beginPath();
      ctx.ellipse(p.x - p.rx * 0.15, p.y + p.ry * 0.2, p.rx * 0.7, p.ry * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      for (var g = 0; g < 4; g++) {
        var gx = p.x - p.rx * 0.5 + g * p.rx * 0.32;
        var gy = p.y - p.ry * 0.35 + (g % 2) * p.ry * 0.3;
        ctx.fillRect(gx, gy, 7, 2);
      }
      // A sandy bank around each pond, so neighbouring ponds read as
      // separate pools instead of one merged sheet of water.
      ctx.strokeStyle = '#d8c9a0';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.rx + 2, p.ry + 2, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawChannel(ctx) {
    // The brine channel from the wheel to the spill, drawn after the road
    // and the spill so it visibly meets the wet patch instead of being
    // painted over by the asphalt.
    var w = track.wheel;
    ctx.strokeStyle = 'rgba(127,168,184,0.85)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(w.x - 18, w.y + 14);
    ctx.quadraticCurveTo(620, 205, 602, 208);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w.x - 18, w.y + 14);
    ctx.quadraticCurveTo(620, 205, 602, 208);
    ctx.stroke();
  }

  function drawWheel(ctx, angle) {
    var w = track.wheel;
    // Supports.
    ctx.fillStyle = '#5b4a3a';
    ctx.fillRect(w.x - 4, w.y + w.r - 2, 8, 12);
    // The wheel itself: orange rim, eight flat paddle blades, dark hub.
    ctx.save();
    ctx.translate(w.x, w.y);
    ctx.rotate(angle);
    ctx.fillStyle = ORANGE;
    ctx.beginPath();
    ctx.arc(0, 0, w.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#c85a08';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, w.r - 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#ffd9ad';
    for (var i = 0; i < 8; i++) {
      var a = (i / 8) * Math.PI * 2;
      ctx.save();
      ctx.rotate(a);
      // One flat blade at the rim, long side across the spoke: a paddle
      // that scoops, not a spoke of a disc.
      ctx.fillRect(w.r - 9.5, -5, 5, 10);
      ctx.restore();
    }
    ctx.restore();
    ctx.fillStyle = '#3a2c22';
    ctx.beginPath();
    ctx.arc(w.x, w.y, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawCurbs(ctx, s0, s1) {
    var step = 13;
    var n = Math.floor((s1 - s0) / step);
    for (var i = 0; i <= n; i++) {
      var s = s0 + i * step;
      var p = track.pointAt(s);
      var tan = track.tangentAt(s);
      var half = track.halfWidthAt(s) + 4;
      // Outside edge of the corner (negative lateral).
      var cx = p[0] + tan[1] * half;
      var cy = p[1] - tan[0] * half;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.atan2(tan[1], tan[0]));
      ctx.fillStyle = i % 2 === 0 ? ORANGE : '#ffffff';
      ctx.fillRect(-6, -3, 12, 6);
      ctx.restore();
    }
  }

  function drawChevrons(ctx) {
    // Three large chevrons outside the west hairpin, pointing up the road.
    ctx.fillStyle = ORANGE;
    var spots = [[54, 322], [52, 296], [54, 270]];
    for (var i = 0; i < spots.length; i++) {
      var x = spots[i][0];
      var y = spots[i][1];
      ctx.beginPath();
      ctx.moveTo(x - 12, y + 8);
      ctx.lineTo(x, y - 8);
      ctx.lineTo(x + 12, y + 8);
      ctx.lineTo(x + 5, y + 8);
      ctx.lineTo(x, y - 1);
      ctx.lineTo(x - 5, y + 8);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawSpill(ctx, lap) {
    var frac = track.wetFraction(lap);
    var s0 = track.wetS0;
    var s1 = track.wetS1;
    var step = 6;
    var left = [];
    var right = [];
    for (var s = s0; s <= s1; s += step) {
      var p = track.pointAt(s);
      var tan = track.tangentAt(s);
      var half = track.halfWidthAt(s);
      var wetW = frac * half * 2;
      // Inside lane = positive lateral: offset along (-tan[1], +tan[0]).
      var ix = -tan[1];
      var iy = tan[0];
      left.push([p[0] + ix * (half - wetW), p[1] + iy * (half - wetW)]);
      right.push([p[0] + ix * half, p[1] + iy * half]);
    }
    ctx.fillStyle = 'rgba(96,148,168,0.9)';
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (var a = 1; a < left.length; a++) ctx.lineTo(left[a][0], left[a][1]);
    for (var b = right.length - 1; b >= 0; b--) ctx.lineTo(right[b][0], right[b][1]);
    ctx.closePath();
    ctx.fill();
    // Three broad curved ripples across the patch.
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 2;
    for (var r = 0; r < 3; r++) {
      var rs = s0 + ((r + 1) / 4) * (s1 - s0);
      var rp = track.pointAt(rs);
      var rt = track.tangentAt(rs);
      var rh = track.halfWidthAt(rs);
      var rw = frac * rh * 2;
      ctx.beginPath();
      ctx.moveTo(rp[0] - rt[1] * (rh - rw) + rt[0] * -8, rp[1] + rt[0] * (rh - rw) + rt[1] * -8);
      ctx.quadraticCurveTo(
        rp[0] - rt[1] * (rh - rw / 2), rp[1] + rt[0] * (rh - rw / 2),
        rp[0] - rt[1] * rh + rt[0] * 8, rp[1] + rt[0] * rh + rt[1] * 8);
      ctx.stroke();
    }
    // Spill marker at corner entry: a droplet sign on a post on the
    // outside verge, so the hazard reads at thumbnail size.
    var ms = track.wrapS(s0 - 34);
    var mp = track.pointAt(ms);
    var mt = track.tangentAt(ms);
    var mx = mp[0] + mt[1] * (track.halfWidthAt(ms) + 13);
    var my = mp[1] - mt[0] * (track.halfWidthAt(ms) + 13);
    var ox = mt[1];
    var oy = -mt[0];
    ctx.strokeStyle = '#5b4a3a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(mx + ox * 9, my + oy * 9);
    ctx.lineTo(mx + ox * 20, my + oy * 20);
    ctx.stroke();
    ctx.fillStyle = '#2f7ea8';
    ctx.beginPath();
    ctx.arc(mx, my, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(mx, my - 6);
    ctx.lineTo(mx + 4.5, my + 1);
    ctx.arc(mx, my + 1, 4.5, 0, Math.PI, false);
    ctx.lineTo(mx, my - 6);
    ctx.closePath();
    ctx.fill();
  }

  function drawFinish(ctx) {
    var x = track.finishX;
    var y = track.finishY;
    var half = track.halfWidthAt(0);
    var cols = 2;
    var rows = 6;
    var cw = 10 / cols;
    var ch = (half * 2) / rows;
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#111111' : '#ffffff';
        ctx.fillRect(x - 5 + c * cw, y - half + r * ch, cw, ch);
      }
    }
    // Two short orange timing posts outside the stripe.
    ctx.fillStyle = ORANGE;
    ctx.fillRect(x - 4, y - half - 12, 8, 9);
    ctx.fillRect(x - 4, y + half + 3, 8, 9);
  }

  function drawGridSlots(ctx) {
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    for (var i = 0; i < 4; i++) {
      var total = track.total;
      var row = i < 2 ? 0 : 1;
      var col = i % 2;
      var u = total - (row === 0 ? 60 : 120);
      var p = track.pointAt(u);
      var tan = track.tangentAt(u);
      var lateral = col === 0 ? 11 : -11;
      var cx = p[0] - tan[1] * lateral;
      var cy = p[1] + tan[0] * lateral;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.atan2(tan[1], tan[0]));
      ctx.fillRect(-8, -2, 16, 4);
      ctx.restore();
    }
  }

  function drawCar(ctx, car) {
    // Soft shadow.
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(car.x + 1, car.y + 3, 12, 7, car.heading, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(car.x, car.y);
    ctx.rotate(car.heading);
    // Tyres.
    ctx.fillStyle = '#1c1a20';
    ctx.fillRect(-9, -8, 7, 3.5);
    ctx.fillRect(3, -8, 7, 3.5);
    ctx.fillRect(-9, 4.5, 7, 3.5);
    ctx.fillRect(3, 4.5, 7, 3.5);
    // Body: 23 x 13, nose at +x. The player gets a dark outline, so the
    // yellow body reads as a two-tone silhouette at thumbnail size.
    ctx.fillStyle = car.color;
    rr(ctx, -11, -6.5, 22, 13, 4);
    ctx.fill();
    if (car.isPlayer) {
      ctx.strokeStyle = '#171d2b';
      ctx.lineWidth = 1.5;
      rr(ctx, -11, -6.5, 22, 13, 4);
      ctx.stroke();
    }
    // White nose stripe.
    ctx.fillStyle = car.stripe;
    ctx.fillRect(6, -6.5, 5, 13);
    // Rear wing.
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(-12, -6, 2.5, 12);
    // Black cockpit.
    ctx.fillStyle = '#14121a';
    rr(ctx, -3, -3.5, 7, 7, 3);
    ctx.fill();
    ctx.restore();
    // A small chevron floating above the player's car, pointing down at it.
    if (car.isPlayer) {
      ctx.fillStyle = PLAYER_YELLOW;
      ctx.strokeStyle = '#171d2b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(car.x - 6, car.y - 17);
      ctx.lineTo(car.x + 6, car.y - 17);
      ctx.lineTo(car.x, car.y - 11);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  function drawParticles(ctx, particles) {
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      ctx.globalAlpha = Math.max(0, Math.min(0.8, p.life * 2));
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawHUD(ctx, race, pos, screen) {
    var player = race.player;
    ctx.fillStyle = HUD_BG;
    ctx.fillRect(0, 0, W, HUD_H);
    ctx.textBaseline = 'alphabetic';

    // LAP
    ctx.fillStyle = MUTED;
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('LAP', 22, 20);
    ctx.fillStyle = INK;
    ctx.font = '700 31px system-ui, sans-serif';
    var lapShown = player.finished ? raceNS.TOTAL_LAPS : Math.min(race.lap, raceNS.TOTAL_LAPS);
    ctx.fillText(lapShown + '/' + raceNS.TOTAL_LAPS, 22, 51);

    // POSITION
    ctx.fillStyle = MUTED;
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.fillText('POSITION', 147, 20);
    ctx.fillStyle = PLAYER_YELLOW;
    ctx.font = '700 31px system-ui, sans-serif';
    var p = pos.of[player.name] || 4;
    ctx.fillText(p + '/4', 147, 51);
    // Small yellow car silhouette beside it, marking the player.
    ctx.save();
    ctx.translate(208, 40);
    ctx.fillStyle = PLAYER_YELLOW;
    rr(ctx, -8, -4.5, 16, 9, 3);
    ctx.fill();
    ctx.fillStyle = '#14121a';
    rr(ctx, -2, -2.5, 5, 5, 2);
    ctx.fill();
    ctx.restore();

    // RACE TIME, centred: the one displayed time (0 before the launch
    // crossing, the split total after the finish).
    ctx.fillStyle = MUTED;
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('RACE TIME', 390, 20);
    ctx.fillStyle = INK;
    ctx.font = '700 27px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillText(raceNS.formatTime(raceNS.displayTime(race)), 390, 51);

    // SPEED, right aligned (leaving room for the pause button).
    ctx.fillStyle = MUTED;
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('SPEED', 700, 20);
    ctx.fillStyle = INK;
    ctx.font = '700 34px system-ui, sans-serif';
    ctx.fillText(String(driving.kmh(player.speed)), 652, 51);
    ctx.font = '700 15px system-ui, sans-serif';
    ctx.fillStyle = MUTED;
    ctx.fillText('km/h', 700, 51);

    // Pause button, top right — only while a race is actually in progress.
    // It is not drawn on the title screen or over the results panel, where
    // it would be dead or would overlap the restart button.
    var resultsShowing = player.finished && player.speed < 3;
    if ((screen === 'racing' || screen === 'countdown' || screen === 'paused') && !resultsShowing) {
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      rr(ctx, 716, 14, 40, 36, 6);
      ctx.fill();
      ctx.fillStyle = INK;
      ctx.fillRect(730, 24, 4, 16);
      ctx.fillRect(738, 24, 4, 16);
    }
  }

  function button(ctx, x, y, w, h, label, font) {
    ctx.fillStyle = PLAYER_YELLOW;
    rr(ctx, x, y, w, h, 8);
    ctx.fill();
    ctx.fillStyle = '#171d2b';
    ctx.font = font || '700 20px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + w / 2, y + h / 2 + 1);
    ctx.textBaseline = 'alphabetic';
    return { id: label, x: x, y: y, w: w, h: h };
  }

  function drawTitle(ctx, best) {
    ctx.fillStyle = 'rgba(10,14,24,0.62)';
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = INK;
    ctx.font = '700 46px system-ui, sans-serif';
    ctx.fillText('BRINE CIRCUIT', 384, 150);
    ctx.fillStyle = PLAYER_YELLOW;
    ctx.font = '700 17px system-ui, sans-serif';
    ctx.fillText('Three laps around the saltworks', 384, 182);
    ctx.fillStyle = INK;
    ctx.font = '400 15px system-ui, sans-serif';
    ctx.fillText('Cut the wet inside line — or stay wide and keep your grip.', 384, 212);
    ctx.fillText('W / Up: throttle   S / Down: brake   A D / arrows: steer   R: restart', 384, 240);
    ctx.fillText('P: pause    M: mute', 384, 262);
    if (best > 0) {
      ctx.fillStyle = MUTED;
      ctx.font = '400 14px system-ui, sans-serif';
      ctx.fillText('Best time: ' + raceNS.formatTime(best), 384, 288);
    }
    return [button(ctx, 294, 318, 180, 48, 'START')];
  }

  function drawCountdown(ctx, race) {
    var n = Math.ceil(race.countdown);
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(10,14,24,0.45)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = INK;
    ctx.font = '700 84px system-ui, sans-serif';
    ctx.fillText(String(Math.max(1, n)), 384, 290);
    ctx.fillStyle = PLAYER_YELLOW;
    ctx.font = '700 20px system-ui, sans-serif';
    ctx.fillText('GET READY', 384, 330);
    // Start lights.
    for (var i = 0; i < 3; i++) {
      ctx.fillStyle = i < 3 - n + 1 ? '#ff3b30' : 'rgba(255,255,255,0.25)';
      ctx.beginPath();
      ctx.arc(354 + i * 30, 200, 11, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawGo(ctx) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#7ee787';
    ctx.font = '700 64px system-ui, sans-serif';
    ctx.fillText('GO!', 384, 290);
  }

  function drawPaused(ctx) {
    ctx.fillStyle = 'rgba(10,14,24,0.6)';
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = INK;
    ctx.font = '700 40px system-ui, sans-serif';
    ctx.fillText('PAUSED', 384, 240);
    ctx.font = '400 16px system-ui, sans-serif';
    ctx.fillText('Click anywhere or press P to resume', 384, 272);
    return [button(ctx, 294, 300, 180, 44, 'RESUME', '700 18px system-ui, sans-serif')];
  }

  function drawResults(ctx, race, pos, best, muted) {
    var player = race.player;
    var shown = raceNS.displaySplits(player);
    var place = player.finishPlace || pos.of[player.name] || 4;
    var words = ['1ST', '2ND', '3RD', '4TH'][place - 1];
    var px = 224;
    var py = 132;
    var pw = 320;
    var ph = 236;
    ctx.fillStyle = 'rgba(23,29,43,0.96)';
    rr(ctx, px, py, pw, ph, 12);
    ctx.fill();
    ctx.strokeStyle = PLAYER_YELLOW;
    ctx.lineWidth = 2;
    rr(ctx, px, py, pw, ph, 12);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = PLAYER_YELLOW;
    ctx.font = '700 34px system-ui, sans-serif';
    ctx.fillText(words + ' PLACE', 384, py + 46);
    ctx.fillStyle = INK;
    ctx.font = '700 24px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillText(raceNS.formatTime(shown.total), 384, py + 80);
    ctx.font = '700 16px system-ui, sans-serif';
    ctx.fillStyle = '#d7dce6';
    for (var i = 0; i < shown.splits.length; i++) {
      ctx.fillText('Lap ' + (i + 1) + '   ' + raceNS.formatTime(shown.splits[i]), 384, py + 108 + i * 22);
    }
    ctx.font = '400 13px system-ui, sans-serif';
    ctx.fillStyle = MUTED;
    var foot = (best > 0 ? 'Best ' + raceNS.formatTime(best) + '  ·  ' : '') + 'Sound ' + (muted ? 'muted (M)' : 'on (M)');
    ctx.fillText(foot, 384, py + 180);
    return [button(ctx, 294, py + 192, 180, 36, 'RACE AGAIN', '700 16px system-ui, sans-serif')];
  }

  function drawFinalLap(ctx) {
    ctx.fillStyle = 'rgba(23,29,43,0.9)';
    rr(ctx, 415, 307, 110, 26, 13);
    ctx.fill();
    ctx.fillStyle = PLAYER_YELLOW;
    ctx.font = '700 14px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('FINAL LAP', 470, 321);
    ctx.textBaseline = 'alphabetic';
  }

  // Draw one frame. Returns the clickable buttons on screen (canvas coords).
  // `muted` reports the sound state for the results panel.
  function draw(ctx, race, screen, best, muted) {
    var pos = raceNS.positions(race);
    ctx.fillStyle = LAND;
    ctx.fillRect(0, 0, W, H);
    for (var i = 0; i < SPECKLE.length; i++) {
      var sp = SPECKLE[i];
      ctx.fillStyle = 'rgba(120,100,60,0.10)';
      ctx.fillRect(sp[0], sp[1], sp[2], sp[2]);
    }
    drawPonds(ctx);
    drawWheel(ctx, race.wheelAngle);
    drawRoad(ctx);
    strokeCentreline(ctx, 2, 'rgba(255,255,255,0.22)', [14, 18]);
    // Curbs at the hairpin and at the S-bend entry.
    drawCurbs(ctx, track.wrapS(track.gates[0] - 150), track.gates[0]);
    drawCurbs(ctx, track.wrapS(track.wetS0 - 60), track.wetS0);
    drawChevrons(ctx);
    drawSpill(ctx, race.wetLap);
    drawChannel(ctx);
    drawFinish(ctx);
    if (screen === 'title' || (screen === 'countdown')) drawGridSlots(ctx);
    drawParticles(ctx, race.particles);
    for (var c = 0; c < race.cars.length; c++) {
      if (race.cars[c].retired) ctx.globalAlpha = 0.45;
      drawCar(ctx, race.cars[c]);
      ctx.globalAlpha = 1;
    }

    drawHUD(ctx, race, pos, screen);

    var resultsShowing = race.player.finished && race.player.speed < 3;
    var pauseLive = (screen === 'racing' || screen === 'countdown' || screen === 'paused') && !resultsShowing;
    var buttons = pauseLive ? [{ id: 'pause', x: 716, y: 14, w: 40, h: 36 }] : [];
    if (screen === 'title') buttons = buttons.concat(drawTitle(ctx, best));
    else if (screen === 'countdown') drawCountdown(ctx, race);
    else if (screen === 'paused') buttons = buttons.concat(drawPaused(ctx));
    if (race.goFlash > 0 && screen === 'racing') drawGo(ctx);
    if (race.lap === 3 && !race.player.finished && screen === 'racing') drawFinalLap(ctx);
    if (resultsShowing) {
      buttons = buttons.concat(drawResults(ctx, race, pos, best, muted));
    }
    return buttons;
  }

  NS.render = {
    W: W, H: H, HUD_H: HUD_H,
    draw: draw
  };
})(typeof window !== 'undefined' ? window : globalThis);
