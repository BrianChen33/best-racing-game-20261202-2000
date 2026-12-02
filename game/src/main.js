// Brine Circuit — boot and the one loop. Input is read every frame, the race
// advances in fixed 1/60 s steps, and the renderer paints what is there.
// Screens: title, countdown, racing, paused. The results panel appears over
// the race once the player has finished and rolled to a stop.
//
// ?seed=N fixes the race. ?shot=cover|wet|final|finish (with &seed=N) stages
// that scene instead of running the loop, paints it twice and sets
// window.__shotReady for a screenshot, with the frame's own numbers in
// window.__shotInfo.
(function (global) {
  'use strict';

  var NS = global.BrineCircuit || (global.BrineCircuit = {});
  var raceNS = NS.race;

  var STEP = raceNS.STEP;
  var MAX_FRAME = 0.25;
  var BEST_KEY = 'brine-circuit-best';

  var params = new URLSearchParams(global.location.search);
  var shot = params.get('shot');
  var seedParam = Number.parseInt(params.get('seed') || '', 10);
  var seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var status = document.getElementById('status');

  // The canvas is 768 x 480 logical; scale it to the window, keeping the
  // aspect, so the game looks the same at any window size.
  function fitCanvas() {
    var scale = Math.min(global.innerWidth / 768, global.innerHeight / 480);
    canvas.style.width = Math.floor(768 * scale) + 'px';
    canvas.style.height = Math.floor(480 * scale) + 'px';
  }
  global.addEventListener('resize', fitCanvas);
  fitCanvas();

  function readBest() {
    try { return Number.parseFloat(global.localStorage.getItem(BEST_KEY) || '0') || 0; }
    catch (e) { return 0; }
  }

  function saveBest(value) {
    try { global.localStorage.setItem(BEST_KEY, String(value)); }
    catch (e) { /* storage can be off: the best time then lasts this visit */ }
  }

  function runShot(name) {
    var race = raceNS.createRace(seed);
    var staged = NS.shots.stageShot(name, race);
    global.__shotInfo = {
      shot: name, seed: seed, ok: staged.ok, steps: staged.steps,
      why: staged.why, state: NS.shots.describe(race)
    };
    var screen = 'racing';
    var painted = 0;
    function paint() {
      NS.render.draw(ctx, race, screen, readBest());
      painted += 1;
      if (painted < 2) global.requestAnimationFrame(paint);
      else global.__shotReady = true;
    }
    global.requestAnimationFrame(paint);
  }

  function runGame() {
    var race = raceNS.createRace(seed);
    var screen = 'title';
    var best = readBest();
    var keys = {};
    var buttons = [];
    var accumulator = 0;
    var last = global.performance.now();
    var chordPlayed = false;

    function announce(message) { status.textContent = message; }

    function startRace() {
      race = raceNS.createRace(seed);
      screen = 'countdown';
      chordPlayed = false;
      NS.audio.ensure();
      announce('Race starting. Three laps.');
    }

    function togglePause() {
      if (screen === 'racing' || screen === 'countdown') {
        screen = 'paused';
        race.paused = true;
        announce('Paused.');
      } else if (screen === 'paused') {
        screen = race.mode === 'countdown' ? 'countdown' : 'racing';
        race.paused = false;
        announce('Racing.');
      }
    }

    function readInput() {
      var up = keys['KeyW'] || keys['ArrowUp'];
      var down = keys['KeyS'] || keys['ArrowDown'];
      var left = keys['KeyA'] || keys['ArrowLeft'];
      var right = keys['KeyD'] || keys['ArrowRight'];
      return {
        throttle: !!up,
        brake: !!down,
        steerTarget: (left ? -1 : 0) + (right ? 1 : 0)
      };
    }

    function handleClick(clientX, clientY) {
      var rect = canvas.getBoundingClientRect();
      var x = (clientX - rect.left) * (768 / rect.width);
      var y = (clientY - rect.top) * (480 / rect.height);
      for (var i = 0; i < buttons.length; i++) {
        var b = buttons[i];
        if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
          if (b.id === 'START' && screen === 'title') startRace();
          else if (b.id === 'RESUME' && screen === 'paused') togglePause();
          else if (b.id === 'RACE AGAIN' && race.player.finished) startRace();
          else if (b.id === 'pause' && (screen === 'racing' || screen === 'countdown' || screen === 'paused')) togglePause();
          return;
        }
      }
      if (screen === 'title') startRace();
    }

    canvas.addEventListener('click', function (e) { handleClick(e.clientX, e.clientY); });

    global.addEventListener('keydown', function (e) {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].indexOf(e.code) >= 0) e.preventDefault();
      if (e.repeat) return;
      keys[e.code] = true;
      NS.audio.ensure();
      if (e.code === 'KeyR') { startRace(); return; }
      if (e.code === 'KeyP' || e.code === 'Escape') { togglePause(); return; }
      if (e.code === 'KeyM') { NS.audio.setMuted(!NS.audio.isMuted()); return; }
      if ((e.code === 'Space' || e.code === 'Enter') && screen === 'title') startRace();
      else if ((e.code === 'Space' || e.code === 'Enter') && screen === 'paused') togglePause();
      else if ((e.code === 'Space' || e.code === 'Enter') && race.player.finished && race.player.speed < 3) startRace();
    });
    global.addEventListener('keyup', function (e) { keys[e.code] = false; });

    global.document.addEventListener('visibilitychange', function () {
      if (global.document.hidden && screen === 'racing') togglePause();
    });

    function frame(now) {
      global.requestAnimationFrame(frame);
      accumulator += Math.min((now - last) / 1000, MAX_FRAME);
      last = now;
      if (screen === 'countdown' || screen === 'racing') {
        var input = screen === 'racing' ? readInput() : null;
        while (accumulator >= STEP && (screen === 'countdown' || screen === 'racing')) {
          raceNS.stepRace(race, STEP, input);
          accumulator -= STEP;
          if (screen === 'countdown' && race.mode === 'racing') screen = 'racing';
        }
        if (race.player.finished && !chordPlayed) {
          chordPlayed = true;
          NS.audio.finishChord();
          var shown = raceNS.displaySplits(race.player);
          if (!best || shown.total < best) { best = shown.total; saveBest(best); }
          announce('Finished. ' + raceNS.formatTime(shown.total) + '.');
        }
        NS.audio.update(race.player.speed, race.player.wet, screen === 'racing');
      } else {
        accumulator = 0;
      }
      buttons = NS.render.draw(ctx, race, screen, best);
    }

    announce('Brine Circuit. Press Space or click Start to race.');
    global.requestAnimationFrame(frame);
  }

  if (shot) runShot(shot);
  else runGame();
})(typeof window !== 'undefined' ? window : globalThis);
