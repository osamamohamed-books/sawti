/* صوتي — app logic */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var MAX_SEC = 900;          // 15 دقيقة حد أقصى للتسجيل
  var PROC_RATE = 24000;      // معدل المعالجة: كلام واضح وحجم معقول
  var LONG_RATE = 16000;      // للمقاطع الأطول من 6 دقايق (ذاكرة أقل)
  var LONG_SEC = 360;

  var S = {
    audio: null,          // {data: Float32Array, sr, duration, name}
    srcUrl: null,
    outUrl: null,
    outWav: null,
    outMp3: null,
    outStats: null,
    speed: 1,
    strength: 'medium',
    processing: false,
    recStart: 0,
    timerId: null,
    meterId: null,
    stream: null,
    mediaRecorder: null,
    chunks: [],
    actx: null,
    analyser: null,
    installEvt: null
  };

  var STRENGTH = {
    light: { strength: 1.4, floorDb: -14 },
    medium: { strength: 1.9, floorDb: -22 },
    strong: { strength: 2.6, floorDb: -30 }
  };
  var STAGE_AR = {
    filter: 'بشيل الوشوشة والترددات الواطية',
    denoise: 'بنظّف ضوضاء المكان',
    enhance: 'بحسّن وضوح الصوت',
    compress: 'بظبط مستوى الصوت',
    trim: 'بقص السكتات',
    speed: 'بغيّر السرعة',
    final: 'بجهّز الملف',
    done: 'خلصت'
  };

  function fmt(sec) {
    sec = Math.max(0, Math.round(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function fmtShort(sec) {
    if (sec < 60) return sec.toFixed(1) + ' ث';
    return Math.floor(sec / 60) + ' د ' + Math.round(sec % 60) + ' ث';
  }
  function stamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }
  function err(msg) { var b = $('errBox'); b.textContent = msg; b.classList.remove('hide'); }
  function clearErr() { $('errBox').classList.add('hide'); }
  function ok(msg) { var b = $('okBox'); b.textContent = msg; b.classList.remove('hide'); }

  /* ---------- MIME ---------- */
  function pickMime() {
    var list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/ogg;codecs=opus'];
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
    for (var i = 0; i < list.length; i++) if (MediaRecorder.isTypeSupported(list[i])) return list[i];
    return '';
  }

  /* ---------- recording ---------- */
  function startRecording() {
    clearErr();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      err('المتصفح ده مش بيسجل صوت. جرّب تفتح الصفحة في كروم.');
      return;
    }
    $('recBtn').disabled = true;
    $('recBtn').textContent = 'بجهّز المايك…';
    navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 }
    }).then(function (stream) {
      S.stream = stream;
      S.chunks = [];
      var mime = pickMime();
      try {
        S.mediaRecorder = mime ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 128000 })
                               : new MediaRecorder(stream);
      } catch (e) {
        S.mediaRecorder = new MediaRecorder(stream);
      }
      S.mediaRecorder.ondataavailable = function (e) { if (e.data && e.data.size) S.chunks.push(e.data); };
      S.mediaRecorder.onstop = finishRecording;
      S.mediaRecorder.onerror = function () { err('حصلت مشكلة في التسجيل. جرّب تاني.'); stopUi(); };

      try {
        S.actx = new (window.AudioContext || window.webkitAudioContext)();
        var src = S.actx.createMediaStreamSource(stream);
        S.analyser = S.actx.createAnalyser();
        S.analyser.fftSize = 1024;
        src.connect(S.analyser);
      } catch (e) { S.analyser = null; }

      S.mediaRecorder.start(200);
      S.recStart = Date.now();
      $('recBtn').disabled = false;
      $('recBtn').textContent = '⏹ وقّف التسجيل';
      $('recBtn').classList.add('recording');
      $('recHint').textContent = 'بسجّل… دوس وقّف لما تخلص.';
      S.timerId = setInterval(tick, 200);
      S.meterId = setInterval(meter, 90);
    }).catch(function (e) {
      $('recBtn').disabled = false;
      $('recBtn').textContent = 'ابدأ التسجيل';
      var name = e && e.name || '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        err('المايك مرفوض. من إعدادات المتصفح اسمح للموقع بالميكروفون، وبعدين جرّب تاني.');
      } else if (name === 'NotFoundError') {
        err('مفيش ميكروفون متاح على الجهاز.');
      } else {
        err('مش قادر أفتح المايك: ' + (e && e.message ? e.message : name));
      }
    });
  }

  function tick() {
    var sec = (Date.now() - S.recStart) / 1000;
    $('timer').textContent = fmt(sec);
    if (sec >= MAX_SEC) { err('وصلت لأقصى مدة (15 دقيقة) فوقفت التسجيل.'); stopRecording(); }
  }

  function meter() {
    if (!S.analyser) return;
    var buf = new Uint8Array(S.analyser.frequencyBinCount);
    S.analyser.getByteTimeDomainData(buf);
    var sum = 0;
    for (var i = 0; i < buf.length; i++) { var v = (buf[i] - 128) / 128; sum += v * v; }
    var rms = Math.sqrt(sum / buf.length);
    var pct = Math.min(100, Math.max(0, (20 * Math.log10(rms + 1e-6) + 60) / 60 * 100));
    $('meterBar').style.width = pct + '%';
  }

  function stopRecording() {
    if (S.mediaRecorder && S.mediaRecorder.state !== 'inactive') {
      try { S.mediaRecorder.stop(); } catch (e) {}
    }
    stopUi();
  }

  function stopUi() {
    clearInterval(S.timerId); clearInterval(S.meterId);
    S.timerId = S.meterId = null;
    $('meterBar').style.width = '0%';
    $('recBtn').disabled = false;
    $('recBtn').textContent = 'ابدأ التسجيل';
    $('recBtn').classList.remove('recording');
    if (S.stream) { S.stream.getTracks().forEach(function (t) { t.stop(); }); S.stream = null; }
    if (S.actx) { try { S.actx.close(); } catch (e) {} S.actx = null; }
  }

  function finishRecording() {
    var blob = new Blob(S.chunks, { type: (S.chunks[0] && S.chunks[0].type) || 'audio/webm' });
    S.chunks = [];
    if (!blob.size) { err('التسجيل طلع فاضي. جرّب تاني.'); return; }
    loadBlob(blob, 'تسجيل ' + stamp());
  }

  /* ---------- decode ---------- */
  function decodeWith(ctx, arr) {
    return new Promise(function (res, rej) {
      // callbacks work on older Safari too
      var p = ctx.decodeAudioData(arr, res, rej);
      if (p && p.then) p.then(res, rej);
    });
  }

  function toMono(buf) {
    var ch = buf.numberOfChannels;
    if (ch === 1) return buf.getChannelData(0);
    var n = buf.length, mono = new Float32Array(n);
    for (var c = 0; c < ch; c++) {
      var d = buf.getChannelData(c);
      for (var i = 0; i < n; i++) mono[i] += d[i] / ch;
    }
    return mono;
  }

  function loadBlob(blob, name) {
    $('recBtn').disabled = true;
    $('recBtn').textContent = 'بقرا الصوت…';
    var AC = window.AudioContext || window.webkitAudioContext;
    blob.arrayBuffer().then(function (arr) {
      var ctx = null;
      try { ctx = new AC({ sampleRate: PROC_RATE }); } catch (e) { ctx = null; }
      if (ctx && Math.abs(ctx.sampleRate - PROC_RATE) > 2) { try { ctx.close(); } catch (e2) {} ctx = null; }
      if (!ctx) ctx = new AC();
      return decodeWith(ctx, arr.slice(0)).then(function (buf) {
        try { ctx.close(); } catch (e3) {}
        return buf;
      });
    }).then(function (buf) {
      if (buf.duration > LONG_SEC && buf.sampleRate > 17000) {
        // مقاطع طويلة: نعيد الترميز على 16 كيلو عشان الذاكرة
        var off = new OfflineAudioContext(1, Math.ceil(buf.duration * LONG_RATE), LONG_RATE);
        var src = off.createBufferSource();
        src.buffer = buf; src.connect(off.destination); src.start();
        return off.startRendering();
      }
      return buf;
    }).then(function (buf) {
      var mono = toMono(buf);
      S.audio = { data: mono, sr: buf.sampleRate, duration: mono.length / buf.sampleRate, name: name };
      if (S.srcUrl) URL.revokeObjectURL(S.srcUrl);
      S.srcUrl = URL.createObjectURL(blob);
      $('player').src = S.srcUrl;
      $('inInfo').textContent = name;
      $('inDur').textContent = fmtShort(S.audio.duration) + ' · ' + Math.round(S.audio.sr / 1000) + ' كيلوهرتز';
      $('editCard').classList.remove('hide');
      $('outCard').classList.add('hide');
      $('recBtn').disabled = false;
      $('recBtn').textContent = 'ابدأ التسجيل';
      $('recHint').textContent = 'التسجيل بيشتغل من ميكروفون الموبايل. أول مرة هيسألك إذن الميكروفون.';
      $('editCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function (e) {
      try { ctx.close(); } catch (e2) {}
      $('recBtn').disabled = false;
      $('recBtn').textContent = 'ابدأ التسجيل';
      err('مش قادر أقرا الملف الصوتي ده (' + (e && e.message ? e.message : e) + '). جرّب ملف WAV أو MP3.');
    });
  }

  /* ---------- processing ---------- */
  var worker = null;
  function getWorker() {
    if (worker) return worker;
    try {
      worker = new Worker('./dsp-worker.js');
      worker.onmessage = onWorkerMsg;
      worker.onerror = function () { worker = null; };
    } catch (e) { worker = null; }
    return worker;
  }

  function onWorkerMsg(e) {
    var d = e.data;
    if (d.type === 'progress') {
      $('progBar').style.width = Math.round((d.frac || 0) * 100) + '%';
      $('stage').textContent = STAGE_AR[d.stage] || 'بشتغل…';
    } else if (d.type === 'done') {
      onProcessed(new Float32Array(d.audio), d.stats);
    } else if (d.type === 'error') {
      finishProcess();
      err('حصلت مشكلة في المعالجة: ' + d.message);
    }
  }

  function processAudio() {
    if (!S.audio || S.processing) return;
    S.processing = true;
    clearErr();
    $('okBox').classList.add('hide');
    $('processBtn').disabled = true;
    $('processBtn').textContent = 'بشتغل…';
    $('progWrap').classList.remove('hide');
    $('progBar').style.width = '0%';
    $('stage').textContent = 'ببدأ…';

    var st = STRENGTH[S.strength] || STRENGTH.medium;
    var opts = {
      denoise: $('optDenoise').checked,
      strength: st.strength,
      floorDb: st.floorDb,
      enhance: $('optEnhance').checked,
      trim: $('optTrim').checked,
      speed: S.speed
    };
    var t0 = Date.now();
    var w = getWorker();
    if (w) {
      var copy = new Float32Array(S.audio.data);
      w.postMessage({ audio: copy, sr: S.audio.sr, opts: opts }, [copy.buffer]);
    } else {
      setTimeout(function () {
        try {
          var r = SawtiDSP.process(S.audio.data, S.audio.sr, opts, function (stage, frac) {
            $('progBar').style.width = Math.round(frac * 100) + '%';
            $('stage').textContent = STAGE_AR[stage] || 'بشتغل…';
          });
          onProcessed(r.audio, r.stats);
        } catch (e2) {
          finishProcess();
          err('حصلت مشكلة في المعالجة: ' + (e2 && e2.message ? e2.message : e2));
        }
      }, 40);
    }
    S.t0 = t0;
  }

  function finishProcess() {
    S.processing = false;
    $('processBtn').disabled = false;
    $('processBtn').textContent = 'عالج الصوت';
    $('progWrap').classList.add('hide');
  }

  function onProcessed(audio, stats) {
    finishProcess();
    var sr = S.audio.sr;
    S.outStats = stats;
    S.outAudio = audio;

    var wavBuf = SawtiDSP.encodeWav(audio, sr);
    S.outWav = new Blob([wavBuf], { type: 'audio/wav' });
    if (S.outUrl) URL.revokeObjectURL(S.outUrl);
    S.outUrl = URL.createObjectURL(S.outWav);
    $('outPlayer').src = S.outUrl;

    var name = 'sawti-' + stamp();
    S.baseName = name;
    $('outInfo').textContent = name + '.wav';
    $('outDur').textContent = fmtShort(stats.durationOut) + ' · ' + (S.speed === 1 ? 'سرعة عادية' : S.speed + '×');
    drawWave(audio);

    var removed = stats.trimRemovedSec || 0;
    var line = 'الأصلي ' + fmtShort(stats.durationIn) + ' ← الناتج ' + fmtShort(stats.durationOut);
    if (removed > 0.2) line += ' · اتشال ' + fmtShort(removed) + ' سكتة';
    if (stats.noiseFloorBefore != null && stats.noiseFloorAfter != null) {
      var red = stats.noiseFloorBefore - stats.noiseFloorAfter;
      if (red > 3) line += ' · الضوضاء قلت ' + Math.round(red) + ' ديسيبل';
    }
    ok(line);

    $('outCard').classList.remove('hide');
    $('dlWav').disabled = false;
    $('dlMp3').disabled = true;
    $('dlMp3').textContent = 'بجهّز MP3…';
    $('outCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    encodeMp3(audio, sr);
  }

  /* ---------- waveform ---------- */
  function drawWave(audio) {
    var c = $('wave'), w = c.width, h = c.height;
    var g = c.getContext('2d');
    g.clearRect(0, 0, w, h);
    var step = Math.max(1, Math.floor(audio.length / w));
    g.fillStyle = '#2fd6a5';
    for (var x = 0; x < w; x++) {
      var s = x * step, e = Math.min(audio.length, s + step), peak = 0;
      for (var i = s; i < e; i += 2) { var v = Math.abs(audio[i]); if (v > peak) peak = v; }
      var bh = Math.max(1, Math.min(1, peak) * (h - 6));
      g.fillRect(x, (h - bh) / 2, 1, bh);
    }
  }

  /* ---------- mp3 ---------- */
  var lameLoading = null;
  function loadLame() {
    if (window.lamejs && window.lamejs.Mp3Encoder) return Promise.resolve(window.lamejs);
    if (window.Mp3Encoder) return Promise.resolve({ Mp3Encoder: window.Mp3Encoder });
    if (lameLoading) return lameLoading;
    lameLoading = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = './lame.min.js';
      s.onload = function () {
        var L = window.lamejs || window;
        if (L && L.Mp3Encoder) res(L); else rej(new Error('مش لاقي مشفّر MP3'));
      };
      s.onerror = function () { rej(new Error('مش قادر أحمّل مشفّر MP3')); };
      document.head.appendChild(s);
    });
    return lameLoading;
  }

  function floatTo16(f32) {
    var out = new Int16Array(f32.length);
    for (var i = 0; i < f32.length; i++) {
      var v = Math.max(-1, Math.min(1, f32[i]));
      out[i] = v < 0 ? v * 0x8000 : v * 0x7FFF;
    }
    return out;
  }

  function encodeMp3(audio, sr) {
    var rates = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
    if (rates.indexOf(sr) === -1) {
      $('dlMp3').textContent = 'نزّل WAV';
      $('dlMp3').disabled = true;
      return;
    }
    loadLame().then(function (L) {
      var pcm = floatTo16(audio);
      var enc = new L.Mp3Encoder(1, sr, 96);
      var block = 1152, parts = [], i = 0;
      function step() {
        var end = Math.min(pcm.length, i + block * 120);
        for (; i < end; i += block) {
          var buf = enc.encodeBuffer(pcm.subarray(i, Math.min(pcm.length, i + block)));
          if (buf.length) parts.push(new Uint8Array(buf));
        }
        if (i < pcm.length) { setTimeout(step, 0); return; }
        var tail = enc.flush();
        if (tail.length) parts.push(new Uint8Array(tail));
        S.outMp3 = new Blob(parts, { type: 'audio/mpeg' });
        $('dlMp3').disabled = false;
        $('dlMp3').textContent = 'نزّل MP3';
        $('outInfo').textContent = S.baseName + '.mp3';
      }
      setTimeout(step, 0);
    }).catch(function (e) {
      $('dlMp3').disabled = true;
      $('dlMp3').textContent = 'MP3 مش متاح';
    });
  }

  /* ---------- download / share ---------- */
  function download(blob, filename) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }

  /* ---------- wiring ---------- */
  $('recBtn').addEventListener('click', function () {
    if (S.mediaRecorder && S.mediaRecorder.state === 'recording') stopRecording();
    else startRecording();
  });
  $('pickBtn').addEventListener('click', function () { $('fileInput').click(); });
  $('fileInput').addEventListener('change', function (e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    clearErr();
    loadBlob(f, f.name.replace(/\.[^.]+$/, ''));
    e.target.value = '';
  });

  $('strengthSeg').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    S.strength = b.dataset.v;
    Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle('on', x === b); });
  });
  $('speedSeg').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    S.speed = parseFloat(b.dataset.v);
    Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle('on', x === b); });
  });
  $('optDenoise').addEventListener('change', function () {
    $('strengthRow').style.opacity = this.checked ? '1' : '.4';
  });
  $('processBtn').addEventListener('click', processAudio);
  $('dlWav').addEventListener('click', function () {
    if (S.outWav) download(S.outWav, (S.baseName || 'sawti') + '.wav');
  });
  $('dlMp3').addEventListener('click', function () {
    if (S.outMp3) download(S.outMp3, (S.baseName || 'sawti') + '.mp3');
  });
  $('shareBtn').addEventListener('click', function () {
    var blob = S.outMp3 || S.outWav;
    if (!blob) return;
    var ext = S.outMp3 ? '.mp3' : '.wav';
    var file = new File([blob], (S.baseName || 'sawti') + ext, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: 'صوتي' }).catch(function () {});
    } else {
      err('المشاركة المباشرة مش متاحة في المتصفح ده. نزّل الملف وابعته.');
    }
  });
  $('againBtn').addEventListener('click', function () {
    $('editCard').classList.add('hide');
    $('outCard').classList.add('hide');
    $('timer').textContent = '00:00';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  /* ---------- PWA ---------- */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    });
  }
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    S.installEvt = e;
    $('installBtn').style.display = '';
  });
  $('installBtn').addEventListener('click', function () {
    if (!S.installEvt) return;
    S.installEvt.prompt();
    S.installEvt = null;
    $('installBtn').style.display = 'none';
  });
  window.addEventListener('appinstalled', function () { $('installBtn').style.display = 'none'; });

  /* ---------- tabs ---------- */
  var tabBtns = document.querySelectorAll('nav.tabs button');
  Array.prototype.forEach.call(tabBtns, function (b) {
    b.addEventListener('click', function () {
      Array.prototype.forEach.call(tabBtns, function (x) { x.classList.toggle('on', x === b); });
      var t = b.getAttribute('data-tab');
      $('tabRec').classList.toggle('hide', t !== 'rec');
      $('tabNotes').classList.toggle('hide', t !== 'notes');
      window.scrollTo(0, 0);
    });
  });
})();
