/* voice-check.js — виджет «скажи фразу» с двумя режимами.
   Использование в уроке:
   <div class="say-check" data-phrase="Nice to meet you."></div>
   <script src="../assets/voice-check.js"></script>

   Режим 1 — автопроверка (SpeechRecognition; полноценно работает в Chrome):
   сначала явно запрашивает микрофон через getUserMedia (чтобы точно появилось
   окно разрешения), затем слушает фразу, показывает промежуточный результат
   («Слышу: …») и выносит вердикт по совпадению слов. Если за 6 секунд не пришло
   ни одного события распознавания (сервис «молчит» — так ведёт себя Edge на
   локальных страницах) или ошибки повторяются, виджет сам переходит в режим 2.
   Режим 2 — запись и самопроверка (MediaRecorder): записывает голос ученика,
   проигрывает запись рядом с образцом нейроголоса. Работает в любом браузере
   с доступом к микрофону. */
(function () {
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  function norm(s) {
    return (s || '').toLowerCase()
      .replace(/[^a-z'\s]/g, ' ')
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
  /* Сопоставление «с расходом» слов: каждое услышанное слово закрывает только
     ОДНО слово цели. Без расхода повторяющееся слово («do» в «What do you do?»)
     засчитывалось дважды — неполная фраза получала 100% и ложное «Отлично». */
  function matchWords(target, heard) {
    var words = norm(target).split(' ').filter(Boolean);
    var h = norm(heard).split(' ').filter(Boolean);
    var missed = [];
    words.forEach(function (w) {
      var idx = -1;
      for (var i = 0; i < h.length; i++) {
        if (h[i] === w || lev(w, h[i]) <= 1) { idx = i; break; }
      }
      if (idx === -1) missed.push(w); else h.splice(idx, 1);
    });
    return { missed: missed, total: words.length };
  }
  function overlap(target, heard) {
    var r = matchWords(target, heard);
    return r.total ? (r.total - r.missed.length) / r.total : 0;
  }
  /* какие слова цели НЕ прозвучали (для строгого вердикта) */
  function missingWords(target, heard) {
    return matchWords(target, heard).missed;
  }
  /* «Стерео микшер» / Stereo Mix — запись выходного звука компьютера,
     а не голос ученика: распознавание с ним всегда даёт no-speech */
  function isStereoMix(label) {
    return /микшер|stereo\s*mix|смешан|what you hear/i.test(label || '');
  }

  /* ---------- общий каркас карточки ---------- */
  function frame(box, phrase, title) {
    box.innerHTML = '';
    var p = document.createElement('div');
    p.className = 'phrase';
    p.textContent = phrase;
    box.appendChild(p);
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
    return { controls: controls, status: status, heard: heard, extra: extra };
  }

  function addListenButton(controls, phrase) {
    var listen = document.createElement('button');
    listen.type = 'button';
    listen.textContent = '🔊 Образец';
    listen.addEventListener('click', function () { window.speak(phrase); });
    controls.appendChild(listen);
  }

  /* ---------- режим 1: автопроверка ---------- */
  function buildSpeech(box, phrase) {
    var ui = frame(box, phrase, 'Автопроверка');
    var mic = document.createElement('button');
    mic.type = 'button';
    mic.textContent = '🎤 Сказать вслух';
    ui.controls.appendChild(mic);
    addListenButton(ui.controls, phrase);

    var fails = 0;

    mic.addEventListener('click', function () {
      if (!SR) { switchToRecorder(box, phrase, 'Автопроверка распознаванием работает в Chrome (Android и компьютер). Здесь — режим записи: скажите фразу, запишите и сравните с образцом 🔊.'); return; }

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
        try { rec = new SR(); } catch (e) { switchToRecorder(box, phrase, 'Автопроверка недоступна — режим записи.'); return; }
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
          if (done || gotResult) return;
          // сервис распознавания «молчит» (типично для Edge на localhost) —
          // не висим: сразу переходим на запись и самопроверку
          try { rec.abort(); } catch (e) {}
          switchToRecorder(box, phrase, 'Сервис распознавания в этом браузере не отвечает — включаю запись и самопроверку: скажите фразу, запишите и сравните с образцом 🔊. (Полная автопроверка работает в Chrome.)');
        }, 6000);

        rec.onresult = function (e) {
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
            var best = 0, bestText = '';
            finals.forEach(function (res) {
              for (var k = 0; k < res.length; k++) {
                var alt = res[k].transcript;
                var sc = overlap(phrase, alt);
                if (sc > best) { best = sc; bestText = alt; }
              }
            });
            var missing = missingWords(phrase, bestText);
            if (best >= 0.9) {
              ui.status.className = 'status ok';
              ui.status.textContent = '✓ Отлично! Полная фраза — вас точно поняли бы.';
              ui.heard.textContent = 'Услышано: «' + bestText.trim() + '»';
            } else {
              ui.status.className = 'status err';
              ui.status.textContent = missing.length
                ? 'Не хватает слов: «' + missing.join(' ') + '». Скажите фразу целиком.'
                : 'Почти! Скажите фразу целиком, как в образце 🔊.';
              ui.heard.textContent = 'Услышано: «' + bestText.trim() + '» — цель: «' + phrase + '»';
            }
          }
        };
        rec.onerror = function (e) {
          if (done) return;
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
            switchToRecorder(box, phrase, 'Автопроверка здесь не заводится — переходим на запись и самопроверку.');
          }
        };
        rec.onend = function () {
          clearTimeout(silent);
          if (!done && !gotResult) {
            if (noSpeech) {
              ui.status.className = 'status err';
              ui.status.textContent = 'Не услышал фразу — нажмите 🎤 и скажите сразу, чётко и громко.';
            } else {
              // закончилось без единого результата и без ошибки — тихий отказ сервиса
              switchToRecorder(box, phrase, 'Сервис распознавания не отвечает — включаю запись и самопроверку. (Полная автопроверка работает в Chrome.)');
            }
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

  function buildRecorder(box, phrase, reason) {
    var ui = frame(box, phrase, 'Запись и самопроверка');
    if (reason) {
      ui.status.className = 'status';
      ui.status.textContent = reason;
    }

    var recBtn = document.createElement('button');
    recBtn.type = 'button';
    recBtn.textContent = '🎤 Записать себя';
    ui.controls.appendChild(recBtn);
    addListenButton(ui.controls, phrase);

    var mr = null;
    var stopTimer = null;

    function stopRec() {
      clearTimeout(stopTimer);
      if (mr && mr.state === 'recording') { try { mr.stop(); } catch (e) {} }
      recBtn.textContent = '🎤 Записать ещё раз';
      recBtn.classList.remove('recording');
    }

    recBtn.addEventListener('click', function () {
      if (mr && mr.state === 'recording') { stopRec(); return; }   // повторное нажатие = стоп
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
            ui.status.textContent = 'Запись не получилась — нажмите «Записать ещё раз».';
            return;
          }
          var type = mr.mimeType ||
            (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : 'audio/webm');
          var blob = new Blob(chunks, { type: type });
          ui.extra.innerHTML = '';
          var player = document.createElement('audio');
          player.controls = true;
          player.setAttribute('playsinline', '');
          player.src = URL.createObjectURL(blob);
          ui.extra.appendChild(player);
          ui.status.className = 'status ok';
          ui.status.textContent = 'Послушайте свою запись и образец 🔊 — звучат похоже? Тогда фраза готова.';
          player.play().catch(function () {});   // если браузер не дал автозапуск — ученик нажмёт ▶ сам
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
    });
  }

  function switchToRecorder(box, phrase, reason) {
    buildRecorder(box, phrase, reason);
  }

  window.renderVoiceChecks = function () {
    document.querySelectorAll('.say-check').forEach(function (box) {
      var phrase = box.getAttribute('data-phrase');
      if (!SR) {
        // iPhone/Safari: распознавания нет — сразу честный режим записи,
        // без кнопки автопроверки, которая всё равно переключит сюда
        buildRecorder(box, phrase,
          'Автопроверка распознаванием работает в Chrome (Android и компьютер). ' +
          'Здесь — режим записи: скажите фразу, запишите себя и сравните с образцом 🔊.');
      } else {
        buildSpeech(box, phrase);
      }
    });
  };
  document.addEventListener('DOMContentLoaded', window.renderVoiceChecks);
})();
