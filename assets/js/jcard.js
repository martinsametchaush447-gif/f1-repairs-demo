(() => {
  const OUT = 'cubic-bezier(.22,1,.36,1)';
  const IN = 'cubic-bezier(.33,0,.2,1)';
  const T = (y, s) => 'translate3d(0,' + y + 'px,0)' + (s ? ' scale(' + s + ')' : '');
  function cardKeys({at, stop, win, part}) {
    const below = {opacity:0, transform:T(28), easing:OUT};
    const on = {opacity:1, transform:T(0)};
    const lifted = {opacity:0, transform:T(-18, .985)};
    const keys = [[0, below], [at(stop, .10), below], [at(stop, .16), on]];
    if (win) keys.push([win.inA, {...on, easing:IN}], [part(win.inA, win.inB, .3), {opacity:0, transform:T(-12, .985)}],
      [part(win.outA, win.outB, .7), {opacity:0, transform:T(12), easing:OUT}], [win.outB, on]);
    keys.push([at(stop, .84), {...on, easing:IN}], [at(stop, .90), lifted], [stop.range, lifted]);
    return keys;
  }
  function studioKeys({stop, win, part}) {
    const below = {opacity:0, transform:T(16), easing:OUT}, on = {opacity:1, transform:T(0)};
    const lifted = {opacity:0, transform:T(-12, .985)};
    return [[0, below], [part(win.inA, win.inB, .4), below], [part(win.inA, win.inB, .7), on], [part(win.outA, win.outB, .3), {...on, easing:IN}],
      [part(win.outA, win.outB, .6), lifted], [stop.range, lifted]];
  }
  let fill = null, fade = null;
  function progress(journey, scrollTrack, end, h) {
    const bar = journey.querySelector('.jprog');
    fill?.cancel(); fade?.cancel(); fill = fade = null;
    if (!bar || !scrollTrack || !(end > 0)) { bar?.classList.remove('live'); return; }
    const opts = (a, b) => ({timeline:scrollTrack, fill:'both', rangeStart:a + 'px', rangeEnd:b + 'px'});
    fill = bar.firstElementChild.animate([{transform:'scaleX(0)'}, {transform:'scaleX(1)'}], opts(0, end));
    fade = bar.animate([{opacity:1}, {opacity:0}], opts(end + .1*h, end + .6*h));
    bar.classList.add('live');
  }
  let lastKey = null, lastState = null;
  function rail(journey, stops, current, y) {
    const last = stops.at(-1);
    const state = current ? 'stop' : y < stops[0].start ? 'pre' : y >= last.start + last.range ? 'post' : 'road';
    const key = current ? current.el.dataset.key : '';
    if (state === lastState && key === lastKey) return;
    lastState = state; lastKey = key;
    journey.dataset.jstate = state;
    const links = journey.querySelectorAll('.jside a');
    stops.forEach((stop, i) => {
      const a = links[i];
      if (!a) return;
      a.classList.toggle('on', stop === current);
      a.classList.toggle('done', stop !== current && y >= stop.start + stop.range);
      if (stop === current) a.setAttribute('aria-current', 'step'); else a.removeAttribute('aria-current');
    });
  }
  function studio(journey, on) { journey.classList.toggle('in-studio', on); }
  function jump(event, stops, goToStop) {
    const a = event.target.closest?.('.jside a, .jrail a');
    if (!a) return false;
    const stop = stops.find(s => '#' + s.el.id === a.hash);
    if (!stop) return false;
    event.preventDefault();
    history.replaceState(null, '', a.hash);
    goToStop(stop);
    return true;
  }

  window.F1J = {cardKeys, studioKeys, progress, rail, studio, jump};
})();
