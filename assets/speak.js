/* speak.js — озвучка английских фраз курса.
   Использование в уроке:
   1) Кнопка у фразы: <span class="en" data-say="Nice to meet you.">Nice to meet you.</span>
   2) Из кода: window.speak("I'm good")  // скорость берётся из панели «⚙️ Голос»

   Как работает (по убыванию надёжности):
   1. ГОТОВЫЕ ЗАПИСИ. Все фразы из data-say/data-phrase заранее озвучены
      нейроголосом (tools/gen_audio.py → audio/*.mp3 + manifest.json).
      Проигрываются обычным <audio> — стабильно в любом браузере. Доступно,
      когда урок открыт через start-lesson.bat (http://localhost:8137);
      на file:// браузер не даёт прочитать манифест — работает путь 2.
   2. ЗАПАСНОЙ ПУТЬ — речевой синтез браузера (speechSynthesis): динамические
      фразы (конструктор представлений) и страницы, открытые с диска.
      Защита от багов: текст делится на предложения и играется очередью
      с паузами (Chromium режет многосложный utterance по первому «!»),
      ссылка на utterance удерживается (GC обрывает звук), cancel+пауза
      (склеивание фраз при быстрых нажатиях), автопереход на локальный голос
      при сбое нейроголоса, счётчик сессий гасит устаревшие очереди. */
(function () {
  var synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
  var VOICE_KEY = 'eng_course_voice', RATE_KEY = 'eng_course_rate';
  var AUDIO_BASE = '../audio/';
  var PHRASES = null;      // {текст: файл} | null — манифест ещё грузится
  var audioEl = null;
  var voice = null;
  var current = null;      // анти-GC для синтеза
  var session = 0;
  var timer = null;
  var stopBtn = null, gear = null, panel = null, listEl = null;

  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function speed() { var v = load(RATE_KEY); return v ? parseFloat(v) : 1.0; }

  /* --- манифест готовых записей --- */
  try {
    fetch(AUDIO_BASE + 'manifest.json')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (m) { PHRASES = m && m.phrases ? m.phrases : {}; preloadAll(); })
      .catch(function () { PHRASES = {}; });
  } catch (e) { PHRASES = {}; }

  /* --- предзагрузка записей в blob-кэш: клик 🔊 играет мгновенно, без сети.
         Диагноз 2026-11-05: каждое НОВОЕ соединение к localhost стоило 250–300 мс
         (IPv6 ::1 не слушает, сервер только на 127.0.0.1; http.server — HTTP/1.0,
         без keep-alive). Кэш в памяти снимает сетевой путь целиком. --- */
  var BLOBS = {};   // текст -> blob:-URL
  function preloadAll() {
    if (!window.URL || !URL.createObjectURL || !window.fetch) return;
    var texts = Object.keys(PHRASES);
    var i = 0;
    (function next() {
      if (i >= texts.length) return;
      var text = texts[i++];
      if (BLOBS[text]) return next();
      fetch(AUDIO_BASE + PHRASES[text])
        .then(function (r) { return r.ok ? r.blob() : null; })
        .then(function (b) { if (b) BLOBS[text] = URL.createObjectURL(b); })
        .catch(function () {})
        .then(next);
    })();
  }

  /* --- <audio>-плеер --- */
  function ensureAudio() {
    if (audioEl) return audioEl;
    audioEl = new Audio();
    audioEl.preservesPitch = true;   // замедление без «злого» тембра
    audioEl.onended = hideStop;
    audioEl.onerror = hideStop;
    return audioEl;
  }
  function stopAudio() {
    if (!audioEl) return;
    audioEl.pause();
    try { audioEl.currentTime = 0; } catch (e) {}
  }

  /* --- запасной путь: речевой синтез очередью по предложениям --- */
  function enVoices() {
    return synth ? synth.getVoices().filter(function (v) { return /^en/i.test(v.lang); }) : [];
  }
  function webOrigin() { return /^https?:$/.test(location.protocol); }
  function isNatural(v) { return !!v && /natural/i.test(v.name); }

  function score(v) {
    var s = 0;
    if (isNatural(v) && webOrigin()) s += 10;
    if (v.localService) s += 4;
    if (/en[-_]GB/i.test(v.lang)) s += 3;
    else if (/en[-_]US/i.test(v.lang)) s += 2;
    if (/(Sonia|Libby|Ryan|Aria|Jenny|Guy|Zira|David|Hazel|George)/i.test(v.name)) s += 1;
    return s;
  }
  function bestVoice(preferNatural) {
    var best = null, bs = -1;
    enVoices().forEach(function (v) {
      if (isNatural(v) !== !!preferNatural) return;
      var s = score(v);
      if (s > bs) { bs = s; best = v; }
    });
    return best;
  }
  function pickVoice() {
    var saved = load(VOICE_KEY);
    var vs = enVoices();
    if (saved) {
      var m = vs.filter(function (v) { return v.name === saved; })[0];
      if (m) { voice = m; markActive(); return; }
    }
    // есть готовые mp3? тогда синтез — лишь запасной путь: надёжный локальный голос;
    // нет mp3 (file://) — тянемся к нейроголосам Edge ради качества
    var haveMp3 = !!(PHRASES && Object.keys(PHRASES).length);
    voice = bestVoice(!haveMp3) || bestVoice(false);
    markActive();
  }
  function splitSentences(text) {
    var parts = text.match(/[^.!?…]+[.!?…]*/g);
    return parts && parts.length ? parts : [text];
  }

  function synthSpeak(my, text, retried) {
    if (!synth) { hideStop(); return; }
    if (!voice || !voice.voiceURI) pickVoice();
    var vv = voice;
    var chunks = splitSentences(text);
    var i = 0;
    function next() {
      if (my !== session) { return; }
      if (i >= chunks.length) { hideStop(); return; }
      var piece = chunks[i++].replace(/^\s+/, '');
      if (!piece) { next(); return; }
      var u = new SpeechSynthesisUtterance(piece);
      if (vv) { u.voice = vv; u.lang = vv.lang; } else { u.lang = 'en-GB'; }
      u.rate = speed();
      u.pitch = 1;
      u.onend = function () { setTimeout(next, 150); };   // пауза между предложениями
      u.onerror = function (e) {
        hideStop();
        if (my !== session) return;
        var err = (e && e.error) || '';
        if (err === 'interrupted' || err === 'canceled') return;
        if (!retried && isNatural(vv)) {
          voice = bestVoice(false) || vv;   // нейроголос не завёлся — локальный
          store(VOICE_KEY, voice.name);
          markActive();
          synthSpeak(my, text, true);
        }
      };
      current = u;
      synth.speak(u);
    }
    next();
  }

  /* --- главная точка входа --- */
  window.speak = function (text) {
    session++;
    var my = session;
    var lastText = text;
    clearTimeout(timer);
    stopAudio();
    if (synth) { try { synth.cancel(); } catch (e) {} }
    var tries = 0;
    var play = function () {
      if (my !== session) return;
      if (PHRASES === null && tries++ < 8) { setTimeout(play, 250); return; }  // ждём манифест
      showStop();
      if (PHRASES && PHRASES[text]) {
        var a = ensureAudio();
        a.src = BLOBS[text] || (AUDIO_BASE + PHRASES[text]);
        a.playbackRate = speed();
        a.play().catch(function () { hideStop(); synthSpeak(my, lastText, false); });
      } else {
        synthSpeak(my, text, false);
      }
    };
    timer = setTimeout(play, 60);
  };

  /* --- кнопка «Стоп» --- */
  function ensureStopBtn() {
    if (stopBtn || !document.body) return;
    stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'speak-stop';
    stopBtn.textContent = '⏹ Стоп';
    stopBtn.addEventListener('click', function () {
      session++;
      clearTimeout(timer);
      stopAudio();
      if (synth) { try { synth.cancel(); } catch (e) {} }
      hideStop();
    });
    document.body.appendChild(stopBtn);
  }
  function showStop() { ensureStopBtn(); if (stopBtn) stopBtn.classList.add('on'); }
  function hideStop() { if (stopBtn) stopBtn.classList.remove('on'); }

  /* --- панель «⚙️ Голос»: скорость + голос запасного синтеза --- */
  function markActive() {
    if (!listEl) return;
    listEl.querySelectorAll('.vopt').forEach(function (b) {
      b.classList.toggle('active', !!voice && b.getAttribute('data-vname') === voice.name);
    });
  }
  function fillList() {
    if (!listEl) return;
    listEl.innerHTML = '';
    var vs = enVoices();
    if (!vs.length) {
      listEl.textContent = 'Английские голоса синтеза не найдены.';
      return;
    }
    vs.forEach(function (v) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'vopt';
      b.setAttribute('data-vname', v.name);
      b.textContent = v.name.replace(/^Microsoft\s*/, '').replace(/ Online \(Natural\)/, ' ★') + ' · ' + v.lang;
      b.addEventListener('click', function () {
        voice = v;
        store(VOICE_KEY, v.name);
        markActive();
      });
      listEl.appendChild(b);
    });
    markActive();
  }
  function buildPanel() {
    if (panel || !document.body) return;
    panel = document.createElement('div');
    panel.className = 'voice-panel';

    var h = document.createElement('div');
    h.className = 'vtitle';
    h.textContent = 'Скорость и запасной голос';
    var x = document.createElement('button');
    x.type = 'button';
    x.className = 'vclose';
    x.textContent = '✕';
    x.addEventListener('click', function () { panel.classList.remove('on'); });
    h.appendChild(x);
    panel.appendChild(h);

    var rateRow = document.createElement('div');
    rateRow.className = 'rate-row';
    var lab = document.createElement('label');
    lab.textContent = 'Скорость';
    var rng = document.createElement('input');
    rng.type = 'range';
    rng.min = '0.5'; rng.max = '1.2'; rng.step = '0.05';
    rng.value = load(RATE_KEY) || '1';
    var val = document.createElement('span');
    val.textContent = rng.value;
    rng.addEventListener('input', function () {
      val.textContent = rng.value;
      store(RATE_KEY, rng.value);
    });
    rateRow.appendChild(lab); rateRow.appendChild(rng); rateRow.appendChild(val);
    panel.appendChild(rateRow);

    var sub = document.createElement('div');
    sub.className = 'vtitle';
    sub.textContent = 'Голос запасного синтеза';
    panel.appendChild(sub);

    listEl = document.createElement('div');
    listEl.className = 'vlist';
    panel.appendChild(listEl);
    fillList();

    var note = document.createElement('div');
    note.className = 'vnote';
    note.innerHTML = 'Основные фразы озвучены заранее (нейроголос) — выбор ниже влияет только на динамические фразы и страницы, открытые без сервера.';
    panel.appendChild(note);

    document.body.appendChild(panel);
  }
  function buildGear() {
    if (gear || !document.body) return;
    gear = document.createElement('button');
    gear.type = 'button';
    gear.className = 'voice-gear';
    gear.title = 'Скорость озвучки и запасной голос';
    gear.textContent = '⚙️ Голос';
    gear.addEventListener('click', function () {
      buildPanel();
      fillList();
      panel.classList.toggle('on');
    });
    document.body.appendChild(gear);
  }

  /* --- кнопки 🔊 у фраз --- */
  window.addSpeakButtons = function (root) {
    (root || document).querySelectorAll('[data-say]').forEach(function (el) {
      if (el.dataset.sayBtnAdded) return;
      el.dataset.sayBtnAdded = '1';
      var b = document.createElement('button');
      b.className = 'speak-btn';
      b.type = 'button';
      b.title = 'Прослушать';
      b.setAttribute('aria-label', 'Прослушать фразу');
      b.textContent = '🔊';
      b.addEventListener('click', function () { window.speak(el.getAttribute('data-say')); });
      el.appendChild(document.createTextNode(' '));
      el.appendChild(b);
    });
  };

  if (synth) synth.addEventListener('voiceschanged', fillList);
  document.addEventListener('DOMContentLoaded', function () {
    window.addSpeakButtons();
    buildGear();
  });
})();
