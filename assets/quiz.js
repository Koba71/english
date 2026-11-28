/* quiz.js — тренажёр «выбери ответ» с мгновенной обратной связью.
   Использование в уроке:

   <div id="quiz"></div>
   <script src="../assets/quiz.js"></script>
   <script>
     renderQuiz(document.getElementById('quiz'), [
       {
         q: 'Собеседник говорит: "Nice to meet you!" Ваш ответ?',
         options: [
           { t: 'Nice to meet you, too.', ok: true },
           { t: "I'm good, thanks. And you?", ok: false },
           { t: 'I will see you later.', ok: false }
         ],
         why: 'На "приятно познакомиться" отвечают тем же: too = «тоже».'
       }
     ]);
   </script>

   Правило содержания (из методики курса): варианты внутри одного вопроса —
   одинаковой длины по словам, чтобы формат не подсказывал ответ. */
(function () {
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  window.renderQuiz = function (root, questions) {
    var score = 0, done = 0;
    var scoreLine = document.createElement('div');
    scoreLine.className = 'quiz-score';
    scoreLine.textContent = 'Результат: —';

    questions.forEach(function (q, qi) {
      var card = document.createElement('div');
      card.className = 'quiz-q';

      var head = document.createElement('div');
      head.className = 'quiz-q-text';
      var num = document.createElement('span');
      num.className = 'quiz-num';
      num.textContent = (qi + 1);
      head.appendChild(num);
      head.appendChild(document.createTextNode(' ' + q.q));
      card.appendChild(head);

      var list = document.createElement('div');
      list.className = 'quiz-opts';
      var buttons = [];

      shuffle(q.options.slice()).forEach(function (opt) {
        var b = document.createElement('button');
        b.className = 'quiz-opt';
        b.type = 'button';
        b.textContent = opt.t;
        b.addEventListener('click', function () {
          if (list.classList.contains('answered')) return;
          list.classList.add('answered');
          buttons.forEach(function (pair) {
            pair.b.disabled = true;
            if (pair.opt.ok) pair.b.classList.add('correct');
          });
          if (!opt.ok) b.classList.add('wrong'); else score++;
          done++;

          var why = document.createElement('div');
          why.className = 'quiz-why ' + (opt.ok ? 'good' : 'bad');
          why.textContent = (opt.ok ? '✓ Верно. ' : '✗ Подумай ещё: ') + (q.why || '');
          card.appendChild(why);
          if (window.addWordHovers) window.addWordHovers(why);  // английский в пояснении — с переводом

          scoreLine.textContent = 'Результат: ' + score + ' из ' + questions.length +
            (done === questions.length ? (score === questions.length ? ' — идеально!' : ' — перечитай пояснения выше.') : '');
        });
        buttons.push({ b: b, opt: opt });
        list.appendChild(b);
      });

      card.appendChild(list);
      // переводы слов: и вопрос, и варианты — сразу (так решил ученик)
      if (window.addWordHovers) window.addWordHovers(card);
      root.appendChild(card);
    });

    root.appendChild(scoreLine);
  };
})();
