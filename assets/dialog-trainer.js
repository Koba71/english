/* dialog-trainer.js — разговорный тренажёр: собеседник-аудио ведёт диалог,
   ученик выбирает реплику-ответ. Использование в уроке:

   <div class="dialog-trainer" id="dt1"></div>
   <script src="../assets/dialog-trainer.js"></script>
   <script>
     renderDialog(document.getElementById('dt1'), {
       title: 'Знакомство на конференции',
       steps: [
         {
           say: 'Hi! How are you?',            // реплика собеседника (озвучивается)
           options: [                           // варианты ответа; ok:true у верного
             { t: "I'm good, thanks. And you?", ok: true },
             { t: 'Nice to meet you, too.' },
             { t: 'Sorry, could you repeat that?' }
           ],
           why: 'На «как дела» отвечаем состоянием и возвращаем вопрос.'
         }
       ],
       finish: 'Диалог пройден целиком — отличная работа!'
     });
   </script>

   Правило содержания: варианты внутри шага — одинаковой длины по словам,
   чтобы формат не подсказывал ответ. Ошибка не завершает шаг: показывается
   подсказка why, ученик пробует снова (desirable difficulty). */
(function () {
  window.renderDialog = function (root, cfg) {
    root.classList.add('dt');
    var step = 0;

    var box = document.createElement('div');
    box.className = 'dt-box';

    var head = document.createElement('div');
    head.className = 'dt-head';
    var title = document.createElement('span');
    title.textContent = cfg.title || 'Диалог';
    var dots = document.createElement('span');
    dots.className = 'dt-dots';
    head.appendChild(title);
    head.appendChild(dots);
    box.appendChild(head);

    var qBubble = document.createElement('div');
    qBubble.className = 'dt-q';
    var qText = document.createElement('span');
    qText.className = 'dt-q-text';
    var qBtn = document.createElement('button');
    qBtn.type = 'button';
    qBtn.className = 'speak-btn';
    qBtn.title = 'Повторить вопрос';
    qBtn.setAttribute('aria-label', 'Повторить вопрос');
    qBtn.textContent = '🔊';
    qBubble.appendChild(qText);
    qBubble.appendChild(document.createTextNode(' '));
    qBubble.appendChild(qBtn);
    box.appendChild(qBubble);

    var opts = document.createElement('div');
    opts.className = 'dt-opts';
    box.appendChild(opts);

    var why = document.createElement('div');
    why.className = 'dt-why';
    box.appendChild(why);

    root.appendChild(box);

    var start = document.createElement('button');
    start.type = 'button';
    start.className = 'dt-start';
    start.textContent = '▶ Начать диалог';
    root.insertBefore(start, root.firstChild);

    function renderDots() {
      var s = '';
      for (var i = 0; i < cfg.steps.length; i++) s += (i < step ? '●' : i === step ? '◉' : '○');
      dots.textContent = s + ' ' + Math.min(step + 1, cfg.steps.length) + '/' + cfg.steps.length;
    }

    function playQ() {
      qBtn.onclick = function () { window.speak(cfg.steps[step].say); };
      window.speak(cfg.steps[step].say);
    }

    function show() {
      renderDots();
      if (step >= cfg.steps.length) {
        qBubble.style.display = 'none';
        opts.innerHTML = '';
        why.className = 'dt-why ok';
        why.textContent = cfg.finish || 'Диалог пройден целиком — отличная работа!';
        return;
      }
      qBubble.style.display = 'inline-block';
      var st = cfg.steps[step];
      qText.textContent = st.say;
      if (window.addWordHovers) window.addWordHovers(qText);  // переводы слов по наведению
      opts.innerHTML = '';
      why.textContent = '';
      why.className = 'dt-why';
      var answered = false;
      st.options.forEach(function (o) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'dt-opt';
        b.textContent = o.t;
        b.addEventListener('click', function () {
          if (answered && o.ok) { /* уже угадано — просто идём дальше по таймеру */ }
          if (o.ok) {
            answered = true;
            b.classList.add('ok');
            why.className = 'dt-why ok';
            why.textContent = '✓ ' + (st.why || 'Верно!');
            if (window.addWordHovers) window.addWordHovers(why);  // английский в подсказке — с переводом
            opts.querySelectorAll('.dt-opt').forEach(function (x) { x.disabled = true; });
            setTimeout(function () {
              step++;
              show();
              if (step < cfg.steps.length) playQ();
            }, 1600);
          } else {
            b.classList.add('no');
            why.className = 'dt-why no';
            why.textContent = st.why || 'Не то — попробуйте другую реплику.';
            if (window.addWordHovers) window.addWordHovers(why);  // английский в подсказке — с переводом
          }
        });
        opts.appendChild(b);
      });
      // переводы слов в вариантах ответа — сразу (так решил ученик)
      if (window.addWordHovers) window.addWordHovers(opts);
    }

    start.addEventListener('click', function () {
      start.remove();
      show();
      playQ();
    });
  };
})();
