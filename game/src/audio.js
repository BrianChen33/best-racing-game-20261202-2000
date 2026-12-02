// Brine Circuit — synthesised sound, no audio files: an engine tone whose
// pitch follows speed, a filtered hiss on wet salt, and a short finish chord.
// WebAudio starts on the first Start click or keypress; the game stays fully
// readable with the sound muted.
(function (global) {
  'use strict';

  var NS = global.BrineCircuit || (global.BrineCircuit = {});

  var audio = {
    ctx: null,
    master: null,
    engineOsc: null,
    engineGain: null,
    engineFilter: null,
    hissSrc: null,
    hissGain: null,
    muted: false,
    started: false
  };

  function ensure() {
    if (audio.started) return true;
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return false;
    try {
      var ctx = new AC();
      audio.ctx = ctx;
      audio.master = ctx.createGain();
      audio.master.gain.value = audio.muted ? 0 : 0.5;
      audio.master.connect(ctx.destination);

      // Engine: a sawtooth through a low-pass, pitch follows speed.
      audio.engineOsc = ctx.createOscillator();
      audio.engineOsc.type = 'sawtooth';
      audio.engineOsc.frequency.value = 55;
      audio.engineFilter = ctx.createBiquadFilter();
      audio.engineFilter.type = 'lowpass';
      audio.engineFilter.frequency.value = 420;
      audio.engineGain = ctx.createGain();
      audio.engineGain.gain.value = 0;
      audio.engineOsc.connect(audio.engineFilter);
      audio.engineFilter.connect(audio.engineGain);
      audio.engineGain.connect(audio.master);
      audio.engineOsc.start();

      // Wet hiss: looped noise through a band-pass.
      var len = ctx.sampleRate;
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var data = buf.getChannelData(0);
      for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      audio.hissSrc = ctx.createBufferSource();
      audio.hissSrc.buffer = buf;
      audio.hissSrc.loop = true;
      var hissFilter = ctx.createBiquadFilter();
      hissFilter.type = 'bandpass';
      hissFilter.frequency.value = 5200;
      hissFilter.Q.value = 0.8;
      audio.hissGain = ctx.createGain();
      audio.hissGain.gain.value = 0;
      audio.hissSrc.connect(hissFilter);
      hissFilter.connect(audio.hissGain);
      audio.hissGain.connect(audio.master);
      audio.hissSrc.start();

      audio.started = true;
      return true;
    } catch (e) {
      return false;
    }
  }

  function update(speed, wet, racing) {
    if (!audio.started || !audio.ctx) return;
    var t = audio.ctx.currentTime;
    var kmh = speed * 1.2;
    audio.engineOsc.frequency.setTargetAtTime(55 + kmh * 1.15, t, 0.08);
    audio.engineFilter.frequency.setTargetAtTime(380 + kmh * 6, t, 0.1);
    audio.engineGain.gain.setTargetAtTime(racing && speed > 2 ? 0.055 : 0, t, 0.1);
    var hiss = wet && speed > 25 && racing ? 0.035 : 0;
    audio.hissGain.gain.setTargetAtTime(hiss, t, 0.1);
  }

  function finishChord() {
    if (!audio.started || !audio.ctx) return;
    var ctx = audio.ctx;
    var notes = [523.25, 659.25, 783.99];
    for (var i = 0; i < notes.length; i++) {
      var osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = notes[i];
      var g = ctx.createGain();
      var t0 = ctx.currentTime + i * 0.09;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.12, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.9);
      osc.connect(g);
      g.connect(audio.master);
      osc.start(t0);
      osc.stop(t0 + 1);
    }
  }

  function setMuted(m) {
    audio.muted = m;
    if (audio.master && audio.ctx) {
      audio.master.gain.setTargetAtTime(m ? 0 : 0.5, audio.ctx.currentTime, 0.05);
    }
  }

  NS.audio = {
    ensure: ensure,
    update: update,
    finishChord: finishChord,
    setMuted: setMuted,
    isMuted: function () { return audio.muted; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
