/* word-hover.js — перевод слова при наведении мыши.

   Оборачивает каждое английское слово из словаря (assets/dictionary.js)
   в <span class="w" data-w="перевод">…</span>; при наведении показывает
   всплывающую подсказку с переводом (стили .w и .wtip — в course.css).

   Автоматически обрабатываются (на DOMContentLoaded):
   - .en — английские фразы в карточках и шпаргалке;
   - .dt-q-text — реплики собеседника в диалог-тренажёре.
   Текст внутри кнопок не переводится сам по себе (русскоязычные надписи
   в словарь не попадают), но виджеты зовут addWordHovers сознательно:
   quiz.js — вопрос и варианты; dialog-trainer.js — реплики собеседника
   и варианты ответа. Переводим всё сразу — так решил ученик (2026-11-05).

   Для динамически созданного текста (конструкторы фраз, реплики диалога):
     el.textContent = …;
     addWordHovers(el);           // window-функция из этого файла; повторный вызов безопасен */
(function () {
  var tip = null;

  function ensureTip() {
    if (tip) return tip;
    tip = document.createElement('div');
    tip.className = 'wtip';
    tip.setAttribute('role', 'tooltip');
    document.body.appendChild(tip);
    return tip;
  }
  function hideTip() { if (tip) tip.classList.remove('on'); }

  function translate(token) {
    var w = token.replace(/^[^\p{L}\p{N}'’]+|[^\p{L}\p{N}'’]+$/gu, '');
    if (!w) return null;
    w = w.replace(/[\u2018\u2019]/g, "'");   // «that’s» в пояснениях = «that's» в словаре
    var d = window.COURSE_DICT_EXACT;
    if (d && d[w]) return d[w];
    d = window.COURSE_DICT;
    return (d && d[w.toLowerCase()]) || null;
  }

  /* Идемпотентно: текст внутри уже созданных span.w при повторном вызове
     не трогается (см. acceptNode), поэтому можно звать после любой замены текста. */
  function wrapRoot(root) {
    if (!root) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (!n.nodeValue || !/\S/.test(n.nodeValue)) return NodeFilter.FILTER_REJECT;
        var p = n.parentNode;
        while (p && p !== root) {
          if (p.classList.contains('w')) return NodeFilter.FILTER_REJECT;
          p = p.parentNode;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (n) {
      var parts = n.nodeValue.split(/(\s+)/);
      var frag = document.createDocumentFragment();
      parts.forEach(function (part) {
        if (!part) return;
        if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
        var tr = translate(part);
        if (!tr) { frag.appendChild(document.createTextNode(part)); return; }
        var s = document.createElement('span');
        s.className = 'w';
        s.setAttribute('data-w', tr);
        s.textContent = part;
        frag.appendChild(s);
      });
      n.parentNode.replaceChild(frag, n);
    });
  }

  /* позиционирование и показ подсказки */
  function showFor(el) {
    var t = ensureTip();
    t.textContent = el.getAttribute('data-w');
    t.style.left = '0px';
    t.style.top = '0px';
    t.classList.add('on');
    var r = el.getBoundingClientRect();
    var tw = t.offsetWidth, th = t.offsetHeight;
    var x = r.left + r.width / 2 - tw / 2;
    x = Math.max(8, Math.min(x, window.innerWidth - tw - 8));
    var y = r.bottom + 7;
    if (y + th > window.innerHeight - 8) y = r.top - th - 7;
    t.style.left = Math.round(x) + 'px';
    t.style.top = Math.round(y) + 'px';
  }

  document.addEventListener('mouseover', function (e) {
    var el = e.target.closest && e.target.closest('.w');
    if (el && el.getAttribute('data-w')) showFor(el); else hideTip();
  });
  document.addEventListener('mouseout', function (e) {
    var el = e.target.closest && e.target.closest('.w');
    if (el) hideTip();
  });
  window.addEventListener('scroll', hideTip, { passive: true });

  /* телефон: наведения нет — тап по слову показывает перевод, тап мимо — прячет */
  if (('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0) {
    document.addEventListener('click', function (e) {
      var el = e.target.closest && e.target.closest('.w');
      if (el && el.getAttribute('data-w')) showFor(el); else hideTip();
    });
  }

  window.addWordHovers = wrapRoot;

  document.addEventListener('DOMContentLoaded', function () {
    // .en — фразы карточек/шпаргалки; .dt-q-text — реплики собеседника;
    // .note — примечания под фразами; .tipbox — советы (там тоже встречается английский)
    document.querySelectorAll('.en, .dt-q-text, .note, .tipbox').forEach(wrapRoot);
  });
})();
