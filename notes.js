/* صوتي — ملاحظات صوتية: كلام -> نص، ترتيب على أبواب، حفظ على الجهاز */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var KEY = 'sawti_notes_v1';

  var CATS = [
    { id: 'library', name: 'مكتبة نور', words: ['مكتبة', 'مكتبه', 'كتاب', 'كتب', 'نور', 'عميل', 'عملاء', 'طلبية', 'طلبات', 'توصيل', 'طبعة', 'مؤلف', 'نشر', 'معرض', 'حجز', 'رف', 'نسخ', 'بيعة', 'ستوك', 'كمية', 'قرطاسية', 'أقلام', 'اقلام'] },
    { id: 'manga', name: 'المانجا', words: ['مانجا', 'مانجه', 'مانغا', 'انمي', 'أنمي', 'كوميك', 'كوميكس', 'شونين', 'فوليوم', 'مجلد', 'مانجاكا', 'فصل', 'حلقة'] },
    { id: 'efootball', name: 'إي فوتبول', words: ['ايفوتبول', 'إي فوتبول', 'اي فوتبول', 'efootball', 'konami', 'كونامي', 'بلايستيشن', 'بلاي ستيشن', 'playstation', 'فيفا', 'fifa', 'تشكيلة', 'كروت', 'كارت', 'يوتيوب', 'youtube', 'فيديو', 'شورت', 'shorts', 'تيك توك', 'tiktok', 'قناة', 'مونتاج', 'تريند', 'كونكت', 'تحديث اللعبة', 'بيس'] },
    { id: 'work', name: 'الشغل والمحاسبة', words: ['مرتب', 'مرتبات', 'راتب', 'رواتب', 'حساب', 'حسابات', 'مصنع', 'الازازي', 'الأزازي', 'فاتورة', 'فواتير', 'ضرايب', 'ضريبة', 'اقرار', 'إقرار', 'موظف', 'موظفين', 'خزنة', 'مبيعات', 'مخزون', 'جرد', 'شغل', 'قيد', 'دفاتر', 'بنك', 'سلفة', 'مكافأة', 'تأمينات', 'كشف', 'مدير حسابات'] },
    { id: 'general', name: 'عام', words: [] }
  ];

  var S = {
    notes: [],
    filter: 'all',
    listening: false,
    rec: null,
    finalText: '',
    interim: '',
    startedAt: 0,
    timerId: null,
    restarts: 0
  };

  /* ---------- أدوات ---------- */
  function norm(t) {
    return (t || '')
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/ة/g, 'ه')
      .toLowerCase();
  }

  function guessCategory(text) {
    var t = norm(text);
    var best = null, bestScore = 0;
    for (var i = 0; i < CATS.length - 1; i++) {
      var c = CATS[i], score = 0;
      for (var w = 0; w < c.words.length; w++) {
        var kw = norm(c.words[w]);
        if (!kw) continue;
        var idx = 0, hits = 0;
        while ((idx = t.indexOf(kw, idx)) !== -1) { hits++; idx += kw.length; }
        if (hits) score += hits * (kw.length >= 5 ? 2 : 1);
      }
      if (score > bestScore) { bestScore = score; best = c.id; }
    }
    return best || 'general';
  }

  function catName(id) {
    for (var i = 0; i < CATS.length; i++) if (CATS[i].id === id) return CATS[i].name;
    return 'عام';
  }

  function fmtWhen(ts) {
    try {
      return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(ts));
    } catch (e) {
      var d = new Date(ts);
      return d.getDate() + '/' + (d.getMonth() + 1) + ' ' + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
    }
  }

  function fmtTimer(sec) {
    sec = Math.max(0, Math.round(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function showMsg(el, text) {
    el.textContent = text;
    el.classList.remove('hide');
  }
  function hideMsg(el) { el.classList.add('hide'); }

  /* ---------- تخزين ---------- */
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      S.notes = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(S.notes)) S.notes = [];
    } catch (e) { S.notes = []; }
  }
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(S.notes)); return true; }
    catch (e) {
      showMsg($('noteErr'), 'مش قادر أحفظ على الجهاز (مساحة التخزين اتملت؟). نزّل تصدير للملاحظات عشان متضيعش.');
      return false;
    }
  }

  /* ---------- رسم ---------- */
  function renderFilters() {
    var seg = $('catSeg');
    var html = '<button data-cat="all"' + (S.filter === 'all' ? ' class="on"' : '') + '>الكل (' + S.notes.length + ')</button>';
    for (var i = 0; i < CATS.length; i++) {
      var n = S.notes.filter(function (x) { return x.cat === CATS[i].id; }).length;
      html += '<button data-cat="' + CATS[i].id + '"' + (S.filter === CATS[i].id ? ' class="on"' : '') + '>' +
        CATS[i].name + ' (' + n + ')</button>';
    }
    seg.innerHTML = html;
  }

  function renderNotes() {
    renderFilters();
    $('notesCount').textContent = S.notes.length ? '(' + S.notes.length + ')' : '';
    var list = $('notesList');
    var items = S.notes.slice().sort(function (a, b) { return b.ts - a.ts; })
      .filter(function (n) { return S.filter === 'all' || n.cat === S.filter; });
    if (!items.length) {
      list.innerHTML = '<div class="empty">مفيش ملاحظات هنا لسه.<br>دوس «ابدأ الملاحظة» واتكلم.</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < items.length; i++) {
      var n = items[i];
      var chips = '';
      for (var c = 0; c < CATS.length; c++) {
        chips += '<button data-move="' + n.id + '" data-cat="' + CATS[c].id + '"' +
          (n.cat === CATS[c].id ? ' class="on"' : '') + '>' + CATS[c].name + '</button>';
      }
      html += '<div class="note" data-id="' + n.id + '">' +
        '<textarea data-edit="' + n.id + '" rows="2">' + escapeHtml(n.text) + '</textarea>' +
        '<div class="meta2"><span>' + fmtWhen(n.ts) + '</span><span>' + catName(n.cat) + (n.auto ? ' · تلقائي' : ' · بيدك') + '</span></div>' +
        '<div class="chips">' + chips + '</div>' +
        '<div class="acts"><button data-copy="' + n.id + '">نسخ</button><button data-del="' + n.id + '">حذف</button></div>' +
        '</div>';
    }
    list.innerHTML = html;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- التسجيل الصوتي ---------- */
  function srSupported() {
    return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  function startNote() {
    hideMsg($('noteErr'));
    hideMsg($('noteOk'));
    if (!srSupported()) {
      showMsg($('noteErr'), 'المتصفح ده مش بيدعم تحويل الكلام لنص. افتح التطبيق في كروم على أندرويد (أو سفاري على آيفون 14.5 وفوق).');
      return;
    }
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    try {
      S.rec = new SR();
      S.rec.lang = 'ar-EG';
      S.rec.continuous = true;
      S.rec.interimResults = true;
      S.rec.maxAlternatives = 1;
    } catch (e) {
      showMsg($('noteErr'), 'مش قادر أبدأ التحويل: ' + e.message);
      return;
    }
    S.finalText = '';
    S.interim = '';
    S.restarts = 0;
    S.rec.onresult = function (ev) {
      var interim = '';
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        var r = ev.results[i];
        if (r.isFinal) S.finalText += r[0].transcript + ' ';
        else interim += r[0].transcript;
      }
      S.interim = interim;
      drawLive();
    };
    S.rec.onerror = function (ev) {
      var e = ev.error || '';
      if (e === 'not-allowed' || e === 'service-not-allowed') {
        showMsg($('noteErr'), 'المايك مرفوض. من إعدادات المتصفح اسمح للموقع بالميكروفون وجرّب تاني.');
        stopNote(true);
      } else if (e === 'network') {
        showMsg($('noteErr'), 'التحويل محتاج إنترنت ومحرك المتصفح مش قادر يوصل. جرّب تاني لما النت يرجع.');
      } else if (e === 'audio-capture') {
        showMsg($('noteErr'), 'مفيش ميكروفون متاح على الجهاز.');
        stopNote(true);
      } else if (e !== 'no-speech' && e !== 'aborted') {
        showMsg($('noteErr'), 'مشكلة في التحويل: ' + e);
      }
    };
    S.rec.onend = function () {
      if (!S.listening) return;
      // المتصفح بيقطع الجلسة لوحده؛ نكمل تلقائي
      S.restarts++;
      if (S.restarts > 80) { showMsg($('noteErr'), 'التحويل وقف. اضغط «ابدأ الملاحظة» تاني.'); stopNote(true); return; }
      setTimeout(function () {
        if (!S.listening) return;
        try { S.rec.start(); } catch (e) { /* already started */ }
      }, 250);
    };
    try {
      S.rec.start();
    } catch (e) {
      showMsg($('noteErr'), 'مش قادر أبدأ التحويل: ' + e.message);
      return;
    }
    S.listening = true;
    S.startedAt = Date.now();
    $('noteBtn').textContent = '⏹ وقّف واحفظ الملاحظة';
    $('liveWrap').classList.remove('hide');
    $('liveFinal').textContent = '';
    $('liveInterim').textContent = '';
    S.timerId = setInterval(function () {
      $('noteTimer').textContent = fmtTimer((Date.now() - S.startedAt) / 1000);
    }, 250);
  }

  function stopNote(silent) {
    S.listening = false;
    clearInterval(S.timerId);
    S.timerId = null;
    if (S.rec) { try { S.rec.stop(); } catch (e) {} }
    $('noteBtn').textContent = '🎤 ابدأ الملاحظة';
    var text = (S.finalText + ' ' + S.interim).replace(/\s+/g, ' ').trim();
    if (!silent && text) {
      var cat = guessCategory(text);
      S.notes.push({ id: 'n' + Date.now() + Math.floor(Math.random() * 999), text: text, cat: cat, auto: true, ts: Date.now() });
      persist();
      S.filter = 'all';
      renderNotes();
      showMsg($('noteOk'), 'اتحفظت في «' + catName(cat) + '». لو الباب غلط دوس على الباب الصح في الملاحظة.');
    } else if (!silent && !text) {
      showMsg($('noteErr'), 'مفيش كلام اتسجل. اتكلم قريب من المايك وجرّب تاني.');
    }
    S.finalText = '';
    S.interim = '';
    $('liveWrap').classList.add('hide');
    $('noteTimer').textContent = '00:00';
  }

  function drawLive() {
    $('liveFinal').textContent = S.finalText;
    $('liveInterim').textContent = S.interim;
  }

  /* ---------- أحداث القائمة ---------- */
  function bindList() {
    var list = $('notesList');
    list.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t.dataset.del) {
        var id = t.dataset.del;
        S.notes = S.notes.filter(function (n) { return n.id !== id; });
        persist(); renderNotes();
      } else if (t.dataset.move) {
        var nid = t.dataset.move, cat = t.dataset.cat;
        for (var i = 0; i < S.notes.length; i++) if (S.notes[i].id === nid) { S.notes[i].cat = cat; S.notes[i].auto = false; }
        persist(); renderNotes();
        showMsg($('noteOk'), 'اتنقلت لـ «' + catName(cat) + '».');
      } else if (t.dataset.copy) {
        var cid = t.dataset.copy, txt = '';
        for (var j = 0; j < S.notes.length; j++) if (S.notes[j].id === cid) txt = S.notes[j].text;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(function () { showMsg($('noteOk'), 'اتنقلت للنص.'); },
            function () { showMsg($('noteErr'), 'مش قادر أنسخ.'); });
        }
      }
    });
    var editTimer = null;
    list.addEventListener('input', function (ev) {
      var t = ev.target;
      if (!t.dataset || !t.dataset.edit) return;
      var id = t.dataset.edit, val = t.value;
      clearTimeout(editTimer);
      editTimer = setTimeout(function () {
        for (var i = 0; i < S.notes.length; i++) if (S.notes[i].id === id) S.notes[i].text = val;
        persist();
      }, 500);
    });
    $('catSeg').addEventListener('click', function (ev) {
      var b = ev.target.closest('button');
      if (!b) return;
      S.filter = b.dataset.cat;
      renderNotes();
    });
  }

  /* ---------- تصدير ---------- */
  function download(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  function stamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }
  function exportJson() {
    if (!S.notes.length) { showMsg($('noteErr'), 'مفيش ملاحظات تتصدر.'); return; }
    var rows = S.notes.slice().sort(function (a, b) { return a.ts - b.ts; }).map(function (n) {
      return {
        title: n.text.length > 60 ? n.text.slice(0, 60) + '…' : n.text,
        details: n.text,
        category: catName(n.cat),
        date: new Date(n.ts).toISOString().slice(0, 10),
        createdAt: new Date(n.ts).toISOString(),
        source: 'صوتي'
      };
    });
    download(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }), 'sawti-notes-' + stamp() + '.json');
    showMsg($('noteOk'), 'اتصدّر ملف فيه ' + rows.length + ' ملاحظة.');
  }
  function exportTxt() {
    if (!S.notes.length) { showMsg($('noteErr'), 'مفيش ملاحظات تتصدر.'); return; }
    var lines = ['ملاحظات صوتي — ' + new Date().toLocaleString('ar-EG'), ''];
    var sorted = S.notes.slice().sort(function (a, b) { return a.ts - b.ts; });
    for (var i = 0; i < sorted.length; i++) {
      var n = sorted[i];
      lines.push('[' + catName(n.cat) + '] ' + fmtWhen(n.ts));
      lines.push(n.text);
      lines.push('');
    }
    download(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }), 'sawti-notes-' + stamp() + '.txt');
    showMsg($('noteOk'), 'اتصدّر ملف نصي.');
  }

  /* ---------- تشغيل ---------- */
  function init() {
    load();
    bindList();
    renderNotes();
    $('noteBtn').addEventListener('click', function () {
      if (S.listening) stopNote(false);
      else startNote();
    });
    $('manualAdd').addEventListener('click', function () {
      var el = $('manualNote');
      var text = (el.value || '').replace(/\s+/g, ' ').trim();
      if (!text) { showMsg($('noteErr'), 'اكتب حاجة الأول.'); return; }
      hideMsg($('noteErr'));
      var cat = guessCategory(text);
      S.notes.push({ id: 'n' + Date.now() + Math.floor(Math.random() * 999), text: text, cat: cat, auto: true, ts: Date.now() });
      persist();
      el.value = '';
      S.filter = 'all';
      renderNotes();
      showMsg($('noteOk'), 'اتحفظت في «' + catName(cat) + '».');
    });
    $('exportJson').addEventListener('click', exportJson);
    $('exportTxt').addEventListener('click', exportTxt);
    if (!srSupported()) {
      showMsg($('noteErr'), 'المتصفح ده مش بيدعم تحويل الكلام لنص. افتح التطبيق في كروم على أندرويد (أو سفاري آيفون 14.5 وفوق).');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // للاختبار الداخلي
  window.SawtiNotes = {
    all: function () { return S.notes.slice(); },
    add: function (text) {
      var cat = guessCategory(text);
      S.notes.push({ id: 'n' + Date.now() + Math.floor(Math.random() * 999), text: text, cat: cat, auto: true, ts: Date.now() });
      persist(); renderNotes();
      return cat;
    },
    guess: guessCategory,
    setListening: function (v) { S.listening = v; },
    state: S,
    exportJson: exportJson,
    exportTxt: exportTxt,
    json: function () {
      return JSON.stringify(S.notes.map(function (n) {
        return { title: n.text.slice(0, 60), details: n.text, category: catName(n.cat), date: new Date(n.ts).toISOString().slice(0, 10) };
      }));
    }
  };
})();
