/* voice-check.js — виджет «скажи фразу»: два вида карточек, два режима.
   Использование в уроке:

   Вид 1 — фраза на экране (произношение):
   <div class="say-check" data-phrase="Nice to meet you."></div>

   Вид 2 — «скажите по-английски» (припоминание): на экране только русский,
   английская фраза скрыта, пока ученик не скажет её. Карточки кладут в
   общий блок — он считает итог («Сказано правильно: N из M»):
   <div class="say-drill">
     <div class="say-check" data-ru="Приятно познакомиться."
          data-phrase="Nice to meet you."
          data-alt="Pleased to meet you.|It's nice to meet you."
          data-any="anna moscow"></div>
   </div>
   data-alt — другие верные фразы через «|»; data-any — «свободные» слова
   (имя, город): на них проверка не смотрит, ученик говорит свои.

   <script src="../assets/voice-check.js"></script>

   Режим 1 — автопроверка (SpeechRecognition; полноценно работает в Chrome,
   есть и в Safari на iPhone — через Siri): нажатие 🎤 открывает микрофон и
   держит его, пока ученик не скажет фразу, — раздумывать можно не торопясь.
   Показывает промежуточный результат («Слышу: …») и выносит вердикт по
   совпадению слов, как только фраза прозвучала целиком. Неполная фраза —
   подсказка, каких слов не хватает, и микрофон продолжает слушать.
   Распознаватель, закрывшийся по тишине или «оглохший», перезапускается сам.
   Режим 2 — запись и самопроверка (MediaRecorder): записывает голос ученика
   (останавливается сама после паузы), проигрывает запись рядом с образцом
   нейроголоса. Работает в любом браузере с доступом к микрофону.

   На режим 2 виджет уходит, только когда сервис распознавания не отвечает,
   запрещён или ошибки сыплются подряд.

   Вид 2 в режиме 1: успех → фраза открывается; неудача → названы только
   слова, которых не хватает, фраза остаётся скрытой (ещё попытка или 👁).
   Вид 2 в режиме 2: фраза открывается только ПОСЛЕ записи — ученик
   сравнивает себя с образцом и отмечает, совпало ли. */
(function () {
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var PASS = 0.9;   // порог «Отлично»: фраза должна прозвучать целиком
  // iPhone и iPad: у Safari свой распознаватель (через Siri) и свои повадки
  var IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var HERE = document.currentScript && document.currentScript.src;
  var DIAG = HERE ? new URL('../mic-check.html', HERE).href : 'mic-check.html';

  /* числа цифрами → словами: распознаватель часто пишет «2 nights» */
  var NUMS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven',
    'eight', 'nine', 'ten', 'eleven', 'twelve'];
  function norm(s) {
    return (s || '').toLowerCase().replace(/[\u2018\u2019]/g, "'")
      .replace(/\b\d{1,2}\b/g, function (d) { return NUMS[+d] || d; })
      .replace(/[^a-z'\-\s]/g, ' ')   // дефис внутри слова оставляем: «wi-fi»
      .replace(/\s+/g, ' ')
      .trim();
  }
  function lev(a, b) {
    var m = a.length, n = b.length;
    if (Math.abs(m - n) > 2) return 9;
    var d = [];
    for (var i = 0; i <= m; i++) d[i] = [i];
    for (var j = 0; j <= n; j++) d[0][j] = j;
    for (var i2 = 1; i2 <= m; i2++) {
      for (var j2 = 1; j2 <= n; j2++) {
        var cost = a[i2 - 1] === b[j2 - 1] ? 0 : 1;
        d[i2][j2] = Math.min(d[i2 - 1][j2] + 1, d[i2][j2 - 1] + 1, d[i2 - 1][j2 - 1] + cost);
      }
    }
    return d[m][n];
  }
  /* Стяжки разворачиваем до сопоставления: «I'm» и «I am» — одни и те же
     произнесённые слова. Без этого верный ответ «I am good, thanks. And you?»
     получал «Не хватает слов: i'm». */
  var CONTR = {
    "i'm": 'i am', "i'd": 'i would', "i'll": 'i will', "i've": 'i have',
    "don't": 'do not', "doesn't": 'does not', "didn't": 'did not',
    "isn't": 'is not', "aren't": 'are not', "wasn't": 'was not', "weren't": 'were not',
    "couldn't": 'could not', "wouldn't": 'would not', "shouldn't": 'should not',
    "won't": 'will not',
    "it's": 'it is', "that's": 'that is', "there's": 'there is', "here's": 'here is',
    "what's": 'what is', "let's": 'let us',
    "we're": 'we are', "you're": 'you are', "they're": 'they are',
    "you've": 'you have', "we've": 'we have', "they've": 'they have'
  };
  /* raw — слово как его видит ученик («wi-fi» — ОДНО слово: так честен и
     подсчёт точек, и список недостающих слов); parts — как оно звучит
     по отдельности: «wi-fi» → ['wi', 'fi'], «i'm» → ['i', 'am'] */
  function wordsOf(text) {           // [{ raw: «i'm», parts: ['i', 'am'] }]
    return norm(text).split(' ').filter(Boolean).map(function (w) {
      w = w.replace(/^-+|-+$/g, '');           // крайние дефисы — не часть слова
      return { raw: w, parts: (CONTR[w] || w).split(/[\s-]+/) };
    }).filter(function (w) { return /[a-z]/.test(w.raw); });   // без знаков и одиночных апострофов
  }
  /* Сопоставление «с расходом» слов: каждое услышанное слово закрывает только
     ОДНО слово цели. Без расхода повторяющееся слово («do» в «What do you do?»)
     засчитывалось дважды — неполная фраза получала 100% и ложное «Отлично». */
  function matchWords(target, heard, free) {
    var words = wordsOf(target);
    var h = [];
    wordsOf(heard).forEach(function (w) { h = h.concat(w.parts); });
    var missed = [];
    function take(p) {
      for (var i = 0; i < h.length; i++) {
        if (h[i] === p || lev(p, h[i]) <= 1) { h.splice(i, 1); return true; }
      }
      return false;
    }
    function isFree(w) { return !!free && free.indexOf(w.raw) !== -1; }
    // сначала обычные слова — «свободные» (имя, город) берут что останется
    words.forEach(function (w) {
      if (isFree(w)) return;
      var got = w.parts.every(function (p) { return take(p); });
      // «wi-fi», «check-out»: распознаватель часто пишет их слитно — «wifi»,
      // «checkout». Слитный вариант проверяем только у слов с дефисом:
      // у стяжений («i'm» → «iam») он давал бы ложное совпадение с «am».
      if (!got && /-/.test(w.raw)) got = take(w.parts.join(''));
      if (!got) missed.push(w.raw);
    });
    words.forEach(function (w) {
      if (!isFree(w)) return;
      if (h.length) h.shift(); else missed.push(w.raw);
    });
    return { missed: missed, total: words.length };
  }
  function scoreOf(target, heard, free) {
    var r = matchWords(target, heard, free);
    return { score: r.total ? (r.total - r.missed.length) / r.total : 0,
             missed: r.missed, total: r.total };
  }
  /* лучший вердикт по цели и допустимым вариантам (data-alt) */
  function judge(item, heard) {
    var best = null;
    [item.phrase].concat(item.alts || []).forEach(function (t) {
      var r = scoreOf(t, heard, item.free);
      if (!best || r.score > best.score) best = r;
    });
    return best;
  }
  /* «Стерео микшер» / Stereo Mix — запись выходного звука компьютера,
     а не голос ученика: распознавание с ним всегда даёт no-speech */
  function isStereoMix(label) {
    return /микшер|stereo\s*mix|смешан|what you hear/i.test(label || '');
  }
  function readItem(box) {
    return {
      phrase: box.getAttribute('data-phrase'),
      ru: box.getAttribute('data-ru'),
      alts: (box.getAttribute('data-alt') || '').split('|').map(function (s) { return s.trim(); }).filter(Boolean),
      free: (box.getAttribute('data-any') || '').toLowerCase().split(/\s+/).filter(Boolean)
    };
  }
  function plural(n, forms) {
    var m10 = n % 10, m100 = n % 100;
    return forms[(m10 === 1 && m100 !== 11) ? 0 :
      (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) ? 1 : 2];
  }

  /* ---------- общий каркас карточки ---------- */
  function frame(box, item, title) {
    box.innerHTML = '';
    var hidden = !!item.ru;
    var ui = { hidden: hidden };

    if (hidden) {
      var prompt = document.createElement('div');
      prompt.className = 'ru-prompt';
      prompt.textContent = '«' + item.ru + '»';
      box.appendChild(prompt);
    }
    var p = document.createElement('div');
    p.className = 'phrase';
    p.textContent = item.phrase;
    p.hidden = hidden;
    box.appendChild(p);
    var secret = null;
    if (hidden) {
      var n = wordsOf(item.phrase).length;
      secret = document.createElement('div');
      secret.className = 'secret';
      secret.textContent = new Array(n + 1).join('• ') + '— ' + n + ' ' +
        plural(n, ['слово', 'слова', 'слов']);
      box.appendChild(secret);
    }
    if (title) {
      var t = document.createElement('div');
      t.className = 'mode';
      t.textContent = title;
      box.appendChild(t);
    }
    var controls = document.createElement('div');
    controls.className = 'controls';
    box.appendChild(controls);
    var status = document.createElement('div');
    status.className = 'status';
    box.appendChild(status);
    var heard = document.createElement('div');
    heard.className = 'heard';
    box.appendChild(heard);
    var extra = document.createElement('div');
    box.appendChild(extra);
    ui.controls = controls; ui.status = status; ui.heard = heard; ui.extra = extra;

    /* вид 2: фраза открывается только по событию (успех / запись / 👁) */
    ui.reveal = function () {
      if (!hidden || !p.hidden) return;
      p.hidden = false;
      secret.hidden = true;
      p.classList.add('en');
      if (window.addWordHovers) window.addWordHovers(p);   // переводы слов — как везде
    };
    ui.conceal = function () {
      if (!hidden) return;
      p.hidden = true;
      secret.hidden = false;
    };
    return ui;
  }
  function mkButton(text, cls, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    if (cls) b.className = cls;
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }
  function mkListenButton(phrase) {
    return mkButton('🔊 Образец', '', function () { window.speak(phrase); });
  }
  function addListenButton(controls, phrase) {
    controls.appendChild(mkListenButton(phrase));
  }
  function setControls(ui, list) {
    ui.controls.innerHTML = '';
    list.forEach(function (b) { ui.controls.appendChild(b); });
  }
  function markPassed(box) {
    if (box.__passed) return;
    box.__passed = true;
    box.classList.add('passed');
    var drill = box.closest('.say-drill');
    if (drill && drill.__score) drill.__score();
  }

  /* ---------- режим 1: автопроверка ---------- */

  /* Одно нажатие 🎤 — одна сессия прослушивания: микрофон держится открытым,
     пока ученик не скажет фразу, хоть через полминуту раздумий. Распознаватель,
     закрывшийся по тишине или «оглохший», перезапускается сам.

     Прежде было иначе: 6 секунд без результата — и карточка решала, что сервис
     мёртв, и перескакивала на запись. Ученик не успевал вспомнить скрытую фразу
     и получал «говорю — а оно не слушает, потом запись и "угадай сам"». Теперь
     на запись уходим, только когда сервис распознавания действительно мёртв. */
  var T = {
    dead: IS_IOS ? 25000 : 6000,   // нет события start → сервис не отвечает
                                   // (iOS дольше: там могут висеть системные вопросы о доступе)
    stall: 12000,                  // микрофон включился, но слов нет → перезапуск распознавателя
    end: IS_IOS ? 3000 : 2200,     // пауза после речи → фраза договорена
    budget: 45000                  // одно нажатие слушает не дольше; дальше — снова 🎤
  };
  var TXT = {
    pause: 'Пауза. Нажмите 🎤 и скажите фразу.',
    dead: 'Сервис распознавания в этом браузере не отвечает — включаю запись и самопроверку: скажите фразу, запишите и сравните с образцом 🔊. (Полная автопроверка работает в Chrome.)',
    iosDead: 'Распознавание речи в Safari не отвечает. Проверьте, включён ли Siri (Настройки → Siri и поиск), и откройте урок в самом Safari, а не внутри другого приложения. Пока — запись и самопроверка: скажите фразу, запишите и сравните с образцом 🔊.',
    iosService: 'iPhone не разрешает Safari распознавание речи. Включите: Настройки → Конфиденциальность и безопасность → Распознавание речи → включите Safari; и включите Siri (Настройки → Siri и поиск). Пока — запись и самопроверка: скажите фразу, запишите и сравните с образцом 🔊.',
    unstable: 'Автопроверка здесь не заводится — переходим на запись и самопроверку.',
    unavailable: 'Автопроверка недоступна — режим записи.',
    iosAsk: 'iPhone может спросить разрешение на микрофон и на распознавание речи — нажмите «Разрешить» / «ОК».'
  };
  var ERR = {
    'not-allowed': 'Нет доступа к микрофону. ' + (IS_IOS
      ? 'Настройки → Safari → Микрофон → «Спрашивать» или «Разрешить»; затем обновите страницу.'
      : 'Иконка слева от адресной строки → Микрофон → Разрешить; также Windows: Параметры → Конфиденциальность → Микрофон.'),
    'service-not-allowed': 'Сервис распознавания запрещён для сайта. Разрешите микрофон в настройках сайта.',
    'audio-capture': 'Микрофон не найден. Проверьте: Параметры → Система → Звук → Ввод.',
    'network': 'Сервису распознавания нужен интернет — проверьте соединение.'
  };
  var SOFT = /^(Слышу|Слушаю|Включаю|Переподключ|Связь|iPhone)/;   // служебные статусы прослушивания
  var SR_DEAD = null;        // сервис распознавания уже доказал, что мёртв (Chrome/Edge) — не ждём снова

  var ACTIVE = null;         // карточка, которая слушает прямо сейчас (на странице она одна)
  function stopAll() { if (ACTIVE) ACTIVE.stop(); }
  // ушедшая в фон страница слушать не должна
  document.addEventListener('visibilitychange', function () { if (document.hidden) stopAll(); });
  // любое воспроизведение образца глушит прослушивание: иначе микрофон «услышит»
  // образец из колонок и сдаст карточку за ученика
  var say = window.speak;
  if (typeof say === 'function') {
    window.speak = function () { stopAll(); return say.apply(this, arguments); };
  }

  var PERM_OK = false;         // доступ к микрофону уже подтверждён на этой странице
  var deviceChecked = false;   // устройство ввода уже смотрели (не «Стерео микшер» ли)
  function noAccess(e) {
    return 'Нет доступа к микрофону (' + (e && e.name || 'ошибка') + '). Разрешите: иконка слева от адресной строки → Микрофон → Разрешить — и нажмите кнопку снова. На iPhone: Настройки → Safari → Микрофон.';
  }
  function stereoMixMsg(label) {
    return 'В браузере выбрано устройство «' + label + '» — это запись звука самого компьютера, ваш голос туда не попадает. Исправьте: иконка слева от адресной строки → Микрофон → выберите настоящий микрофон (или Windows: Параметры → Система → Звук → Ввод) — и обновите страницу.';
  }
  /* Явный запрос микрофона: окно разрешения появится точно, а заодно узнаем
     устройство ввода. Треки сразу останавливаем — микрофон откроет сам
     распознаватель. */
  function probe() {
    return new Promise(function (resolve, reject) {
      var done = false;
      var guard = setTimeout(function () {   // не короче: ученик может читать вопрос браузера о доступе
        done = true;
        reject({ user: true, message: 'Браузер не отвечает на запрос микрофона. Проверьте, что он не занят другим приложением, и нажмите ещё раз.' });
      }, 30000);
      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
        var track = stream.getAudioTracks()[0];
        var label = (track && track.label) || '';
        stream.getTracks().forEach(function (t) { t.stop(); });
        clearTimeout(guard);
        if (done) return;
        done = true;
        deviceChecked = true;
        if (isStereoMix(label)) { reject({ user: true, stereo: true, message: stereoMixMsg(label) }); return; }
        PERM_OK = true;
        resolve();
      }, function (e) {
        clearTimeout(guard);
        if (done) return;
        done = true;
        reject({ user: true, message: noAccess(e) });
      });
    });
  }
  /* Разрешение на микрофон без лишней работы. Раньше getUserMedia опрашивали
     перед КАЖДЫМ нажатием — отсюда задержка перед «Слушаю…», а на iOS повторный
     запрос после остановки треков умеет зависать. Теперь: на этой странице уже
     записывались или уже проверяли — сразу к распознаванию; в Chrome при
     выданном разрешении — тоже сразу. */
  function ensurePermission() {
    if (liveMic() || PERM_OK) return Promise.resolve();
    var perms = navigator.permissions;
    var known = (perms && perms.query)
      ? perms.query({ name: 'microphone' }).then(function (p) { return p.state; }, function () { return ''; })
      : Promise.resolve('');
    return known.then(function (state) {
      if (state === 'granted') { PERM_OK = true; return; }
      if (state === 'denied') throw { user: true, message: noAccess({ name: 'NotAllowedError' }) };
      return probe();
    });
  }
  /* Устройство ввода смотрим лениво — только когда распознаватель молчит. */
  function checkDevice(next, onStereo) {
    if (deviceChecked || IS_IOS || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return next();
    deviceChecked = true;
    probe().then(next, function (e) { if (e && e.stereo) return onStereo(e.message); next(); });
  }
  /* Вердикт по одной реплике: основной текст плюс варианты распознавателя
     (по одному вместо итогового куска) — берём лучший. text — что услышано. */
  function judgeUtterance(item, a) {
    var main = a.finals.concat(a.interim.trim() ? [a.interim.trim()] : []);
    var best = null;
    function take(list) {
      var t = list.join(' ').replace(/\s+/g, ' ').trim();
      var v = judge(item, t);
      if (!best || v.score > best.score) best = { score: v.score, missed: v.missed, total: v.total, text: t };
    }
    take(main);
    a.alts.forEach(function (alts, i) {
      alts.forEach(function (alt) { var list = main.slice(); list[i] = alt; take(list); });
    });
    return best;
  }
  /* ссылка на страницу проверки микрофона — там, где автопроверка не завелась */
  function diagNote(box) {
    if (box.querySelector('.diag-link')) return;
    var a = document.createElement('a');
    a.className = 'diag-link';
    a.href = DIAG;
    a.target = '_blank';
    a.rel = 'noopener';
    a.style.cssText = 'display:inline-block;margin-top:.5rem;font-size:.85rem';
    a.textContent = 'Не работает? → Проверка микрофона';
    box.appendChild(a);
  }

  function buildSpeech(box, item) {
    var ui = frame(box, item, 'Автопроверка');
    var hidden = ui.hidden;
    var MIC = hidden ? '🎤 Сказать по-английски' : '🎤 Сказать вслух';
    var RETRY = '🎤 Попробовать ещё раз';
    var mic = mkButton(MIC);
    var listen = mkListenButton(item.phrase);
    var showBtn = null, againBtn = null;
    var live = null;       // текущая сессия прослушивания; null — карточка молчит
    var failed = false;    // была неполная фраза — после остановки кнопка предлагает повторить

    function status(cls, text) {
      ui.status.className = 'status' + (cls ? ' ' + cls : '');
      ui.status.textContent = text;
    }
    function listenText() { return 'Слушаю… скажите фразу ' + (hidden ? 'по-английски.' : 'вслух.'); }
    function missText(v) {
      if (hidden && v.missed.length === v.total) {
        // ничего не совпало — не выдаём фразу, только факт
        return 'Фразу не узнал. Скажите её по-английски — целиком, чётко и громко — или откройте ответ 👁.';
      }
      return v.missed.length
        ? 'Не хватает слов: «' + v.missed.join(' ') + '». Скажите фразу целиком.'
        : 'Почти! Скажите фразу целиком, как в образце 🔊.';
    }
    function reminder(v) {      // та же подсказка короче — пока микрофон снова слушает
      if (hidden && v.missed.length === v.total) return 'скажите по-английски — целиком, чётко и громко.';
      if (v.missed.length) return 'не хватает слов: «' + v.missed.join(' ') + '» — скажите фразу целиком.';
      return hidden ? 'скажите фразу целиком.' : 'цель — «' + item.phrase + '». Скажите её целиком.';
    }
    function nextText(s) { return s.lastJudge ? 'Слушаю… ' + reminder(s.lastJudge) : listenText(); }
    function drawControls(escape) {
      setControls(ui, (hidden ? [mic, showBtn] : [mic, listen]).concat(live && escape ? [escapeBtn] : []));
    }
    function refreshMic() { mic.textContent = live ? '⏹ Остановить' : (hidden && failed ? RETRY : MIC); }
    function clearTimeouts(s) {
      clearTimeout(s.deadTimer); clearTimeout(s.stallTimer); clearTimeout(s.endTimer);
      clearTimeout(s.idleTimer); clearTimeout(s.restartTimer);
    }
    function stopRec(s) {        // отвязать и остановить текущий распознаватель
      var rec = s.rec;
      s.rec = null;
      if (!rec) return;
      rec.onstart = rec.onresult = rec.onerror = rec.onend = null;
      try { rec.abort(); } catch (e) {}
    }
    function stopListening(byUser) {
      var s = live;
      // ученик сам закрыл микрофон на середине реплики — выдаём вердикт по тому, что успели услышать
      if (byUser && s && s.a && s.a.active && !s.a.judged && !s.a.finished) {
        s.a.judged = true;
        var v = judgeUtterance(item, s.a);
        if (v.score >= PASS) return pass(s, v.text);
        fail(s, v, false);
      }
      live = null;
      if (ACTIVE === s) ACTIVE = null;
      if (!s) return;
      stopRec(s);
      clearTimeouts(s);
      clearTimeout(s.budgetTimer);
      if (SOFT.test(ui.status.textContent)) status('', '');
      refreshMic();
      drawControls(false);
    }
    function rest(s) {           // конец сессии: остались с последней подсказкой
      if (live !== s) return;
      stopListening();
      if (s.lastJudge) status('err', missText(s.lastJudge)); else status('', TXT.pause);
    }
    function budget(s) {          // сессия не длится вечно, но речь на полуслове не обрываем
      if (live !== s) return;
      if (s.a && s.a.active) { s.budgetTimer = setTimeout(function () { budget(s); }, T.end); return; }
      rest(s);
    }
    function giveUp(reason) {    // автопроверка здесь невозможна — честный режим записи
      stopListening();
      if (!IS_IOS) SR_DEAD = reason;
      switchToRecorder(box, item, reason);
      diagNote(box);
    }
    function halt(msg) {         // ошибка, которую решает сам ученик (доступ, микрофон)
      stopListening();
      status('err', msg);
      diagNote(box);
    }
    function passed() {
      markPassed(box);
      ui.reveal();
      againBtn.textContent = '🔄 Ещё раз';
      setControls(ui, [listen, againBtn]);
    }
    function pass(s, text) {
      s.a.finished = true;
      failed = false;
      stopListening();
      status('ok', '✓ Отлично! Полная фраза — вас точно поняли бы.');
      ui.heard.textContent = 'Услышано: «' + text.trim() + '»';
      if (hidden) passed();
    }
    function fail(s, v, staysOpen) {
      var a = s.a;
      failed = true;
      s.lastJudge = v;
      status('err', missText(v));
      ui.heard.textContent = 'Услышано: «' + v.text.trim() + '»' + (hidden ? '' : ' — цель: «' + item.phrase + '»');
      // следующая реплика — новая попытка: слова двух реплик не склеиваются
      a.finals = []; a.alts = []; a.interim = ''; a.lastFinal = a.seen - 1;
      a.active = false; a.judged = false;
      if (!staysOpen) return;
      // микрофон остаётся открытым; помолчал после подсказки — сессия закончена
      clearTimeout(s.idleTimer);
      s.idleTimer = setTimeout(function () { if (live === s && !s.a.active) rest(s); }, T.stall);
    }

    /* перезапуск распознавателя: новый экземпляр после того, как старый
       закрылся (на некоторых движках одновременно работает один); «зомби»
       end не пришлёт — поэтому ждём недолго */
    function reStart(s, text) {
      clearTimeouts(s);
      var old = s.rec;
      s.rec = null;
      var went = false;
      function go() {
        if (went) return;
        went = true;
        s.restartTimer = setTimeout(function () {
          if (live !== s) return;
          if (Date.now() > s.until) return rest(s);
          runAttempt(s, text);
        }, 250);
      }
      if (!old) return go();
      old.onstart = old.onresult = null;
      old.onend = go; old.onerror = go;
      s.restartTimer = setTimeout(go, 700);
      try { old.abort(); } catch (e) { go(); }
    }

    function runAttempt(s, text, pre) {
      if (live !== s) return;
      clearTimeouts(s);
      var rec;
      try { rec = new SR(); } catch (e) { return giveUp(TXT.unavailable); }
      rec.lang = 'en-US';
      rec.interimResults = true;
      rec.maxAlternatives = 5;
      rec.continuous = !IS_IOS;     // iOS это игнорирует и закрывает сессию после каждой фразы

      /* одна реплика ученика = одна попытка: слова разных реплик не склеиваются
         (иначе фраза, сказанная по кусочкам, засчитается как целая) */
      var a = s.a = { finals: [], alts: [], interim: '', lastFinal: -1, seen: 0,
        active: false, judged: false, started: false, gotAny: false, finished: false,
        lastIsFinal: false, noSpeech: false, t0: Date.now() };
      s.rec = rec;
      status('', pre || text);     // пока распознаватель заводится — важнее подсказка о доступе

      function verdict() {         // реплика целиком: успех или подсказка, микрофон остаётся открыт
        var v = judgeUtterance(item, a);
        if (v.score >= PASS) return pass(s, v.text);
        fail(s, v, true);
      }

      /* не пришло даже `start` — сервис не отвечает (так ведёт себя Edge на
         локальных страницах): один раз переподключаемся, затем — запись */
      s.deadTimer = setTimeout(function () {
        if (live !== s || a.finished || a.started || a.gotAny) return;
        s.dead++;
        if (s.dead >= (IS_IOS ? 1 : 2)) return giveUp(IS_IOS ? TXT.iosDead : TXT.dead);
        drawControls(true);
        reStart(s, 'Переподключаюсь к распознаванию… скажите фразу.');
      }, T.dead);

      /* микрофон включился, а слов всё нет: ученик может говорить, а распознаватель
         его не слышит («оглох»). Перезапуск обычно возвращает слух. */
      function armStall() {
        clearTimeout(s.stallTimer);
        if (a.gotAny) return;
        s.stallTimer = setTimeout(function () {
          if (live !== s || a.finished || a.gotAny) return;
          s.stalls++;
          drawControls(true);              // запасной выход: запись и самопроверка руками
          stopRec(s);
          clearTimeout(s.endTimer);
          checkDevice(function () {
            s.restartTimer = setTimeout(function () {
              if (live !== s) return;
              if (Date.now() > s.until) return rest(s);
              runAttempt(s, s.stalls === 1
                ? 'Слушаю… Если вы уже говорили — повторите: микрофон я перезапустил.'
                : listenText());
            }, 250);
          }, halt);
        }, T.stall);
      }

      rec.onstart = function () {
        if (live !== s || a.finished) return;
        a.started = true;
        clearTimeout(s.deadTimer);
        status('', text);
        armStall();
      };
      rec.onresult = function (e) {
        if (live !== s || a.finished) return;
        clearTimeout(s.idleTimer);         // ученик снова говорит — пауза отменяется
        if (!a.gotAny) { a.gotAny = true; clearTimeout(s.stallTimer); }
        a.seen = e.results.length;
        for (var i = e.resultIndex; i < a.seen; i++) {
          var r = e.results[i];
          if (!r.isFinal || i <= a.lastFinal) continue;   // итог каждого куска берём один раз
          a.lastFinal = i;
          a.finals.push(r[0].transcript.trim());
          var alts = [];
          for (var k = 1; k < r.length; k++) alts.push(r[k].transcript.trim());
          a.alts.push(alts);
        }
        a.interim = '';                    // черновики меняются — собираем заново
        for (i = Math.max(e.resultIndex, a.lastFinal + 1); i < a.seen; i++) {
          if (!e.results[i].isFinal) a.interim += ' ' + e.results[i][0].transcript;
        }
        var shown = (a.finals.join(' ') + ' ' + a.interim).replace(/\s+/g, ' ').trim();
        if (!norm(shown)) return;
        if (!a.active) { a.active = true; a.judged = false; }
        a.lastIsFinal = !!(a.seen && e.results[a.seen - 1].isFinal);
        status('', 'Слышу: ' + shown);
        var v = judgeUtterance(item, a);
        if (v.score >= PASS) return pass(s, v.text);   // все слова на месте — не ждём конца
        clearTimeout(s.endTimer);
        s.endTimer = setTimeout(function () {          // помолчал после речи — фраза договорена
          if (live !== s || a.finished || !a.active || a.judged) return;
          if (!a.lastIsFinal) {                        // движок не завершил черновик — просим итог
            s.endTimer = setTimeout(function () {      // и его нет — судим по тому, что слышали
              if (live === s && !a.finished && a.active && !a.judged) { a.judged = true; verdict(); }
            }, 1500);
            try { rec.stop(); } catch (e) {}
            return;
          }
          a.judged = true;
          verdict();
        }, T.end);
      };
      rec.onerror = function (e) {
        if (live !== s || a.finished) return;
        var code = e.error || '';
        if (code === 'aborted') return;                            // остановили мы сами
        if (code === 'no-speech') { a.noSpeech = true; return; }   // тишина — решаем в onend
        s.fails++;
        if (code === 'not-allowed' || code === 'audio-capture') return halt(ERR[code] || '');
        if (code === 'service-not-allowed') return giveUp(IS_IOS ? TXT.iosService : ERR[code] + ' Пока — запись и самопроверка.');
        if (s.fails < 3) {
          return reStart(s, code === 'network'
            ? 'Связь с сервисом распознавания прервалась — переподключаюсь…'
            : text);
        }
        giveUp(TXT.unstable);
      };
      rec.onend = function () {
        if (live !== s || a.finished) return;
        clearTimeouts(s);
        s.rec = null;
        if (a.active && !a.judged) {       // движок сам закрыл сессию и прислал итог
          a.judged = true;
          var v = judgeUtterance(item, a);
          if (v.score >= PASS) return pass(s, v.text);
          fail(s, v, false);
        }
        /* сессия закрылась сразу, без ошибки и без единого слова, — сервис тихо
           отказывает (так вёл себя Edge на локальных страницах). Три раза
           подряд — не молотим вхолостую, уходим на запись. */
        if (!a.gotAny && !a.noSpeech && Date.now() - a.t0 < 1500) s.quickEnds = (s.quickEnds || 0) + 1;
        else s.quickEnds = 0;
        if (s.quickEnds >= 3) return giveUp(IS_IOS ? TXT.iosDead : TXT.dead);
        // тишина или конец после реплики — слушаем дальше, без лишнего нажатия
        if (Date.now() > s.until) return rest(s);
        runAttempt(s, nextText(s));
      };
      try { rec.start(); }
      catch (err) {                 // движок отказал (прошлая сессия ещё закрывается) — чуть погодя ещё раз
        stopRec(s);
        clearTimeout(s.deadTimer);
        if (++s.startFails > 3) return giveUp(TXT.unstable);
        s.restartTimer = setTimeout(function () { if (live === s) runAttempt(s, text); }, 400);
      }
    }

    if (hidden) {
      showBtn = mkButton('👁 Показать ответ', '', function () {
        stopListening();
        ui.reveal();
        ui.heard.textContent = '';
        status('', 'Ответ открыт. Повторите фразу за образцом 🔊 — и попробуйте снова без подглядывания.');
        againBtn.textContent = '🔄 Скрыть и попробовать снова';
        setControls(ui, [listen, againBtn]);
      });
      againBtn = mkButton('🔄 Ещё раз', '', function () {
        ui.conceal();
        ui.heard.textContent = '';
        failed = false;
        status('', '');
        refreshMic();
        drawControls(false);
      });
    }
    var escapeBtn = mkButton('🎙 Не слышит? Записать', '', function () {
      stopListening();
      switchToRecorder(box, item, '');
    });

    mic.addEventListener('click', function () {
      if (live) return stopListening(true);       // повторное нажатие — остановить
      if (SR_DEAD) return giveUp(SR_DEAD);       // сервис уже доказал, что мёртв: не ждём ещё раз
      if (ACTIVE && ACTIVE.box !== box) ACTIVE.stop();   // на странице слушает одна карточка
      var s = live = { box: box, stop: stopListening, rec: null, a: null, lastJudge: null,
        until: Date.now() + T.budget, dead: 0, stalls: 0, fails: 0, startFails: 0 };
      ACTIVE = s;
      s.budgetTimer = setTimeout(function () { budget(s); }, T.budget);
      ui.heard.textContent = '';
      var first = IS_IOS && !(PERM_OK || liveMic());     // на iPhone первый раз спрашивают систему
      status('', first ? TXT.iosAsk : 'Включаю микрофон…');
      refreshMic();
      drawControls(first);
      ensurePermission().then(function () {
        if (live === s) runAttempt(s, listenText(), first ? TXT.iosAsk : 'Включаю микрофон…');
      }).catch(function (e) {
        if (live === s) halt(e && e.user ? e.message : noAccess(e));
      });
    });
    refreshMic();
    drawControls(false);
  }

  /* ---------- режим 2: запись и самопроверка ---------- */

  /* Поток микрофона запрашивается ОДИН раз на страницу и переиспользуется
     всеми карточками и повторными записями. Баг iOS Safari (WebKit):
     повторный getUserMedia после остановки треков зависает либо молча
     отдаёт нерабочий трек — отсюда «запись срабатывает только один раз».
     Живой поток в кэше это обходит; треки не останавливаем между записями. */
  var micStream = null;
  function liveMic() {
    return !!(micStream && micStream.getAudioTracks().some(function (t) { return t.readyState === 'live'; }));
  }
  function getMic() {
    if (liveMic()) return Promise.resolve(micStream);
    micStream = null;
    return navigator.mediaDevices.getUserMedia({ audio: true }).then(function (s) {
      micStream = s;
      return s;
    });
  }
  function killMic() {
    if (micStream) micStream.getTracks().forEach(function (t) { t.stop(); });
    micStream = null;
  }

  var REC_TEXT = 'Записываю… скажите фразу. Запись остановится сама, когда вы закончите (или нажмите ⏹).';
  var HEARD_TEXT = 'Слышу вас ✓ Договорите фразу и помолчите — запись остановится сама.';

  /* Аудио для детектора речи. Создать или разбудить AudioContext нужно прямо
     в жесте ученика (нажатии кнопки) — иначе iOS держит его в «паузе». */
  var audioCtx = null;
  function getAudioCtx() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(function () {});
      return audioCtx;
    } catch (e) { return null; }
  }

  /* Детектор речи на записи: ученик говорил и замолчал — запись останавливается
     сама, без второго нажатия. Лучшее усилие: очень тихий или шумный микрофон
     не распознается — сработает страховочный предел или кнопка ⏹.
     onSpeak — первый раз услышали голос; onDone — голос был и закончился.
     Возвращает функцию, отключающую детектор.

     Фон не «выучиваем» заранее: ученик часто начинает говорить в тот же миг,
     что нажал кнопку, — и тогда голос сам становился бы фоном. Вместо этого
     фон — бегущий минимум: любой провал между словами его опускает, и голос
     на его фоне виден как всплеск (в 2,5 раза выше и громче порога). */
  function watchSpeech(ctx, stream, onSpeak, onDone) {
    var node, an;
    try {
      node = ctx.createMediaStreamSource(stream);
      an = ctx.createAnalyser();
      an.fftSize = 1024;
      node.connect(an);
    } catch (e) { return null; }
    var floats = typeof an.getFloatTimeDomainData === 'function';
    var data = floats ? new Float32Array(an.fftSize) : new Uint8Array(an.fftSize);
    var floor = Infinity, voice = 0, silence = 0, spoke = false, last = 0;
    function level() {
      if (floats) an.getFloatTimeDomainData(data); else an.getByteTimeDomainData(data);
      var sum = 0;
      for (var i = 0; i < data.length; i++) { var v = floats ? data[i] : (data[i] - 128) / 128; sum += v * v; }
      return Math.sqrt(sum / data.length);
    }
    var timer = setInterval(function () {
      // время считаем по часам, а не по числу срабатываний: браузер может
      // тикать реже, чем просили (фоновая вкладка, слабый телефон)
      var now = performance.now(), dt = Math.min(200, last ? now - last : 60);
      last = now;
      var rms = level();
      if (rms < floor) floor = rms;                          // провал — фон сразу опускаем
      var speech = rms > 0.012 && rms > floor * 2.5;
      if (speech) {
        voice += dt; silence = 0;
        if (!spoke) { spoke = true; onSpeak(); }
      } else {
        floor = floor * 0.9 + rms * 0.1;                     // фон меняется — подстраиваемся
        silence = voice >= 450 ? silence + dt : 0;
      }
      if (voice >= 450 && silence >= 2400) stop(true);       // пауза 2,4 с — фраза договорена
    }, 60);
    function stop(finished) {
      clearInterval(timer);
      try { node.disconnect(); } catch (e) {}
      if (finished) onDone();
    }
    return function () { stop(false); };
  }

  /* Одна запись: микрофон из кэша; стоп — сам после паузы в речи, по повторному
     нажатию или через 12 с. onDone(blob) — готовая запись; все ошибки —
     понятным текстом в ui.status. */
  function Recorder(ui, recBtn, onDone) {
    var self = this;
    var mr = null, stopTimer = null, stopVad = null;
    this.after = '🎤 Записать ещё раз';   // надпись на кнопке после записи

    function stopRec() {
      clearTimeout(stopTimer);
      if (stopVad) { stopVad(); stopVad = null; }
      if (mr && mr.state === 'recording') { try { mr.stop(); } catch (e) {} }
      recBtn.textContent = self.after;
      recBtn.classList.remove('recording');
    }
    this.stop = stopRec;
    this.isRecording = function () { return !!(mr && mr.state === 'recording'); };

    this.start = function () {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
        ui.status.className = 'status err';
        ui.status.textContent = 'Запись не поддерживается этим браузером. Просто повторите фразу за образцом 🔊 три раза.';
        return;
      }
      ui.status.className = 'status';
      ui.status.textContent = REC_TEXT;
      var ctx = getAudioCtx();

      var guard = setTimeout(function () {   // getUserMedia иногда зависает — не молчим
        ui.status.className = 'status err';
        ui.status.textContent = 'Микрофон не отвечает. Обновите страницу и попробуйте ещё раз. Если снова нет — проверьте разрешение: на iPhone Настройки → Safari → Микрофон.';
      }, 9000);

      getMic().then(function (stream) {
        var t = stream.getAudioTracks()[0];
        if (t && t.readyState === 'live') return stream;
        killMic();                       // кэш умер (баг браузера/пауза) — пересоздаём сразу
        return getMic();
      }).then(function (stream) {
        clearTimeout(guard);
        var track = stream && stream.getAudioTracks()[0];
        if (!track || track.readyState !== 'live') {
          ui.status.className = 'status err';
          ui.status.textContent = 'Микрофон не отвечает. Обновите страницу и попробуйте ещё раз. На iPhone: Настройки → Safari → Микрофон.';
          return;
        }
        if (isStereoMix(track.label)) {
          killMic();
          ui.status.className = 'status err';
          ui.status.textContent = 'Записывается «' + track.label + '» — это звук компьютера, а не ваш голос. Выберите настоящий микрофон: иконка слева от адресной строки → Микрофон (или Windows: Параметры → Система → Звук → Ввод) — и обновите страницу.';
          return;
        }
        var chunks = [];
        try { mr = new MediaRecorder(stream); }
        catch (e) {
          ui.status.className = 'status err';
          ui.status.textContent = 'Запись не заводится в этом браузере. Повторите фразу за образцом 🔊 три раза.';
          return;
        }
        mr.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        mr.onstop = function () {
          if (!chunks.length) {
            ui.status.className = 'status err';
            ui.status.textContent = 'Запись не получилась — нажмите кнопку записи ещё раз.';
            return;
          }
          var type = mr.mimeType ||
            (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : 'audio/webm');
          onDone(new Blob(chunks, { type: type }));
        };
        mr.start();
        recBtn.textContent = '⏹ Остановить запись';
        recBtn.classList.add('recording');
        if (ctx) {
          stopVad = watchSpeech(ctx, stream, function () { ui.status.textContent = HEARD_TEXT; }, stopRec);
        }
        stopTimer = setTimeout(stopRec, 12000);   // страховочный предел
      }).catch(function (e) {
        clearTimeout(guard);
        ui.status.className = 'status err';
        ui.status.textContent = 'Нет доступа к микрофону (' + (e && e.name || 'ошибка') + '). Разрешите: значок микрофона в адресной строке → Разрешить. На iPhone: Настройки → Safari → Микрофон.';
      });
    };
  }

  function makePlayer(blob) {
    var player = document.createElement('audio');
    player.controls = true;
    player.setAttribute('playsinline', '');
    player.src = URL.createObjectURL(blob);
    return player;
  }

  /* вид 1 в режиме записи: записать и сравнить с образцом */
  function buildRecorder(box, item, reason) {
    var ui = frame(box, item, 'Запись и самопроверка');
    if (reason) {
      ui.status.className = 'status';
      ui.status.textContent = reason;
    }

    var recBtn = mkButton('🎤 Записать себя');
    ui.controls.appendChild(recBtn);
    addListenButton(ui.controls, item.phrase);

    var rec = new Recorder(ui, recBtn, function (blob) {
      ui.extra.innerHTML = '';
      var player = makePlayer(blob);
      ui.extra.appendChild(player);
      ui.status.className = 'status ok';
      ui.status.textContent = 'Послушайте свою запись и образец 🔊 — звучат похоже? Тогда фраза готова.';
      player.play().catch(function () {});   // если браузер не дал автозапуск — ученик нажмёт ▶ сам
    });
    recBtn.addEventListener('click', function () {
      if (rec.isRecording()) { rec.stop(); return; }   // повторное нажатие = стоп
      rec.start();
    });
  }

  /* вид 2 в режиме записи: английский открывается только ПОСЛЕ записи.
     Отметить «верно» можно лишь записавшись из скрытого состояния — иначе
     карточку нельзя «сдать», просто прочитав ответ. */
  function buildHiddenRecorder(box, item, reason) {
    var ui = frame(box, item, 'Запись и самопроверка');
    var START = 'Нажмите 🎤 и скажите фразу по-английски. Запись остановится сама, когда вы закончите, — затем сравните с образцом.';
    var player = null;

    var recBtn = mkButton('🎤 Сказать по-английски');
    var listen = mkListenButton(item.phrase);
    var showBtn = mkButton('👁 Показать ответ', '', function () {
      opened('Ответ открыт. Повторите фразу за образцом 🔊 — и попробуйте снова без подглядывания.');
    });
    var againBtn = mkButton('🔄 Скрыть и попробовать снова', '', function () { reset(); });
    var okBtn = mkButton('✓ Да, верно', 'grade-ok', function () {
      markPassed(box);
      ui.status.className = 'status ok';
      ui.status.textContent = '✓ Отлично! Фраза вспоминается без подглядывания.';
      ui.grade.hidden = true;
      againBtn.textContent = '🔄 Ещё раз';
      setControls(ui, [listen, againBtn]);
    });
    var noBtn = mkButton('↩ Нет, повторю', 'grade-no', function () {
      opened('Ничего страшного: повторите фразу за образцом 🔊 три раза — и попробуйте снова.');
    });

    var grade = document.createElement('div');
    grade.className = 'grade';
    grade.hidden = true;
    grade.appendChild(okBtn);
    grade.appendChild(noBtn);
    ui.grade = grade;
    ui.extra.parentNode.insertBefore(grade, ui.extra.nextSibling);

    function dropPlayer() {
      if (player) { player.pause(); player = null; }
      ui.extra.innerHTML = '';
    }
    function reset() {
      ui.conceal();
      dropPlayer();
      ui.status.className = 'status';
      ui.status.textContent = START;
      ui.grade.hidden = true;
      recBtn.textContent = '🎤 Сказать по-английски';
      setControls(ui, [recBtn, showBtn]);
    }
    function opened(msg) {
      ui.reveal();
      dropPlayer();
      ui.status.className = 'status';
      ui.status.textContent = msg;
      ui.grade.hidden = true;
      againBtn.textContent = '🔄 Скрыть и попробовать снова';
      setControls(ui, [listen, againBtn]);
    }

    reset();
    if (reason) ui.status.textContent = reason;

    var rec = new Recorder(ui, recBtn, function (blob) {
      ui.reveal();
      dropPlayer();
      player = makePlayer(blob);
      ui.extra.appendChild(player);
      ui.status.className = 'status';
      ui.status.textContent = 'Сравните свою запись с образцом 🔊. Фраза совпала?';
      ui.grade.hidden = false;
      setControls(ui, [listen, recBtn]);
      player.play().catch(function () {});   // нет автозапуска — ученик нажмёт ▶ сам
    });
    recBtn.addEventListener('click', function () {
      if (rec.isRecording()) { rec.stop(); return; }
      rec.start();
    });
  }

  function switchToRecorder(box, item, reason) {
    if (item.ru) buildHiddenRecorder(box, item, reason);
    else buildRecorder(box, item, reason);
  }

  window.renderVoiceChecks = function () {
    document.querySelectorAll('.say-drill').forEach(function (drill) {
      if (drill.__score) return;
      var line = document.createElement('div');
      line.className = 'drill-score';
      drill.__score = function () {
        var boxes = drill.querySelectorAll('.say-check'), passed = 0;
        boxes.forEach(function (b) { if (b.__passed) passed++; });
        line.textContent = 'Сказано правильно: ' + passed + ' из ' + boxes.length +
          (boxes.length && passed === boxes.length ? ' — отлично! Все фразы ваши.' : '');
      };
      drill.__score();
      drill.appendChild(line);
    });
    var NO_SR = 'В этом браузере нет распознавания речи (оно есть в Chrome на Android и компьютере и в Safari на iPhone). Здесь — режим записи: ';
    document.querySelectorAll('.say-check').forEach(function (box) {
      var item = readItem(box);
      if (!item.phrase) return;
      if (!SR) {
        // распознавания нет — сразу честный режим записи, без кнопки
        // автопроверки, которая всё равно переключит сюда
        switchToRecorder(box, item, NO_SR + (item.ru
          ? 'скажите фразу по-английски в микрофон — запись остановится сама, когда вы закончите, — и сравните с образцом. Английский откроется после записи.'
          : 'скажите фразу в микрофон, запись остановится сама — сравните с образцом 🔊.'));
        diagNote(box);
      } else {
        buildSpeech(box, item);
      }
    });
  };
  document.addEventListener('DOMContentLoaded', window.renderVoiceChecks);
})();
