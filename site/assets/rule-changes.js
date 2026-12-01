(function () {
  var bar = document.getElementById('rcfilter');
  if (!bar) return;
  bar.hidden = false;
  var entries = [].slice.call(document.querySelectorAll('.rcentry'));
  var groups = [].slice.call(document.querySelectorAll('.rcgroup'));
  function apply(kind, val) {
    entries.forEach(function (e) {
      var show = kind === 'all' || (kind === 'firm' && e.getAttribute('data-firm') === val) || (kind === 'status' && e.getAttribute('data-status') === val);
      e.hidden = !show;
    });
    groups.forEach(function (g) { g.hidden = !g.querySelector('.rcentry:not([hidden])'); });
  }
  bar.addEventListener('click', function (ev) {
    var b = ev.target.closest('button[data-kind]');
    if (!b) return;
    [].forEach.call(bar.querySelectorAll('.chip'), function (c) { c.classList.remove('on'); });
    b.classList.add('on');
    apply(b.getAttribute('data-kind'), b.getAttribute('data-val'));
  });
})();
