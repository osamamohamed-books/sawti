/* صوتي — DSP core (works in browser, worker, and Node) */
(function (global) {
  'use strict';
  var EPS = 1e-12;

  /* ---------------- FFT (radix-2, iterative) ---------------- */
  function FFT(n) {
    this.n = n;
    this.rev = new Uint32Array(n);
    var bits = Math.round(Math.log(n) / Math.LN2);
    for (var i = 0; i < n; i++) {
      var x = i, r = 0;
      for (var b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; }
      this.rev[i] = r;
    }
    this.cos = new Float32Array(n >> 1);
    this.sin = new Float32Array(n >> 1);
    for (var k = 0; k < (n >> 1); k++) {
      this.cos[k] = Math.cos(-2 * Math.PI * k / n);
      this.sin[k] = Math.sin(-2 * Math.PI * k / n);
    }
  }
  FFT.prototype.transform = function (re, im) {
    var n = this.n, rev = this.rev, cosT = this.cos, sinT = this.sin;
    for (var i = 0; i < n; i++) {
      var j = rev[i];
      if (j > i) {
        var t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (var size = 2; size <= n; size <<= 1) {
      var half = size >> 1, step = n / size;
      for (var s = 0; s < n; s += size) {
        for (var m = 0, kk = 0; m < half; m++, kk += step) {
          var c = cosT[kk], sn = sinT[kk];
          var a = s + m, b = a + half;
          var tr = re[b] * c - im[b] * sn;
          var ti = re[b] * sn + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  };
  FFT.prototype.inverse = function (re, im) {
    var n = this.n;
    for (var i = 0; i < n; i++) im[i] = -im[i];
    this.transform(re, im);
    var inv = 1 / n;
    for (var j = 0; j < n; j++) { re[j] *= inv; im[j] = -im[j] * inv; }
  };

  /* ---------------- windows ---------------- */
  function hann(n) {
    var w = new Float32Array(n);
    for (var i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n);
    return w;
  }

  /* ---------------- biquads (RBJ cookbook) ---------------- */
  function biquadCoeffs(type, sr, f0, Q, gainDb) {
    var w0 = 2 * Math.PI * Math.min(f0, sr * 0.49) / sr;
    var cw = Math.cos(w0), sw = Math.sin(w0);
    var alpha = sw / (2 * Q);
    var A = Math.pow(10, (gainDb || 0) / 40);
    var b0, b1, b2, a0, a1, a2;
    if (type === 'highpass') {
      b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    } else if (type === 'lowpass') {
      b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    } else if (type === 'peaking') {
      b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
    } else if (type === 'highshelf') {
      var sq = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) + (A - 1) * cw + sq);
      b1 = -2 * A * ((A - 1) + (A + 1) * cw);
      b2 = A * ((A + 1) + (A - 1) * cw - sq);
      a0 = (A + 1) - (A - 1) * cw + sq;
      a1 = 2 * ((A - 1) - (A + 1) * cw);
      a2 = (A + 1) - (A - 1) * cw - sq;
    } else { // pass-through
      b0 = 1; b1 = 0; b2 = 0; a0 = 1; a1 = 0; a2 = 0;
    }
    return {
      b0: b0 / a0, b1: b1 / a0, b2: b2 / a0,
      a1: a1 / a0, a2: a2 / a0
    };
  }
  function applyBiquad(x, c) {
    var out = new Float32Array(x.length);
    var x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (var i = 0; i < x.length; i++) {
      var xn = x[i];
      var yn = c.b0 * xn + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      x2 = x1; x1 = xn; y2 = y1; y1 = yn;
      out[i] = yn;
    }
    return out;
  }

  /* ---------------- helpers ---------------- */
  function dbToLin(db) { return Math.pow(10, db / 20); }
  function linToDb(v) { return 20 * Math.log10(Math.max(v, EPS)); }

  function percentileDb(values, p) {
    // values: Float32Array/array of dB numbers
    var arr = Array.prototype.slice.call(values);
    arr.sort(function (a, b) { return a - b; });
    if (!arr.length) return -120;
    var idx = Math.min(arr.length - 1, Math.max(0, Math.round(p * (arr.length - 1))));
    return arr[idx];
  }

  function frameRmsDb(x, sr, frameMs, hopMs) {
    var fl = Math.max(16, Math.round(sr * frameMs / 1000));
    var hop = Math.max(1, Math.round(sr * hopMs / 1000));
    var n = Math.max(1, Math.floor((x.length - fl) / hop) + 1);
    var out = new Float32Array(n);
    for (var f = 0; f < n; f++) {
      var s = f * hop, sum = 0;
      for (var i = 0; i < fl; i++) { var v = x[s + i] || 0; sum += v * v; }
      out[f] = linToDb(Math.sqrt(sum / fl));
    }
    return { rms: out, hop: hop, frameLen: fl };
  }

  function rmsDb(x) {
    var sum = 0;
    for (var i = 0; i < x.length; i++) sum += x[i] * x[i];
    return linToDb(Math.sqrt(sum / Math.max(1, x.length)));
  }
  function peakDb(x) {
    var p = 0;
    for (var i = 0; i < x.length; i++) { var a = Math.abs(x[i]); if (a > p) p = a; }
    return linToDb(p);
  }

  /* ---------------- noise reduction: STFT spectral subtraction ----------------
     opts: { strength: 1..2.5 (over-subtraction factor), floorDb: -20 } */
  function denoise(x, sr, opts, onProgress) {
    opts = opts || {};
    var strength = opts.strength || 1.9;
    var floorLin = dbToLin(opts.floorDb == null ? -22 : opts.floorDb);
    var N = 1024;
    var H = N >> 2;
    var win = hann(N);
    var fft = new FFT(N);
    var nBins = (N >> 1) + 1;
    var nFrames = Math.max(1, Math.floor((x.length - N) / H) + 1);

    // Pass 1: frame energies to find the quiet (noise-only) frames
    var energies = new Float32Array(nFrames);
    for (var f = 0; f < nFrames; f++) {
      var s = f * H, sum = 0;
      for (var i = 0; i < N; i++) { var v = x[s + i] || 0; sum += v * v; }
      energies[f] = sum;
    }
    var sorted = Array.prototype.slice.call(energies).sort(function (a, b) { return a - b; });
    var quietCut = sorted[Math.max(0, Math.floor(sorted.length * 0.18) - 1)];
    var quietIdx = [];
    for (var f2 = 0; f2 < nFrames; f2++) if (energies[f2] <= quietCut) quietIdx.push(f2);
    if (!quietIdx.length) quietIdx.push(0);

    // Pass 2: noise magnitude profile from quiet frames
    var noise = new Float32Array(nBins);
    var re = new Float32Array(N), im = new Float32Array(N);
    for (var qi = 0; qi < quietIdx.length; qi++) {
      var st = quietIdx[qi] * H;
      for (var i2 = 0; i2 < N; i2++) { re[i2] = (x[st + i2] || 0) * win[i2]; im[i2] = 0; }
      fft.transform(re, im);
      for (var b = 0; b < nBins; b++) {
        noise[b] += Math.sqrt(re[b] * re[b] + im[b] * im[b]);
      }
    }
    for (var b2 = 0; b2 < nBins; b2++) noise[b2] = noise[b2] / quietIdx.length + 1e-7;

    // Pass 3: subtract, smooth gains in time+frequency, resynthesise
    var out = new Float32Array(x.length + N);
    var prevGain = new Float32Array(nBins);
    for (var b3 = 0; b3 < nBins; b3++) prevGain[b3] = 1;
    var gain = new Float32Array(nBins);
    var sm = new Float32Array(nBins);

    for (var fr = 0; fr < nFrames; fr++) {
      var start = fr * H;
      for (var i3 = 0; i3 < N; i3++) { re[i3] = (x[start + i3] || 0) * win[i3]; im[i3] = 0; }
      fft.transform(re, im);
      for (var k = 0; k < nBins; k++) {
        var mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        var g = (mag - strength * noise[k]) / (mag + 1e-9);
        if (g < floorLin) g = floorLin;
        if (g > 1) g = 1;
        gain[k] = g;
      }
      // frequency smoothing (3 bins)
      for (var k2 = 0; k2 < nBins; k2++) {
        var a = gain[Math.max(0, k2 - 1)], bb = gain[k2], c = gain[Math.min(nBins - 1, k2 + 1)];
        sm[k2] = 0.25 * a + 0.5 * bb + 0.25 * c;
      }
      // time smoothing: fast on the way down, slower on the way up
      for (var k3 = 0; k3 < nBins; k3++) {
        var target = sm[k3];
        var pg = prevGain[k3];
        var ng = target < pg ? (0.65 * pg + 0.35 * target) : (0.35 * pg + 0.65 * target);
        prevGain[k3] = ng;
        re[k3] *= ng; im[k3] *= ng;
        if (k3 > 0 && k3 < N - k3) { re[N - k3] *= ng; im[N - k3] *= ng; }
      }
      fft.inverse(re, im);
      for (var i4 = 0; i4 < N; i4++) out[start + i4] += re[i4] * win[i4];
      if (onProgress && (fr & 255) === 0) onProgress(fr / nFrames);
    }
    // Hann^2 at 75% overlap sums to a constant 1.5 -> no weight buffer needed
    var res = new Float32Array(x.length);
    for (var i5 = 0; i5 < x.length; i5++) res[i5] = out[i5] / 1.5;
    return res;
  }

  /* ---------------- compressor ---------------- */
  function compress(x, sr, opts) {
    opts = opts || {};
    var thresh = opts.thresholdDb == null ? -24 : opts.thresholdDb;
    var ratio = opts.ratio || 3;
    var attack = Math.exp(-1 / (sr * (opts.attackMs || 6) / 1000));
    var release = Math.exp(-1 / (sr * (opts.releaseMs || 130) / 1000));
    var out = new Float32Array(x.length);
    var env = 0, gSm = 1;
    for (var i = 0; i < x.length; i++) {
      var a = Math.abs(x[i]);
      env = a > env ? attack * env + (1 - attack) * a : release * env + (1 - release) * a;
      var lvlDb = linToDb(env);
      var over = lvlDb - thresh;
      var grDb = over > 0 ? -over * (1 - 1 / ratio) : 0;
      var g = dbToLin(grDb);
      gSm = g < gSm ? (0.7 * gSm + 0.3 * g) : (0.98 * gSm + 0.02 * g);
      out[i] = x[i] * gSm;
    }
    return out;
  }

  /* ---------------- limiter + loudness normalise ---------------- */
  function normalize(x, sr, opts) {
    opts = opts || {};
    var targetDb = opts.targetDb == null ? -18 : opts.targetDb;
    var ceiling = dbToLin(opts.ceilingDb == null ? -1.5 : opts.ceilingDb);
    var fr = frameRmsDb(x, sr, 30, 15);
    var active = [];
    var floorDb = percentileDb(fr.rms, 0.1);
    for (var i = 0; i < fr.rms.length; i++) if (fr.rms[i] > floorDb + 10) active.push(fr.rms[i]);
    var curDb = active.length ? 10 * Math.log10(active.reduce(function (s, v) { return s + Math.pow(10, v / 10); }, 0) / active.length) : rmsDb(x);
    var gain = dbToLin(targetDb - curDb);
    var peak = dbToLin(peakDb(x));
    if (peak * gain > ceiling) gain = ceiling / peak;
    if (!isFinite(gain)) gain = 1;
    var out = new Float32Array(x.length);
    for (var j = 0; j < x.length; j++) {
      var v = x[j] * gain;
      if (!isFinite(v)) v = 0;
      if (v > ceiling) v = ceiling;
      if (v < -ceiling) v = -ceiling;
      out[j] = v;
    }
    return out;
  }

  /* ---------------- silence trim ---------------- */
  function trimSilence(x, sr, opts) {
    opts = opts || {};
    var frameMs = 20, hopMs = 10;
    var fr = frameRmsDb(x, sr, frameMs, hopMs);
    var rms = fr.rms, hop = fr.hop, fl = fr.frameLen;
    var floorDb = percentileDb(rms, 0.10);
    var peakRef = percentileDb(rms, 0.95);
    var thresh = Math.max(floorDb + 7, peakRef - 34);
    var n = rms.length;
    var active = new Uint8Array(n);
    for (var i = 0; i < n; i++) active[i] = rms[i] > thresh ? 1 : 0;
    // close short gaps (< 300 ms)
    var maxGap = Math.round(300 / hopMs);
    var i2 = 0;
    while (i2 < n) {
      if (!active[i2]) {
        var j = i2;
        while (j < n && !active[j]) j++;
        if (i2 > 0 && j < n && (j - i2) <= maxGap) for (var k = i2; k < j; k++) active[k] = 1;
        i2 = j;
      } else i2++;
    }
    // drop tiny blips (< 120 ms)
    var minRun = Math.max(1, Math.round(120 / hopMs));
    var i3 = 0;
    while (i3 < n) {
      if (active[i3]) {
        var j2 = i3;
        while (j2 < n && active[j2]) j2++;
        if ((j2 - i3) < minRun) for (var k2 = i3; k2 < j2; k2++) active[k2] = 0;
        i3 = j2;
      } else i3++;
    }
    // collect segments with padding
    var pad = Math.round(130 / 1000 * sr);
    var segs = [];
    var i4 = 0;
    while (i4 < n) {
      if (active[i4]) {
        var j3 = i4;
        while (j3 < n && active[j3]) j3++;
        var s = Math.max(0, i4 * hop - pad);
        var e = Math.min(x.length, (j3 - 1) * hop + fl + pad);
        if (segs.length && s <= segs[segs.length - 1][1]) segs[segs.length - 1][1] = e;
        else segs.push([s, e]);
        i4 = j3;
      } else i4++;
    }
    if (!segs.length) return { audio: x, removedSec: 0, cuts: 0, segments: 0 };

    var total = 0;
    for (var q = 0; q < segs.length; q++) total += segs[q][1] - segs[q][0];
    var out = new Float32Array(total);
    var fade = Math.min(Math.round(0.012 * sr), Math.floor(total / 4));
    var pos = 0;
    for (var q2 = 0; q2 < segs.length; q2++) {
      var s2 = segs[q2][0], e2 = segs[q2][1], len = e2 - s2;
      for (var t = 0; t < len; t++) {
        var v = x[s2 + t];
        if (t < fade) v *= t / fade;
        if (t > len - fade) v *= Math.max(0, (len - t) / fade);
        out[pos + t] = v;
      }
      pos += len;
    }
    var removed = (x.length - total) / sr;
    return { audio: out, removedSec: Math.max(0, removed), cuts: Math.max(0, segs.length - 1), segments: segs.length };
  }

  /* ---------------- WSOLA time stretch (pitch preserving) ----------------
     speed > 1 -> shorter & faster; speed < 1 -> longer & slower */
  function timeStretch(x, sr, speed) {
    if (Math.abs(speed - 1) < 1e-6) return x;
    var N = Math.round(0.045 * sr);
    if (N % 2) N++;
    var Hs = N >> 1;
    var Ha = Math.max(1, Math.round(Hs * speed));
    var delta = Math.round(0.009 * sr);
    var dec = 2;
    var win = hann(N);
    var outLen = Math.ceil(x.length / speed) + N;
    var out = new Float32Array(outLen);
    var wsum = new Float32Array(outLen);
    var prevPos = 0;
    var outPos = 0;
    var k = 0;
    while (true) {
      var nominal = k * Ha;
      if (nominal + N > x.length) break;
      var pos = nominal;
      if (k > 0) {
        // target = natural continuation of the previous chosen frame
        var tStart = prevPos + Hs;
        if (tStart + Hs <= x.length) {
          var best = -Infinity, bestD = 0;
          var lo = Math.max(0, nominal - delta);
          var hi = Math.min(x.length - N, nominal + delta);
          if (hi < lo) { pos = nominal; } else {
          for (var d = lo; d <= hi; d += 1) {
            var num = 0, den = 0;
            for (var i = 0; i < Hs; i += dec) {
              var c = x[d + i], t = x[tStart + i];
              num += c * t; den += c * c;
            }
            var score = num / Math.sqrt(den + 1e-9);
            if (score > best) { best = score; bestD = d; }
          }
          pos = bestD;
          }
        }
      }
      for (var i2 = 0; i2 < N; i2++) {
        var w = win[i2];
        out[outPos + i2] += x[pos + i2] * w;
        wsum[outPos + i2] += w;
      }
      prevPos = pos;
      outPos += Hs;
      k++;
    }
    var real = outPos + Hs;
    if (real > out.length) real = out.length;
    var res = new Float32Array(real);
    for (var i3 = 0; i3 < real; i3++) res[i3] = wsum[i3] > 1e-6 ? out[i3] / wsum[i3] : out[i3];
    return res;
  }

  /* ---------------- WAV encoder (16-bit PCM mono) ---------------- */
  function encodeWav(x, sr) {
    var n = x.length;
    var buf = new ArrayBuffer(44 + n * 2);
    var dv = new DataView(buf);
    function str(off, s) { for (var i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); }
    str(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
    dv.setUint16(22, 1, true); dv.setUint32(24, sr, true);
    dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    str(36, 'data'); dv.setUint32(40, n * 2, true);
    var off = 44;
    for (var i = 0; i < n; i++) {
      var v = Math.max(-1, Math.min(1, x[i]));
      dv.setInt16(off, v < 0 ? v * 0x8000 : v * 0x7FFF, true);
      off += 2;
    }
    return buf;
  }

  /* ---------------- main pipeline ---------------- */
  function process(x, sr, opts, onProgress) {
    opts = opts || {};
    var report = onProgress || function () {};
    var work = x;
    var stats = { durationIn: x.length / sr };

    // DC + rumble removal
    report('filter', 0);
    work = applyBiquad(work, biquadCoeffs('highpass', sr, 85, 0.707));
    var noiseFloorBefore = percentileDb(frameRmsDb(work, sr, 20, 10).rms, 0.1);

    if (opts.denoise !== false) {
      report('denoise', 0);
      work = denoise(work, sr, { strength: opts.strength || 1.9, floorDb: opts.floorDb == null ? -22 : opts.floorDb },
        function (p) { report('denoise', p); });
    }
    var noiseFloorAfter = percentileDb(frameRmsDb(work, sr, 20, 10).rms, 0.1);

    if (opts.enhance !== false) {
      report('enhance', 0);
      work = applyBiquad(work, biquadCoeffs('peaking', sr, 2700, 1.0, 2.5));
      work = applyBiquad(work, biquadCoeffs('highshelf', sr, 6500, 0.707, 1.8));
      work = applyBiquad(work, biquadCoeffs('lowpass', sr, Math.min(12000, sr * 0.45), 0.707));
      report('compress', 0);
      work = compress(work, sr, { thresholdDb: -26, ratio: 3, attackMs: 6, releaseMs: 140 });
      work = normalize(work, sr, { targetDb: -18, ceilingDb: -2 });
    }

    var trim = { removedSec: 0, cuts: 0, segments: 0 };
    if (opts.trim !== false) {
      report('trim', 0);
      var t = trimSilence(work, sr, {});
      work = t.audio; trim = t;
    }

    if (opts.speed && Math.abs(opts.speed - 1) > 1e-6) {
      report('speed', 0);
      work = timeStretch(work, sr, opts.speed);
    }

    report('final', 0);
    work = normalize(work, sr, { targetDb: -17, ceilingDb: -1.5 });
    // short fades so the file never starts or ends on a click
    var fadeN = Math.min(Math.round(0.012 * sr), Math.floor(work.length / 2));
    for (var fi = 0; fi < fadeN; fi++) {
      var g1 = fi / fadeN;
      work[fi] *= g1;
      work[work.length - 1 - fi] *= g1;
    }

    stats.durationOut = work.length / sr;
    stats.trimRemovedSec = trim.removedSec;
    stats.cuts = trim.cuts;
    stats.segments = trim.segments;
    stats.noiseFloorBefore = noiseFloorBefore;
    stats.noiseFloorAfter = noiseFloorAfter;
    stats.peakDb = peakDb(work);
    stats.rmsDb = rmsDb(work);
    report('done', 1);
    return { audio: work, sr: sr, stats: stats };
  }

  var api = {
    process: process,
    denoise: denoise,
    trimSilence: trimSilence,
    timeStretch: timeStretch,
    normalize: normalize,
    compress: compress,
    encodeWav: encodeWav,
    frameRmsDb: frameRmsDb,
    percentileDb: percentileDb,
    rmsDb: rmsDb,
    peakDb: peakDb,
    linToDb: linToDb,
    dbToLin: dbToLin
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.SawtiDSP = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
