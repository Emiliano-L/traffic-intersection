/*
 * Traffic Intersection — semaphore synchronization demo
 * Original: Emiliano Lucas Chavez, CMPS 3600 (C, pthreads, POSIX semaphores, X11)
 *   3600/a/vrphase3.c — each car is a pthread; two direction groups share an
 *   intersection using a pair of semaphores and per-direction reader counts.
 *
 * Browser port: each car runs as a generator ("thread"). A random scheduler
 * interleaves them one step at a time, and Semaphore.wait() really blocks a
 * car until another car posts — so races, blocking and deadlocks happen
 * for real, not scripted.
 */
(() => {
  'use strict';

  // ── semaphore with FIFO wait queue ──────────────────────────────────────
  class Semaphore {
    constructor(name, value) { this.name = name; this.value = value; this.queue = []; this.holder = null; }
    *wait(car) {
      if (this.value > 0) { this.value--; this.holder = car; return; }
      this.queue.push(car);
      car.blockedOn = this;
      car.waitStart = tick;
      yield;                       // parked until post() hands us the permit
    }
    post() {
      if (this.queue.length) {
        const next = this.queue.shift();
        next.blockedOn = null;
        this.holder = next;        // permit handed directly to the waiter
      } else {
        this.value++;
        this.holder = null;
      }
    }
  }

  // ── world ────────────────────────────────────────────────────────────────
  const W = 640, C = W / 2, HALF = 72;       // canvas size, center, half road width
  const MARGIN = 60, SPAN = W + MARGIN * 2;  // cars wrap around off-screen
  const CAR_LEN = 30, CAR_WID = 18, MIN_GAP = 8;
  const GROUP_NAMES = ['E–W', 'N–S'];

  // 8 lanes: 2 per direction (horizontal = group 0, vertical = group 1)
  const LANES = [
    { axis: 'x', dir: +1, at: C + 22 }, { axis: 'x', dir: -1, at: C - 22 },
    { axis: 'y', dir: +1, at: C - 22 }, { axis: 'y', dir: -1, at: C + 22 },
    { axis: 'x', dir: +1, at: C + 52 }, { axis: 'x', dir: -1, at: C - 52 },
    { axis: 'y', dir: +1, at: C - 52 }, { axis: 'y', dir: -1, at: C + 52 },
  ];

  const state = {
    mode: 'improved', ncars: 8, speed: 1, paused: false, slow: false, showCollisions: true,
  };

  let tick = 0, cars = [], S, M, ROOM, readcount, stats, overlapping, deadlock;

  function reset() {
    tick = 0;
    // Emiliano's design: S[0], S[1] — each one is both the group's mutex for
    // readcount AND the lock the *other* group takes to claim the intersection.
    S = [new Semaphore('sems[0]', 1), new Semaphore('sems[1]', 1)];
    // Deadlock-free alternative: per-group mutexes + one shared intersection lock
    M = [new Semaphore('mutex[E–W]', 1), new Semaphore('mutex[N–S]', 1)];
    ROOM = new Semaphore('intersection', 1);
    readcount = [0, 0];
    stats = { collisions: 0, passes: [0, 0], deadlocks: 0, history: [] };
    overlapping = new Set();
    deadlock = null;
    cars = [];
    for (let i = 0; i < state.ncars; i++) addCar(i);
  }

  function addCar(i) {
    const lane = LANES[i % LANES.length];
    const sameLane = cars.filter((c) => c.lane === lane).length;
    const car = {
      id: i, lane, group: lane.axis === 'x' ? 0 : 1,
      // spread cars out along the lane, all starting before the intersection
      s: lane.dir > 0 ? -MARGIN + 10 - sameLane * (CAR_LEN + 40) - Math.random() * 40
                      : W + MARGIN - 10 + sameLane * (CAR_LEN + 40) + Math.random() * 40,
      v: (Math.floor(Math.random() * 3) + 1) * 0.45 + 0.2, // like rand()%3+1 in the C code
      color: `hsl(${(i * 137.5) % 360} 80% 60%)`,
      phase: 'approach', passes: 0, blockedOn: null, waitStart: 0, lastMove: 0,
    };
    car.thread = carThread(car);
    cars.push(car);
  }

  // geometry helpers (s = center position along the lane's axis)
  const front = (c) => c.s + c.lane.dir * CAR_LEN / 2;
  const back = (c) => c.s - c.lane.dir * CAR_LEN / 2;
  const stopLine = (c) => C - c.lane.dir * HALF;              // edge of the box the car enters
  const distToStop = (c) => c.lane.dir * (stopLine(c) - front(c));
  const rect = (c) => c.lane.axis === 'x'
    ? { x: c.s - CAR_LEN / 2, y: c.lane.at - CAR_WID / 2, w: CAR_LEN, h: CAR_WID }
    : { x: c.lane.at - CAR_WID / 2, y: c.s - CAR_LEN / 2, w: CAR_WID, h: CAR_LEN };
  const overlap = (a, b) => !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
  const BOX = { x: C - HALF, y: C - HALF, w: HALF * 2, h: HALF * 2 };
  const inBox = (c) => overlap(rect(c), BOX);

  // distance I can travel before touching the car ahead in my lane (with wrap-around)
  function room(c) {
    let best = Infinity;
    for (const o of cars) {
      if (o === c || o.lane !== c.lane) continue;
      let gap = c.lane.dir * (back(o) - front(c));
      if (gap < -CAR_LEN) gap += SPAN;
      if (gap >= -CAR_LEN && gap < best) best = gap;
    }
    return best - MIN_GAP;
  }

  function move(c, maxDist = Infinity) {
    if (state.paused) return false;
    const d = Math.max(0, Math.min(c.v, room(c), maxDist));
    if (d <= 0) return false;
    c.s += c.lane.dir * d;
    c.lastMove = tick;
    // wrap around once fully off-screen (like the original's continuous loop)
    if (c.lane.dir > 0 && back(c) > W + MARGIN) { c.s -= SPAN; c.phase = 'approach'; }
    if (c.lane.dir < 0 && back(c) < -MARGIN) { c.s += SPAN; c.phase = 'approach'; }
    return true;
  }

  // ── entry / exit protocols ───────────────────────────────────────────────
  // Emiliano's algorithm, from traffic() in vrphase3.c (one yield = a point
  // where another thread may be scheduled):
  //   sem_wait(&sems[semnum]); readcount[semnum]++;
  //   if (readcount[semnum] == 1) sem_wait(&sems[other_sem]);
  //   sem_post(&sems[semnum]);
  function* enterEmiliano(c) {
    const g = c.group, o = 1 - g;
    yield* S[g].wait(c); yield;
    readcount[g]++; yield;
    if (readcount[g] === 1) { yield* S[o].wait(c); yield; }
    S[g].post();
  }
  //   sem_wait(&sems[semnum]); readcount[semnum]--;
  //   if (readcount[semnum] == 0) sem_post(&sems[other_sem]);
  //   sem_post(&sems[semnum]);
  function* exitEmiliano(c) {
    const g = c.group, o = 1 - g;
    yield* S[g].wait(c); yield;
    readcount[g]--; yield;
    if (readcount[g] === 0) S[o].post();
    S[g].post();
  }

  // Deadlock-free variant: same lightswitch idea, but each direction's readcount
  // gets its own mutex and both directions compete for ONE intersection lock,
  // so no car ever holds one lock while waiting on the other direction's.
  function* enterImproved(c) {
    const g = c.group;
    yield* M[g].wait(c); yield;
    readcount[g]++; yield;
    if (readcount[g] === 1) { yield* ROOM.wait(c); yield; }
    M[g].post();
  }
  function* exitImproved(c) {
    const g = c.group;
    yield* M[g].wait(c); yield;
    readcount[g]--; yield;
    if (readcount[g] === 0) ROOM.post();
    M[g].post();
  }

  // ── each car's thread ────────────────────────────────────────────────────
  function* carThread(c) {
    for (;;) {
      const d = distToStop(c);
      if (c.phase === 'approach' && d <= c.v && d >= -1) {
        // pull up to the stop line, then ask for the intersection
        while (distToStop(c) > 0.01) { move(c, distToStop(c)); yield; }
        c.phase = 'waiting';
        c.waitStart = tick;
        if (state.mode === 'emiliano') yield* enterEmiliano(c);
        else if (state.mode === 'improved') yield* enterImproved(c);
        // critical section: drive until clear of the intersection
        c.phase = 'inside';
        do {
          move(c);
          if (state.slow) { yield; yield; yield; }   // 'S' = slow mode in the original
          yield;
        } while (inBox(c));
        c.passes++;
        stats.passes[c.group]++;
        stats.history.push({ t: tick, g: c.group });
        c.phase = 'leaving';
        if (state.mode === 'emiliano') yield* exitEmiliano(c);
        else if (state.mode === 'improved') yield* exitImproved(c);
      } else {
        move(c);
        yield;
      }
    }
  }

  // ── scheduler: run one step of every runnable thread, in random order ────
  function step() {
    tick++;
    const order = cars.filter((c) => !c.blockedOn);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (const c of order) if (!c.blockedOn) c.thread.next();
    detectCollisions();
    detectDeadlock();
  }

  function detectCollisions() {
    const now = new Set();
    for (let i = 0; i < cars.length; i++)
      for (let j = i + 1; j < cars.length; j++)
        if (overlap(rect(cars[i]), rect(cars[j]))) {
          const k = i + ',' + j;
          now.add(k);
          if (!overlapping.has(k)) {
            stats.collisions++;
            if (state.showCollisions) flashes.push({ x: (rect(cars[i]).x + rect(cars[j]).x) / 2 + 12, y: (rect(cars[i]).y + rect(cars[j]).y) / 2 + 12, life: 40 });
          }
        }
    overlapping = now;
  }

  // a cycle: car A holds a semaphore B is waiting on, and B holds one A is waiting on
  function detectDeadlock() {
    if (deadlock || state.paused) return;
    for (const a of cars) {
      if (!a.blockedOn) continue;
      const b = a.blockedOn.holder;
      if (b && b.blockedOn && b.blockedOn.holder === a) {
        deadlock = { a, b, semA: a.blockedOn, semB: b.blockedOn, at: tick };
        stats.deadlocks++;
        return;
      }
    }
  }

  // ── rendering ────────────────────────────────────────────────────────────
  const canvas = document.getElementById('road');
  const ctx = canvas.getContext('2d');
  canvas.width = W; canvas.height = W;
  let flashes = [];

  function drawRoads() {
    ctx.fillStyle = '#0b0b0d'; ctx.fillRect(0, 0, W, W);
    ctx.fillStyle = '#2b2b30';
    ctx.fillRect(C - HALF, 0, HALF * 2, W);
    ctx.fillRect(0, C - HALF, W, HALF * 2);
    // lane dashes
    ctx.fillStyle = '#55554a';
    for (let p = 0; p < W; p += 29) {
      if (Math.abs(p + 10 - C) < HALF + 10) continue;
      ctx.fillRect(C - 2, p, 4, 18); ctx.fillRect(p, C - 2, 18, 4);
      ctx.fillStyle = '#3a3a3f';
      ctx.fillRect(C - 37 - 1, p, 2, 12); ctx.fillRect(C + 37 - 1, p, 2, 12);
      ctx.fillRect(p, C - 37 - 1, 12, 2); ctx.fillRect(p, C + 37 - 1, 12, 2);
      ctx.fillStyle = '#55554a';
    }
    // intersection outline (the shared resource)
    const inside = (g) => cars.some((c) => c.group === g && c.phase === 'inside');
    const held = inside(0) ? 0 : inside(1) ? 1 : -1;
    ctx.strokeStyle = held < 0 ? '#aaaa55' : held === 0 ? '#d4a853' : '#7fb3ff';
    ctx.lineWidth = 2;
    ctx.strokeRect(C - HALF, C - HALF, HALF * 2, HALF * 2);
    // stop lines + signal lights per approach
    const light = (x, y, g) => {
      const green = state.mode === 'none' ? true : inside(g);
      ctx.fillStyle = '#111'; ctx.fillRect(x - 7, y - 7, 14, 14);
      ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fillStyle = green ? '#3ddc84' : '#ff4d4d'; ctx.fill();
    };
    light(C - HALF - 14, C + HALF + 14, 0); light(C + HALF + 14, C - HALF - 14, 0);
    light(C - HALF - 14, C - HALF - 14, 1); light(C + HALF + 14, C + HALF + 14, 1);
  }

  function drawCars() {
    for (const c of cars) {
      const r = rect(c);
      ctx.fillStyle = c.color;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';      // windshield, like the original's inner rect
      ctx.fillRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6);
      if (c.blockedOn) {                       // waiting on a semaphore
        ctx.strokeStyle = deadlock && (c === deadlock.a || c === deadlock.b) ? '#ff3b3b' : '#ffffff';
        ctx.lineWidth = 2; ctx.strokeRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4);
      }
      ctx.fillStyle = '#fff'; ctx.font = 'bold 10px ui-monospace, monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(c.id + 1), r.x + r.w / 2, r.y + r.h / 2);
    }
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i];
      ctx.strokeStyle = `rgba(255,60,60,${f.life / 40})`; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(f.x, f.y, 26 - f.life / 3, 0, Math.PI * 2); ctx.stroke();
      if (--f.life <= 0) flashes.splice(i, 1);
    }
    if (deadlock) {
      ctx.fillStyle = 'rgba(10,10,12,0.8)'; ctx.fillRect(0, W / 2 - 46, W, 110);
      ctx.fillStyle = '#ff5a5a'; ctx.font = 'bold 26px ui-monospace, monospace'; ctx.textAlign = 'center';
      ctx.fillText('DEADLOCK', W / 2, W / 2 - 16);
      ctx.fillStyle = '#ddd'; ctx.font = '12px ui-monospace, monospace';
      ctx.fillText(`car ${deadlock.a.id + 1} holds ${deadlock.semB.name}, waits on ${deadlock.semA.name}`, W / 2, W / 2 + 8);
      ctx.fillText(`car ${deadlock.b.id + 1} holds ${deadlock.semA.name}, waits on ${deadlock.semB.name}`, W / 2, W / 2 + 26);
      ctx.fillStyle = '#d4a853'; ctx.fillText('press R or Reset to restart', W / 2, W / 2 + 50);
    }
  }

  // stats panel (the original opened this as a separate forked "stat window")
  const $ = (id) => document.getElementById(id);
  function updatePanel() {
    const sems = state.mode === 'emiliano' ? S : state.mode === 'improved' ? [M[0], M[1], ROOM] : [];
    $('sems').innerHTML = sems.length ? sems.map((s) =>
      `<tr><td>${s.name}</td><td>${s.value}</td><td>${s.queue.length}</td><td>${s.holder && s.value === 0 ? 'car ' + (s.holder.id + 1) : '—'}</td></tr>`).join('')
      : '<tr><td colspan="4" class="dim">no synchronization</td></tr>';
    $('rc0').textContent = readcount[0];
    $('rc1').textContent = readcount[1];
    $('collisions').textContent = stats.collisions;
    $('collisions').className = stats.collisions ? 'bad' : 'good';
    const window = 60 * 10; // throughput over the last ~10s of simulated time
    stats.history = stats.history.filter((h) => tick - h.t < window);
    const per = (g) => stats.history.filter((h) => h.g === g).length;
    $('tp0').textContent = per(0); $('tp1').textContent = per(1);
    const longest = (g) => Math.max(0, ...cars.filter((c) => c.group === g && c.phase === 'waiting').map((c) => tick - c.waitStart));
    $('wait0').textContent = (longest(0) / 60).toFixed(1) + 's';
    $('wait1').textContent = (longest(1) / 60).toFixed(1) + 's';
    $('deadlocks').textContent = stats.deadlocks;
    $('deadlocks').className = stats.deadlocks ? 'bad' : 'good';
    $('cars').innerHTML = cars.map((c) =>
      `<span class="chip" style="--c:${c.color}">${c.id + 1}<b>${c.passes}</b></span>`).join('');
  }

  // ── controls ─────────────────────────────────────────────────────────────
  function bind() {
    const ncars = $('ncars'), speed = $('speed'), mode = $('mode');
    ncars.oninput = () => { $('ncarsOut').textContent = ncars.value; };
    ncars.onchange = () => { state.ncars = +ncars.value; reset(); };
    speed.oninput = () => { state.speed = +speed.value; $('speedOut').textContent = speed.value + '×'; };
    mode.onchange = () => { state.mode = mode.value; reset(); };
    $('pause').onclick = () => { state.paused = !state.paused; $('pause').textContent = state.paused ? 'Resume' : 'Pause'; };
    $('slow').onclick = () => { state.slow = !state.slow; $('slow').classList.toggle('on', state.slow); };
    $('reset').onclick = reset;
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (k === 'p') $('pause').click();
      if (k === 's') $('slow').click();
      if (k === 'r') reset();
    });
  }

  let panelTimer = 0;
  function frame() {
    if (!state.paused && !deadlock) for (let i = 0; i < state.speed; i++) step();
    drawRoads();
    drawCars();
    if (++panelTimer % 6 === 0) updatePanel();
    requestAnimationFrame(frame);
  }

  bind();
  reset();
  requestAnimationFrame(frame);

  // exposed for automated testing
  window.__traffic = { state, get stats() { return stats; }, get deadlock() { return deadlock; }, get cars() { return cars; }, reset, step };
})();
