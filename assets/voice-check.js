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

   Режим 1 — автопроверка (SpeechRecognition; полноценно работает в Chrome):
   сначала явно запрашивает микрофон через getUserMedia (чтобы точно появилось
   окно разрешения), затем слушает фразу, показывает промежуточный результат
   («Слышу: …») и выносит вердикт по совпадению слов. Если за 6 секунд не пришло
   ни одного события распознавания (сервис «молчит» — так ведёт себя Edge на
   локальных страницах) или ошибки повторяются, виджет сам переходит в режим 2.
   Режим 2 — запись и самопроверка (MediaRecorder): записывает голос ученика,
   проигрывает запись рядом с образцом нейроголоса. Работает в любом браузере
   с доступом к микрофону.

   Вид 2 в режиме 1: успех → фраза открывается; неудача → названы только
   слова, которых не хватает, фраза остаётся скрытой (ещё попытка или 👁).
   Вид 2 в режиме 2: фраза открывается только ПОСЛЕ записи — ученик
   сравнивает себя с образцом и отмечает, совпало ли. */
(function () {
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var PASS = 0.9;   // порог «Отлично»: фраза должна прозвучать целиком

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
  function buildSpeech(box, item, reason) {
    var ui = frame(box, item, 'Автопроверка');
    var hidden = ui.hidden;
    if (reason) { ui.status.className = 'status'; ui.status.textContent = reason; }

    var mic = mkButton(hidden ? '🎤 Сказать по-английски' : '🎤 Сказать вслух');
    var listen = mkListenButton(item.phrase);
    var showBtn = null, againBtn = null;

    function passed() {
      markPassed(box);
      ui.reveal();
      againBtn.textContent = '🔄 Ещё раз';
      setControls(ui, [listen, againBtn]);
    }
    if (hidden) {
      showBtn = mkButton('👁 Показать ответ', '', function () {
        ui.reveal();
        ui.heard.textContent = '';
        ui.status.className = 'status';
        ui.status.textContent = 'Ответ открыт. Повторите фразу за образцом 🔊 — и попробуйте снова без подглядывания.';
        againBtn.textContent = '🔄 Скрыть и попробовать снова';
        setControls(ui, [listen, againBtn]);
      });
      againBtn = mkButton('🔄 Ещё раз', '', function () {
        ui.conceal();
        ui.heard.textContent = '';
        ui.status.className = 'status';
        ui.status.textContent = '';
        mic.textContent = '🎤 Сказать по-английски';
        setControls(ui, [mic, showBtn]);
      });
      setControls(ui, [mic, showBtn]);
    } else {
      ui.controls.appendChild(mic);
      addListenButton(ui.controls, item.phrase);
    }

    var fails = 0;
    var session = 0;   // устаревшие события прошлой попытки не трогают карточку

    mic.addEventListener('click', function () {
      if (!SR) { switchToRecorder(box, item, 'Автопроверка распознаванием работает в Chrome (Android и компьютер). Здесь — режим записи: скажите фразу, запишите и сравните с образцом 🔊.'); return; }

      ui.status.className = 'status';
      ui.status.textContent = 'Проверяю микрофон…';
      ui.heard.textContent = '';

      // явный запрос микрофона: окно разрешения появится точно, ошибки понятны
      var permTimer = setTimeout(function () {
        ui.status.className = 'status err';
        ui.status.textContent = 'Браузер не отвечает на запрос микрофона. Проверьте, что он не занят другим приложением, и нажмите ещё раз.';
      }, 8000);

      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
        clearTimeout(permTimer);
        var label = stream.getAudioTracks()[0].label || '';
        stream.getTracks().forEach(function (t) { t.stop(); });
        if (isStereoMix(label)) {
          ui.status.className = 'status err';
          ui.status.textContent = 'В браузере выбрано устройство «' + label + '» — это запись звука самого компьютера, ваш голос туда не попадает. Исправьте: иконка слева от адресной строки → Микрофон → выберите настоящий микрофон (или Windows: Параметры → Система → Звук → Ввод) — и обновите страницу.';
          return;
        }
        startRecognition();
      }).catch(function (e) {
        clearTimeout(permTimer);
        ui.status.className = 'status err';
        ui.status.textContent = 'Нет доступа к микрофону (' + (e && e.name || 'ошибка') + '). Разрешите: иконка слева от адресной строки → Микрофон → Разрешить — и нажмите кнопку снова. На iPhone: Настройки → Safari → Микрофон.';
      });

      function startRecognition() {
        var rec;
        try { rec = new SR(); } catch (e) { switchToRecorder(box, item, 'Автопроверка недоступна — режим записи.'); return; }
        var my = ++session;
        rec.lang = 'en-US';
        rec.interimResults = true;
        rec.maxAlternatives = 3;
        rec.continuous = false;

        ui.status.className = 'status';
        ui.status.textContent = 'Слушаю… скажите фразу вслух.';

        var gotResult = false;   // приходили ли хоть какие-то результаты
        var noSpeech = false;    // была тишина (ошибка no-speech)
        var done = false;

        var silent = setTimeout(function () {
          if (done || gotResult || my !== session) return;
          // сервис распознавания «молчит» (типично для Edge на localhost) —
          // не висим: сразу переходим на запись и самопроверку
          try { rec.abort(); } catch (e) {}
          switchToRecorder(box, item, 'Сервис распознавания в этом браузере не отвечает — включаю запись и самопроверку: скажите фразу, запишите и сравните с образцом 🔊. (Полная автопроверка работает в Chrome.)');
        }, 6000);

        rec.onresult = function (e) {
          if (my !== session) return;
          gotResult = true;
          var interim = '', finals = [];
          for (var i = 0; i < e.results.length; i++) {
            if (e.results[i].isFinal) finals.push(e.results[i]);
            else interim += e.results[i][0].transcript;
          }
          if (interim) {
            ui.status.className = 'status';
            ui.status.textContent = 'Слышу: ' + interim;
          }
          if (finals.length) {
            done = true;
            clearTimeout(silent);
            var verdict = null, bestText = '';
            finals.forEach(function (res) {
              for (var k = 0; k < res.length; k++) {
                var alt = res[k].transcript;
                var v = judge(item, alt);
                if (!verdict || v.score > verdict.score) { verdict = v; bestText = alt; }
              }
            });
            if (verdict.score >= PASS) {
              ui.status.className = 'status ok';
              ui.status.textContent = '✓ Отлично! Полная фраза — вас точно поняли бы.';
              ui.heard.textContent = 'Услышано: «' + bestText.trim() + '»';
              if (hidden) passed();
            } else {
              var missing = verdict.missed;
              ui.status.className = 'status err';
              if (hidden && missing.length === verdict.total) {
                // ничего не совпало — не выдаём всю фразу, только факт
                ui.status.textContent = 'Фразу не узнал. Скажите её по-английски — целиком, чётко и громко — или откройте ответ 👁.';
              } else {
                ui.status.textContent = missing.length
                  ? 'Не хватает слов: «' + missing.join(' ') + '». Скажите фразу целиком.'
                  : 'Почти! Скажите фразу целиком, как в образце 🔊.';
              }
              ui.heard.textContent = 'Услышано: «' + bestText.trim() + '»' +
                (hidden ? '' : ' — цель: «' + item.phrase + '»');
              if (hidden) mic.textContent = '🎤 Попробовать ещё раз';
            }
          }
        };
        rec.onerror = function (e) {
          if (done || my !== session) return;
          clearTimeout(silent);
          var code = e.error || '';
          if (code === 'aborted') return;
          if (code === 'no-speech') { noSpeech = true; return; }   // расценим в onend
          fails++;
          var msg = {
            'not-allowed': 'Нет доступа к микрофону. Иконка слева от адресной строки → Микрофон → Разрешить; также Windows: Параметры → Конфиденциальность → Микрофон.',
            'service-not-allowed': 'Сервис распознавания запрещён для сайта. Разрешите микрофон в настройках сайта.',
            'audio-capture': 'Микрофон не найден. Проверьте: Параметры → Система → Звук → Ввод.',
            'network': 'Сервису распознавания нужен интернет — проверьте соединение.'
          }[code] || ('Ошибка распознавания: ' + (code || 'неизвестная') + '.');
          ui.status.className = 'status err';
          ui.status.textContent = msg;
          if (code === 'network' || fails >= 3) {
            switchToRecorder(box, item, 'Автопроверка здесь не заводится — переходим на запись и самопроверку.');
          }
        };
        rec.onend = function () {
          if (done || gotResult || my !== session) return;
          clearTimeout(silent);
          if (noSpeech) {
            ui.status.className = 'status err';
            ui.status.textContent = 'Не услышал фразу — нажмите 🎤 и скажите сразу, чётко и громко.';
          } else {
            // закончилось без единого результата и без ошибки — тихий отказ сервиса
            switchToRecorder(box, item, 'Сервис распознавания не отвечает — включаю запись и самопроверку. (Полная автопроверка работает в Chrome.)');
          }
        };
        try { rec.start(); } catch (err) {
          clearTimeout(silent);
          ui.status.className = 'status err';
          ui.status.textContent = 'Микрофон занят — подождите секунду и нажмите ещё раз.';
        }
      }
    });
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

  /* Одна запись: микрофон из кэша, стоп по повторному нажатию или через 12 с.
     onDone(blob) — готовая запись; все ошибки — понятным текстом в ui.status. */
  function Recorder(ui, recBtn, onDone) {
    var self = this;
    var mr = null, stopTimer = null;
    this.after = '🎤 Записать ещё раз';   // надпись на кнопке после записи

    function stopRec() {
      clearTimeout(stopTimer);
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
      ui.status.textContent = 'Записываю… скажите фразу и нажмите кнопку ещё раз, чтобы остановить.';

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
    var START = 'Скажите фразу по-английски и запишите себя — затем сравните с образцом.';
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
    var NO_SR = 'Автопроверка распознаванием работает в Chrome (Android и компьютер). Здесь — режим записи: ';
    document.querySelectorAll('.say-check').forEach(function (box) {
      var item = readItem(box);
      if (!item.phrase) return;
      if (!SR) {
        // iPhone/Safari: распознавания нет — сразу честный режим записи,
        // без кнопки автопроверки, которая всё равно переключит сюда
        switchToRecorder(box, item, NO_SR + (item.ru
          ? 'скажите фразу по-английски, запишите себя и сравните с образцом. Английский откроется после записи.'
          : 'скажите фразу, запишите себя и сравните с образцом 🔊.'));
      } else {
        buildSpeech(box, item);
      }
    });
  };
  document.addEventListener('DOMContentLoaded', window.renderVoiceChecks);
})();
