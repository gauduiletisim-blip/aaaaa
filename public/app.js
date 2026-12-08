'use strict';

(() => {
  const $ = (selector) => document.querySelector(selector);
  const canvas = $('#theatreCanvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const wrap = $('#canvasWrap');
  const tooltip = $('#seatTooltip');
  const loading = $('#canvasLoading');
  const PROFILE_TOKEN_KEY = 'gauMarineAttendeeToken';
  const LAST_CARD_KEY = 'gauMarineLastCard';
  const ROWS = Array.from({ length: 12 }, (_, index) => String.fromCharCode(65 + index));
  // 12 rows; each row has three seats on the left and three on the right.
  const SEAT_X = [-3.48, -2.52, -1.56, 1.56, 2.52, 3.48];
  const SEAT_W = .72;
  const GUEST_SEAT_LIMIT = 6;
  const DAY_COUNT = 6;
  let projectionPoster = null;
  const posterImage = new Image();
  posterImage.src = '/assets/son-isik-poster.webp';
  posterImage.onload = () => { projectionPoster = posterImage; render(); };

  function seatLimit() {
    return state.attendee?.memberType === 'member' ? 1 : GUEST_SEAT_LIMIT;
  }

  const screens = ['welcomeScreen', 'profileScreen', 'cardLookupScreen', 'memberCardScreen', 'bookingScreen'].reduce((map, id) => {
    map[id] = document.getElementById(id);
    return map;
  }, {});

  const state = {
    memberType: null,
    attendee: null,
    attendeeToken: sessionStorage.getItem(PROFILE_TOKEN_KEY) || '',
    date: dateString(new Date()),
    time: '13:30',
    occupied: new Set(),
    selected: new Set(),
    hovered: null,
    viewMode: 'overview',
    activeSeat: null,
    width: 1,
    height: 1,
    dpr: 1,
    hitAreas: [],
    camera: { x: 0, y: -20, z: 25, tx: 0, ty: 9.4, tz: .15, zoom: 1 },
    cameraAnimation: null,
    toastTimer: null,
    lastCard: null,
  };

  function dateString(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function formatDate(dateValue, options = { day: '2-digit', month: 'long', year: 'numeric' }) {
    const [year, month, day] = dateValue.split('-').map(Number);
    return new Intl.DateTimeFormat('tr-TR', options).format(new Date(year, month - 1, day));
  }

  function rowName(index) {
    return `${index + 1}. sıra`;
  }

  function setBookingStep(step) {
    document.querySelectorAll('.stepper-item').forEach((item, index) => {
      const number = index + 1;
      item.classList.toggle('is-complete', number < step);
      item.classList.toggle('is-current', number === step);
      if (number === step) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    });
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }

  async function api(path, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (state.attendeeToken) headers['X-Attendee-Token'] = state.attendeeToken;
    const response = await fetch(path, { credentials: 'same-origin', headers, ...options });
    let data;
    try { data = await response.json(); } catch { data = {}; }
    if (!response.ok) {
      const error = new Error(data.error || 'İstek tamamlanamadı.');
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function showScreen(id) {
    Object.entries(screens).forEach(([screenId, screen]) => {
      const active = screenId === id;
      screen.hidden = !active;
      screen.classList.toggle('active', active);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (id === 'bookingScreen') {
      requestAnimationFrame(() => {
        resizeCanvas();
        if (state.viewMode !== 'overview') setOverviewCamera(false);
        render();
      });
    }
  }

  function showToast(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.classList.add('visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toast.classList.remove('visible'), 3200);
  }

  function currentIstanbulDateTime() {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date());
    const currentTime = `${parts.find((part) => part.type === 'hour').value}:${parts.find((part) => part.type === 'minute').value}`;
    const currentDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    return { date: currentDate, time: currentTime };
  }

  function availableTimes(dateValue) {
    const times = ['13:30', '16:15', '19:00', '21:45'];
    const current = currentIstanbulDateTime();
    if (dateValue !== current.date) return times;
    return times.filter((time) => time > current.time);
  }

  function chooseInitialSession() {
    const times = availableTimes(state.date);
    if (times.length) state.time = times[0];
    else {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      state.date = dateString(tomorrow);
      state.time = '13:30';
    }
  }

  function updateSessionAvailability() {
    const allowed = availableTimes(state.date);
    document.querySelectorAll('.session-button').forEach((button) => {
      const isAvailable = allowed.includes(button.dataset.time);
      button.disabled = !isAvailable;
      button.classList.toggle('active', button.dataset.time === state.time);
      button.setAttribute('aria-disabled', String(!isAvailable));
    });
    if (!allowed.includes(state.time) && allowed.length) state.time = allowed[0];
  }

  function makeDateButtons() {
    const list = $('#dateList');
    list.innerHTML = '';
    for (let offset = 0; offset < DAY_COUNT; offset += 1) {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      const value = dateString(date);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `date-button${value === state.date ? ' active' : ''}`;
      button.dataset.date = value;
      const dayLabel = offset === 0 ? 'BUGÜN' : offset === 1 ? 'YARIN' : new Intl.DateTimeFormat('tr-TR', { weekday: 'short' }).format(date).replace('.', '').toLocaleUpperCase('tr-TR');
      button.innerHTML = `<span>${dayLabel}</span><b>${String(date.getDate()).padStart(2, '0')}</b>`;
      button.addEventListener('click', () => {
        if (state.date === value) return;
        state.date = value;
        const allowed = availableTimes(value);
        state.time = allowed[0] || '13:30';
        updateSessionAvailability();
        state.selected.clear();
        setOverviewCamera(false);
        updateSelectionUI();
        updateDateButtons();
        loadAvailability();
      });
      list.append(button);
    }
  }

  function updateDateButtons() {
    document.querySelectorAll('.date-button').forEach((button) => button.classList.toggle('active', button.dataset.date === state.date));
  }

  function setupSessionButtons() {
    document.querySelectorAll('.session-button').forEach((button) => {
      button.addEventListener('click', () => {
        if (state.time === button.dataset.time || button.disabled) return;
        state.time = button.dataset.time;
        state.selected.clear();
        setOverviewCamera(false);
        updateSelectionUI();
        document.querySelectorAll('.session-button').forEach((item) => item.classList.toggle('active', item === button));
        loadAvailability();
      });
    });
  }

  async function loadAvailability() {
    try {
      const session = encodeURIComponent(`${state.date}|${state.time}`);
      const result = await api(`/api/seats?session=${session}`);
      state.occupied = new Set(result.occupied || []);
      let removed = false;
      for (const seat of [...state.selected]) {
        if (state.occupied.has(seat)) { state.selected.delete(seat); removed = true; }
      }
      if (removed) showToast('Seçtiğin koltuklardan biri artık müsait değil.');
      updateSelectionUI();
      render();
    } catch (error) {
      showToast(error.message);
    }
  }

  function updateSelectionUI() {
    const list = $('#selectedSeats');
    const selected = [...state.selected].sort((a, b) => a.localeCompare(b));
    list.innerHTML = '';
    const limit = seatLimit();
    $('#seatCount').textContent = `${selected.length} / ${limit}`;
    $('#seatLimitLabel').textContent = `EN FAZLA ${limit} KOLTUK`;
    $('#selectionDescription').textContent = state.attendee?.memberType === 'member'
      ? 'Kulüp üyeleri kendi cihazlarından yalnızca bir kişilik bilet alabilir.'
      : 'Misafir katılımcılar tek rezervasyonda en fazla 6 koltuk seçebilir.';
    $('#selectedTotalLabel').textContent = `${selected.length} KOLTUK`;
    if (!selected.length) {
      const empty = document.createElement('span');
      empty.className = 'selection-empty';
      empty.textContent = 'Henüz koltuk seçmedin.';
      list.append(empty);
    } else {
      for (const seat of selected) {
        const chip = document.createElement('span');
        chip.className = 'seat-chip';
        chip.innerHTML = `<b>${escapeHtml(seat)}</b><small>${Number(seat.slice(1)) <= 3 ? 'SOL' : 'SAĞ'}</small><button type="button" aria-label="${escapeHtml(seat)} koltuğunu kaldır" data-remove-seat="${escapeHtml(seat)}">×</button>`;
        list.append(chip);
      }
    }
    $('#totalPrice').textContent = `${selected.length} / ${limit}`;
    $('#continueButton').disabled = selected.length === 0;
    list.querySelectorAll('[data-remove-seat]').forEach((button) => {
      button.addEventListener('click', () => {
        state.selected.delete(button.dataset.removeSeat);
        updateSelectionUI();
        render();
      });
    });
    renderAccessibleSeats();
    if (screens.bookingScreen.classList.contains('active')) setBookingStep(state.selected.size ? 3 : 2);
    render();
  }

  function renderAccessibleSeats() {
    const host = $('#accessibleSeatPicker');
    if (!host) return;
    host.innerHTML = '';
    for (const seat of SEATS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = seat.id;
      button.disabled = state.occupied.has(seat.id);
      button.setAttribute('aria-pressed', String(state.selected.has(seat.id)));
      button.addEventListener('click', () => chooseSeat(seat.id));
      host.append(button);
    }
  }

  function resizeCanvas() {
    const rect = wrap.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.width = rect.width;
    state.height = rect.height;
    canvas.width = Math.round(rect.width * state.dpr);
    canvas.height = Math.round(rect.height * state.dpr);
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    render();
  }

  const resizeObserver = new ResizeObserver(resizeCanvas);
  resizeObserver.observe(wrap);
  window.addEventListener('resize', resizeCanvas);

  function normalize(v) {
    const length = Math.hypot(v.x, v.y, v.z) || 1;
    return { x: v.x / length, y: v.y / length, z: v.z / length };
  }
  function dot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
  function cross(a, b) { return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }; }
  function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; }

  function cameraBasis() {
    const cam = state.camera;
    const position = { x: cam.x, y: cam.y, z: cam.z };
    const target = { x: cam.tx, y: cam.ty, z: cam.tz };
    const forward = normalize(sub(target, position));
    const right = normalize(cross(forward, { x: 0, y: 0, z: 1 }));
    const up = normalize(cross(right, forward));
    return { position, forward, right, up };
  }

  let basis = cameraBasis();
  function project(point) {
    const relative = sub(point, basis.position);
    const depth = dot(relative, basis.forward);
    if (depth <= .15) return null;
    const horizontal = dot(relative, basis.right);
    const vertical = dot(relative, basis.up);
    // Zoom is part of the animated camera state, so the transition between
    // the overview and seated view changes perspective smoothly as well.
    const focal = Math.min(state.width * 1.58, state.height * 2.55) * (state.camera.zoom || 1);
    return { x: state.width * .5 + horizontal * focal / depth, y: state.height * .51 - vertical * focal / depth, depth };
  }

  function drawPoly(points, fill, stroke = null, lineWidth = 1, alpha = 1) {
    const projected = points.map(project);
    if (projected.some((point) => !point)) return null;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(projected[0].x, projected[0].y);
    projected.slice(1).forEach((point) => ctx.lineTo(point.x, point.y));
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
    ctx.restore();
    return projected;
  }

  function drawLine(a, b, stroke, width = 1, alpha = 1) {
    const p1 = project(a); const p2 = project(b);
    if (!p1 || !p2) return;
    ctx.save(); ctx.globalAlpha = alpha; ctx.strokeStyle = stroke; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke(); ctx.restore();
  }

  function drawBox(x, y, z, w, d, h, palette, outline = null) {
    const x0 = x - w / 2; const x1 = x + w / 2;
    const y0 = y - d / 2; const y1 = y + d / 2;
    const z0 = z; const z1 = z + h;
    const pts = [
      { x: x0, y: y0, z: z0 }, { x: x1, y: y0, z: z0 },
      { x: x0, y: y1, z: z0 }, { x: x1, y: y1, z: z0 },
      { x: x0, y: y0, z: z1 }, { x: x1, y: y0, z: z1 },
      { x: x0, y: y1, z: z1 }, { x: x1, y: y1, z: z1 },
    ];
    const faces = [
      { ids: [2, 3, 7, 6], color: palette.back || palette.side },
      { ids: [0, 2, 6, 4], color: palette.left || palette.side },
      { ids: [1, 3, 7, 5], color: palette.right || palette.side },
      { ids: [0, 1, 5, 4], color: palette.front || palette.side },
      { ids: [4, 5, 7, 6], color: palette.top || palette.front },
      { ids: [0, 1, 3, 2], color: palette.bottom || palette.side },
    ].map((face) => ({ ...face, depth: face.ids.reduce((sum, index) => sum + (project(pts[index])?.depth || 0), 0) / 4 }));
    faces.sort((a, b) => b.depth - a.depth);
    for (const face of faces) drawPoly(face.ids.map((index) => pts[index]), face.color, outline, outline ? .65 : 0);
  }

  function drawImageTriangle(image, source, destination) {
    const [s0, s1, s2] = source;
    const [d0, d1, d2] = destination;
    const dx1 = s1.x - s0.x; const dy1 = s1.y - s0.y;
    const dx2 = s2.x - s0.x; const dy2 = s2.y - s0.y;
    const determinant = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(determinant) < 0.0001) return;
    const du1 = d1.x - d0.x; const dv1 = d1.y - d0.y;
    const du2 = d2.x - d0.x; const dv2 = d2.y - d0.y;
    const a = (du1 * dy2 - du2 * dy1) / determinant;
    const c = (dx1 * du2 - dx2 * du1) / determinant;
    const b = (dv1 * dy2 - dv2 * dy1) / determinant;
    const d = (dx1 * dv2 - dx2 * dv1) / determinant;
    const e = d0.x - a * s0.x - c * s0.y;
    const f = d0.y - b * s0.x - d * s0.y;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(d0.x, d0.y); ctx.lineTo(d1.x, d1.y); ctx.lineTo(d2.x, d2.y);
    ctx.closePath(); ctx.clip();
    ctx.transform(a, b, c, d, e, f);
    ctx.drawImage(image, 0, 0);
    ctx.restore();
  }

  function drawProjectionPoster(corners) {
    const points = corners.map(project);
    if (!points.every(Boolean)) return;
    drawPoly(corners, '#07131d', '#d8b38c', 1.15);
    if (!projectionPoster || !projectionPoster.complete || !projectionPoster.naturalWidth) {
      const [left, right, , top] = points;
      const gradient = ctx.createLinearGradient(left.x, left.y, top.x, top.y);
      gradient.addColorStop(0, '#142d3e');
      gradient.addColorStop(.52, '#577f87');
      gradient.addColorStop(1, '#071722');
      drawPoly(corners, gradient, null, 0);
      return;
    }

    const columns = 48;
    const imageWidth = projectionPoster.naturalWidth;
    const imageHeight = projectionPoster.naturalHeight;
    const leftX = corners[0].x;
    const rightX = corners[1].x;
    const bottomZ = corners[0].z;
    const topZ = corners[3].z;

    for (let index = 0; index < columns; index += 1) {
      const fraction0 = index / columns;
      const fraction1 = (index + 1) / columns;
      const x0 = leftX + (rightX - leftX) * fraction0;
      const x1 = leftX + (rightX - leftX) * fraction1;
      const sx0 = imageWidth * fraction0;
      const sx1 = imageWidth * fraction1;
      const pTL = project({ x: x0, y: corners[0].y, z: topZ });
      const pTR = project({ x: x1, y: corners[0].y, z: topZ });
      const pBR = project({ x: x1, y: corners[0].y, z: bottomZ });
      const pBL = project({ x: x0, y: corners[0].y, z: bottomZ });
      if (![pTL, pTR, pBR, pBL].every(Boolean)) continue;
      const sourceTL = { x: sx0, y: 0 };
      const sourceTR = { x: sx1, y: 0 };
      const sourceBR = { x: sx1, y: imageHeight };
      const sourceBL = { x: sx0, y: imageHeight };
      drawImageTriangle(projectionPoster, [sourceTL, sourceTR, sourceBL], [pTL, pTR, pBL]);
      drawImageTriangle(projectionPoster, [sourceTR, sourceBR, sourceBL], [pTR, pBR, pBL]);
    }
    drawPoly(corners, null, 'rgba(238,219,190,.72)', .8);
  }

  function drawRoom() {
    // Never clip the room while the camera is moving to a seat. The previous
    // view-mode based clipping hid the screen and most of the room mid-flight.
    const roomEndY = 19.25;
    drawPoly([
      { x: -5.25, y: 0, z: 0 }, { x: 5.25, y: 0, z: 0 },
      { x: 5.25, y: roomEndY, z: 0 }, { x: -5.25, y: roomEndY, z: 0 },
    ], '#102c3b', '#426b75', 1);

    // Dedicated central passage between the two three-seat blocks.
    drawPoly([
      { x: -.82, y: .55, z: .025 }, { x: .82, y: .55, z: .025 },
      { x: .82, y: 18.9, z: .025 }, { x: -.82, y: 18.9, z: .025 },
    ], '#183b49', '#4b7880', .75, .9);
    drawLine({ x: 0, y: .8, z: .04 }, { x: 0, y: 18.7, z: .04 }, '#8eb8b0', .65, .25);

    for (let y = .85; y < roomEndY; y += 1.08) {
      drawLine({ x: -5.12, y, z: .012 }, { x: 5.12, y, z: .012 }, '#6e9298', .55, .21);
    }
    for (let x = -4.8; x <= 4.8; x += 1.2) {
      drawLine({ x, y: .3, z: .012 }, { x, y: roomEndY, z: .012 }, '#53717c', .45, .11);
    }
    if (state.viewMode === 'overview') {
      const aislePoint = project({ x: 0, y: 10.25, z: .06 });
      if (aislePoint) {
        ctx.save(); ctx.font = '700 10px Inter, Arial, sans-serif'; ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(190,220,210,.48)'; ctx.fillText('ORTA KORİDOR', aislePoint.x, aislePoint.y); ctx.restore();
      }
    }

    drawPoly([
      { x: -5.25, y: 0, z: 0 }, { x: -5.25, y: roomEndY, z: 0 },
      { x: -5.25, y: roomEndY, z: 3.9 }, { x: -5.25, y: 0, z: 3.9 },
    ], '#0d2737', '#345e69', .8);
    drawPoly([
      { x: 5.25, y: 0, z: 0 }, { x: 5.25, y: roomEndY, z: 0 },
      { x: 5.25, y: roomEndY, z: 3.9 }, { x: 5.25, y: 0, z: 3.9 },
    ], '#0b2232', '#315866', .8);

    for (let y = 1.2; y < roomEndY; y += 1.55) {
      drawLine({ x: -5.22, y, z: .35 }, { x: -5.22, y, z: 3.45 }, '#6b9295', 1, .34);
      drawLine({ x: 5.22, y, z: .35 }, { x: 5.22, y, z: 3.45 }, '#6b9295', 1, .28);
    }
    drawLine({ x: -5.18, y: .4, z: 3.45 }, { x: -5.18, y: roomEndY, z: 3.45 }, '#d4ad83', 1.2, .2);
    drawLine({ x: 5.18, y: .4, z: 3.45 }, { x: 5.18, y: roomEndY, z: 3.45 }, '#d4ad83', 1.2, .18);

    drawPoly([
      { x: -4.65, y: .48, z: 0 }, { x: 4.65, y: .48, z: 0 },
      { x: 4.65, y: .48, z: 4.2 }, { x: -4.65, y: .48, z: 4.2 },
    ], '#0b1e2d', '#557c82', 1);
    drawPoly([
      { x: -4.25, y: .38, z: .10 }, { x: 4.25, y: .38, z: .10 },
      { x: 4.25, y: .38, z: .48 }, { x: -4.25, y: .38, z: .48 },
    ], '#17394a', '#789b98', .8);
    drawPoly([
      { x: -4.12, y: .36, z: .76 }, { x: 4.12, y: .36, z: .76 },
      { x: 4.12, y: .36, z: 3.60 }, { x: -4.12, y: .36, z: 3.60 },
    ], '#061522', '#d8b38c', 1.5);
    const screenCorners = [
      { x: -4.03, y: .345, z: .86 }, { x: 4.03, y: .345, z: .86 },
      { x: 4.03, y: .345, z: 3.51 }, { x: -4.03, y: .345, z: 3.51 },
    ];
    drawProjectionPoster(screenCorners);
    const screenPoints = screenCorners.map(project);
    if (screenPoints.every(Boolean)) {
      ctx.save();
      const centerX = (screenPoints[0].x + screenPoints[1].x) / 2;
      const centerY = (screenPoints[2].y + screenPoints[3].y) / 2;
      const glow = ctx.createRadialGradient(centerX, centerY, 8, centerX, centerY, state.width * .36);
      glow.addColorStop(0, 'rgba(255,230,190,.13)');
      glow.addColorStop(1, 'rgba(255,230,190,0)');
      ctx.fillStyle = glow; ctx.fillRect(0, 0, state.width, state.height);
      ctx.restore();
    }

    for (let y = 2.1; y < 18.7; y += 3.1) {
      for (const x of [-5.14, 5.14]) {
        const point = project({ x, y, z: 2.1 });
        if (!point) continue;
        const radius = Math.max(4, Math.min(18, 240 / point.depth));
        ctx.save();
        const halo = ctx.createRadialGradient(point.x, point.y, 0, point.x, point.y, radius * 2.3);
        halo.addColorStop(0, 'rgba(130,198,190,.3)'); halo.addColorStop(.2, 'rgba(120,175,178,.12)'); halo.addColorStop(1, 'rgba(120,175,178,0)');
        ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(point.x, point.y, radius * 2.3, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(220,193,155,.85)'; ctx.beginPath(); ctx.arc(point.x, point.y, Math.max(1.2, radius * .12), 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }
  }

  function seatPalette(seatId) {
    if (state.occupied.has(seatId)) return { front: '#566b73', side: '#2c414b', left: '#435b64', right: '#243a45', top: '#788f91', back: '#243640' };
    if (state.selected.has(seatId)) return { front: '#cba875', side: '#795f42', left: '#9d8058', right: '#5c4938', top: '#f0d7b6', back: '#4b3a2c' };
    return { front: '#26717d', side: '#123e50', left: '#1d5868', right: '#0c3346', top: '#5aa8a3', back: '#0d2c3d' };
  }

  function drawSeat(seat) {
    const occupied = state.occupied.has(seat.id);
    const selected = state.selected.has(seat.id);
    const hovered = state.hovered === seat.id;
    const palette = seatPalette(seat.id);
    const line = hovered ? '#f6d3a7' : selected ? 'rgba(255,218,171,.72)' : null;
    drawBox(seat.x, seat.y - .08, .40, SEAT_W, .72, .16, palette, line);
    drawBox(seat.x, seat.y + .29, .55, SEAT_W, .18, .86, {
      front: palette.front, side: palette.side, left: palette.left, right: palette.right,
      top: palette.top, back: palette.back,
    }, line);
    const seamA = project({ x: seat.x - .22, y: seat.y + .188, z: 1.36 });
    const seamB = project({ x: seat.x + .22, y: seat.y + .188, z: 1.36 });
    if (seamA && seamB && !occupied) {
      ctx.save(); ctx.strokeStyle = selected ? 'rgba(255,240,211,.78)' : 'rgba(184,224,213,.34)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(seamA.x, seamA.y); ctx.lineTo(seamB.x, seamB.y); ctx.stroke(); ctx.restore();
    }
    for (const direction of [-1, 1]) {
      drawBox(seat.x + direction * .43, seat.y - .06, .53, .10, .72, .18, {
        front: occupied ? '#445960' : selected ? '#b08e60' : '#1a5262',
        side: occupied ? '#263a43' : '#0c3040',
        left: occupied ? '#53676b' : selected ? '#d2ae7a' : '#317d87',
        right: occupied ? '#233841' : '#092838',
        top: occupied ? '#738487' : selected ? '#edd2a4' : '#5ca9a4',
        back: '#0a2535',
      }, line);
    }
    drawBox(seat.x, seat.y + .23, .10, .13, .16, .34, { front: '#183441', side: '#0b202c', top: '#42616a', back: '#091b28' });

    const hitPoints = [
      { x: seat.x - .48, y: seat.y + .39, z: .54 },
      { x: seat.x + .48, y: seat.y + .39, z: .54 },
      { x: seat.x + .48, y: seat.y + .39, z: 1.48 },
      { x: seat.x - .48, y: seat.y + .39, z: 1.48 },
    ].map(project);
    if (hitPoints.every(Boolean)) {
      if (hovered || selected) {
        ctx.save(); ctx.strokeStyle = hovered ? 'rgba(255,237,204,.92)' : 'rgba(216,179,140,.78)'; ctx.lineWidth = hovered ? 2 : 1.4;
        ctx.shadowColor = hovered ? 'rgba(118,199,192,.8)' : 'rgba(216,179,140,.45)'; ctx.shadowBlur = hovered ? 16 : 8;
        ctx.beginPath(); ctx.moveTo(hitPoints[0].x, hitPoints[0].y); hitPoints.slice(1).forEach((point) => ctx.lineTo(point.x, point.y)); ctx.closePath(); ctx.stroke(); ctx.restore();
      }
      state.hitAreas.push({ id: seat.id, polygon: hitPoints.map(({ x, y }) => ({ x, y })) });
      if (hovered || selected) {
        const labelPoint = project({ x: seat.x, y: seat.y + .34, z: 1.62 });
        if (labelPoint) {
          ctx.save(); ctx.font = '800 9px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = selected ? '#fff0d0' : '#cde6df';
          ctx.shadowColor = '#1b0b0d'; ctx.shadowBlur = 7; ctx.fillText(seat.id, labelPoint.x, labelPoint.y); ctx.restore();
        }
      }
    }
  }

  function drawRowLabels() {
    for (let row = 0; row < ROWS.length; row += 1) {
      const y = 4.32 + row * 1.17;
      const left = project({ x: -4.48, y, z: .13 });
      const right = project({ x: 4.48, y, z: .13 });
      for (const point of [left, right]) {
        if (!point) continue;
        ctx.save(); ctx.font = '800 7px system-ui'; ctx.fillStyle = 'rgba(179,217,211,.5)'; ctx.textAlign = 'center'; ctx.fillText(ROWS[row], point.x, point.y); ctx.restore();
      }
    }
  }

  function drawVignette() {
    const gradient = ctx.createRadialGradient(state.width / 2, state.height * .48, Math.min(state.width, state.height) * .22, state.width / 2, state.height * .48, Math.max(state.width, state.height) * .72);
    gradient.addColorStop(0, 'rgba(0,0,0,0)'); gradient.addColorStop(.72, 'rgba(0,0,0,.14)'); gradient.addColorStop(1, 'rgba(0,0,0,.55)');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, state.width, state.height);
  }

  function allSeats() {
    const seats = [];
    for (let row = 0; row < ROWS.length; row += 1) {
      const y = 4.15 + row * 1.17;
      SEAT_X.forEach((x, index) => seats.push({
        id: `${ROWS[row]}${index + 1}`, row, x, y, block: index < 3 ? 'left' : 'right',
      }));
    }
    return seats;
  }
  const SEATS = allSeats();

  function render() {
    if (!state.width || !state.height) return;
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    ctx.clearRect(0, 0, state.width, state.height);
    const background = ctx.createLinearGradient(0, 0, 0, state.height);
    background.addColorStop(0, '#0b2433'); background.addColorStop(.56, '#0a1e2d'); background.addColorStop(1, '#06131f');
    ctx.fillStyle = background; ctx.fillRect(0, 0, state.width, state.height);
    basis = cameraBasis();
    drawRoom();
    state.hitAreas = [];
    if (state.viewMode === 'overview') {
      const ordered = [...SEATS].sort((a, b) => b.y - a.y);
      ordered.forEach(drawSeat);
      drawRowLabels();
    }
    drawVignette();
  }

  function pointInPolygon(point, polygon) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const xi = polygon[i].x; const yi = polygon[i].y;
      const xj = polygon[j].x; const yj = polygon[j].y;
      const intersects = ((yi > point.y) !== (yj > point.y)) && (point.x < ((xj - xi) * (point.y - yi)) / ((yj - yi) || .00001) + xi);
      if (intersects) inside = !inside;
    }
    return inside;
  }

  function seatAt(x, y) {
    for (let index = state.hitAreas.length - 1; index >= 0; index -= 1) {
      const item = state.hitAreas[index];
      if (pointInPolygon({ x, y }, item.polygon)) return item.id;
    }
    return null;
  }

  function setCanvasHover(seatId, x, y) {
    if (state.viewMode !== 'overview') seatId = null;
    if (state.hovered !== seatId) {
      state.hovered = seatId;
      render();
    }
    if (seatId) {
      const rowIndex = seatId.charCodeAt(0) - 65;
      tooltip.hidden = false;
      const seatNumber = Number(seatId.slice(1));
      const blockLabel = seatNumber <= 3 ? 'Sol blok' : 'Sağ blok';
      tooltip.innerHTML = `<strong>${escapeHtml(seatId)} · ${rowName(rowIndex)}</strong><span>${blockLabel} · ${state.occupied.has(seatId) ? 'Rezerve edilmiş' : state.selected.has(seatId) ? 'Seçimini kaldırmak için dokun' : 'Müsait · Seçmek için dokun'}</span>`;
      const rect = canvas.getBoundingClientRect();
      tooltip.style.left = `${Math.min(Math.max(8, x + 12), rect.width - 155)}px`;
      tooltip.style.top = `${Math.min(Math.max(8, y + 9), rect.height - 68)}px`;
    } else tooltip.hidden = true;
  }

  function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  canvas.addEventListener('pointermove', (event) => {
    if (state.viewMode !== 'overview') return;
    const point = canvasPoint(event);
    setCanvasHover(seatAt(point.x, point.y), point.x, point.y);
  });
  canvas.addEventListener('pointerleave', () => setCanvasHover(null));
  canvas.addEventListener('pointerdown', (event) => {
    if (state.viewMode !== 'overview') return;
    const point = canvasPoint(event);
    const seat = seatAt(point.x, point.y);
    if (seat) chooseSeat(seat);
  });

  function chooseSeat(seatId) {
    if (state.occupied.has(seatId)) { showToast('Bu koltuk daha önce rezerve edilmiş.'); return; }
    if (state.selected.has(seatId)) {
      state.selected.delete(seatId);
      updateSelectionUI();
      showToast(`${seatId} koltuğu seçimin kaldırıldı.`);
      return;
    }
    if (state.selected.size >= seatLimit()) { showToast(`Bu katılımcı türü için en fazla ${seatLimit()} koltuk seçebilirsin.`); return; }
    state.selected.add(seatId);
    updateSelectionUI();
    flyToSeat(seatId);
  }

  function animateCamera(target, onComplete) {
    const start = { ...state.camera };
    state.cameraAnimation = { start, target, started: performance.now(), duration: 1350, onComplete };
    requestAnimationFrame(animationFrame);
  }

  function flyToSeat(seatId) {
    const seat = SEATS.find((item) => item.id === seatId);
    if (!seat) return;
    state.viewMode = 'seat';
    state.activeSeat = seatId;
    state.hovered = null;
    tooltip.hidden = true;
    $('#viewSeatName').textContent = `${seatId} · ${seat.block === 'left' ? 'SOL BLOK' : 'SAĞ BLOK'}`;
    $('#canvasCaption').textContent = `${seatId} KOLTUĞUNDAN PERDE GÖRÜNÜMÜ`;
    $('#viewReturn').hidden = false;
    canvas.style.cursor = 'default';
    // Eye point is just behind the selected seat's backrest; the preview hides
    // chair geometry so the screen remains completely unobstructed.
    const eye = { x: seat.x, y: seat.y + .76, z: 1.34 };
    const target = { x: 0, y: .40, z: 2.18 };
    const distance = Math.hypot(target.x - eye.x, target.y - eye.y, target.z - eye.z);
    const zoom = Math.max(.18, Math.min(1.02, distance * .055));
    animateCamera({ x: eye.x, y: eye.y, z: eye.z, tx: target.x, ty: target.y, tz: target.z, zoom });
  }

  function setOverviewCamera(animate = true) {
    state.viewMode = 'overview';
    state.activeSeat = null;
    $('#viewReturn').hidden = true;
    $('#canvasCaption').textContent = '12 SIRA · SOL 3 + SAĞ 3 · 72 TOPLAM';
    canvas.style.cursor = 'crosshair';
    const target = { x: 0, y: -20, z: 25, tx: 0, ty: 9.4, tz: .15, zoom: 1 };
    if (animate) animateCamera(target);
    else { state.camera = target; state.cameraAnimation = null; render(); }
  }

  $('#returnOverview').addEventListener('click', () => setOverviewCamera(true));
  $('#resetView').addEventListener('click', () => setOverviewCamera(true));

  function animationFrame(now) {
    if (!state.cameraAnimation) return;
    const animation = state.cameraAnimation;
    const progress = Math.min(1, (now - animation.started) / animation.duration);
    const eased = progress < .5 ? 4 * progress * progress * progress : 1 - Math.pow(-2 * progress + 2, 3) / 2;
    for (const key of ['x', 'y', 'z', 'tx', 'ty', 'tz', 'zoom']) state.camera[key] = animation.start[key] + (animation.target[key] - animation.start[key]) * eased;
    render();
    if (progress >= 1) {
      state.cameraAnimation = null;
      if (typeof animation.onComplete === 'function') animation.onComplete();
    } else requestAnimationFrame(animationFrame);
  }

  function setProfileMode(memberType) {
    state.memberType = memberType;
    $('#profileTypeTitle').textContent = memberType === 'member' ? 'Kulüp üyesi kaydı' : 'Misafir katılımcı kaydı';
    $('#profileTitle').innerHTML = memberType === 'member' ? 'Kulüp üyesi <em>bilgileri.</em>' : 'Misafir <em>bilgileri.</em>';
    $('#profileIntro').textContent = memberType === 'member'
      ? 'Kulüp üyesi olarak adını ve soyadını girmen yeterli.'
      : 'Misafir katılımcı kaydı için ad, soyad ve telefon numaranı gir.';
    $('#profilePhoneField').hidden = memberType === 'member';
    $('#phone').required = memberType === 'guest';
    $('#phone').value = '';
    $('#profileForm').reset();
    $('#profileError').textContent = '';
    showScreen('profileScreen');
    $('#firstName').focus();
  }

  function renderBookingAttendee() {
    $('#bookingAttendeeName').textContent = state.attendee?.fullName || '—';
  }

  async function enterBooking() {
    if (!state.attendeeToken || !state.attendee) {
      showScreen('welcomeScreen');
      return;
    }
    chooseInitialSession();
    makeDateButtons();
    updateSessionAvailability();
    updateDateButtons();
    state.selected.clear();
    state.occupied.clear();
    updateSelectionUI();
    renderBookingAttendee();
    setBookingStep(2);
    setOverviewCamera(false);
    showScreen('bookingScreen');
    loading.classList.remove('hidden');
    loading.hidden = false;
    await loadAvailability();
    setTimeout(() => loading.classList.add('hidden'), 250);
    setTimeout(() => { loading.hidden = true; }, 700);
  }

  function startNewProfile(memberType) {
    state.attendeeToken = '';
    state.attendee = null;
    sessionStorage.removeItem(PROFILE_TOKEN_KEY);
    setProfileMode(memberType);
  }
  $('#memberStart').addEventListener('click', () => startNewProfile('member'));
  $('#guestStart').addEventListener('click', () => startNewProfile('guest'));
  $('#cardStart').addEventListener('click', () => {
    $('#cardLookupForm button[type=submit]').disabled = false;
    $('#lookupError').textContent = '';
    $('#cardNumberInput').value = '';
    showScreen('cardLookupScreen');
    $('#cardNumberInput').focus();
  });
  $('#profileBack').addEventListener('click', () => showScreen('welcomeScreen'));
  $('#lookupBack').addEventListener('click', () => { $('#cardLookupForm button[type=submit]').disabled = false; showScreen('welcomeScreen'); });
  $('#bookingBack').addEventListener('click', () => {
    state.selected.clear();
    updateSelectionUI();
    showScreen('welcomeScreen');
    refreshResumePanel();
  });
  $('#changeAttendee').addEventListener('click', () => {
    if (state.attendee) {
      $('#firstName').value = state.attendee.firstName;
      $('#lastName').value = state.attendee.lastName;
      $('#phone').value = state.attendee.phone || '';
      setProfileMode(state.attendee.memberType);
      $('#firstName').value = state.attendee.firstName;
      $('#lastName').value = state.attendee.lastName;
      $('#phone').value = state.attendee.phone || '';
      showScreen('profileScreen');
    }
  });
  $('#resumeButton').addEventListener('click', () => enterBooking());

  $('#profileForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const firstName = $('#firstName').value.trim();
    const lastName = $('#lastName').value.trim();
    const phone = $('#phone').value.trim();
    if (!firstName || !lastName) { $('#profileError').textContent = 'Ad ve soyad alanlarını doldur.'; return; }
    if (state.memberType === 'guest' && !phone) { $('#profileError').textContent = 'Misafir katılımcılar için telefon numarası gereklidir.'; return; }
    if (!$('#kvkkCheck').checked) { $('#profileError').textContent = 'Devam etmek için KVKK aydınlatma metnini okuduğunu onayla.'; return; }
    const submit = $('#saveProfileButton');
    submit.disabled = true;
    submit.querySelector('span').textContent = 'BİLGİLER KAYDEDİLİYOR…';
    $('#profileError').textContent = '';
    try {
      const isEditingDraft = Boolean(state.attendeeToken && state.attendee && state.attendee.status === 'draft');
      const result = await api(isEditingDraft ? '/api/attendees/me' : '/api/attendees', {
        method: isEditingDraft ? 'PATCH' : 'POST',
        body: JSON.stringify({ firstName, lastName, phone, memberType: state.memberType, kvkkAcknowledged: true }),
      });
      if (result.attendeeToken) {
        state.attendeeToken = result.attendeeToken;
        sessionStorage.setItem(PROFILE_TOKEN_KEY, state.attendeeToken);
      }
      state.attendee = result.attendee;
      await enterBooking();
    } catch (error) {
      $('#profileError').textContent = error.message;
    } finally {
      submit.disabled = false;
      submit.querySelector('span').textContent = 'BİLGİLERİMİ KAYDET VE DEVAM ET';
    }
  });

  function refreshResumePanel() {
    const panel = $('#resumePanel');
    const savedCard = localStorage.getItem(LAST_CARD_KEY);
    panel.hidden = !state.attendeeToken || !state.attendee || state.attendee.status !== 'draft';
    if (savedCard) $('#navCardButton').hidden = false;
  }

  async function restoreDraft() {
    const token = sessionStorage.getItem(PROFILE_TOKEN_KEY) || '';
    if (!token) {
      refreshResumePanel();
      return;
    }
    state.attendeeToken = token;
    try {
      const result = await api('/api/attendees/me');
      state.attendee = result.attendee;
      if (result.status === 'draft') {
        $('#resumePanel').hidden = false;
      } else {
        sessionStorage.removeItem(PROFILE_TOKEN_KEY);
        state.attendeeToken = '';
        state.attendee = null;
      }
    } catch {
      sessionStorage.removeItem(PROFILE_TOKEN_KEY);
      state.attendeeToken = '';
      state.attendee = null;
    }
    refreshResumePanel();
  }

  function setCardView(card) {
    state.lastCard = card;
    localStorage.setItem(LAST_CARD_KEY, card.cardNumber);
    $('#navCardButton').hidden = false;
    $('#cardPageTitle').textContent = card.customer.fullName;
    $('#cardMemberType').textContent = card.customer.memberType === 'member' ? 'GAU MARINE CLUB ÜYESİ' : 'MİSAFİR KATILIMCI';
    $('#cardHolderName').textContent = card.customer.fullName;
    $('#cardHolderNumber').textContent = card.cardNumber;
    $('#cardDate').textContent = formatDate(card.date, { day: '2-digit', month: 'long', year: 'numeric' });
    $('#cardTime').textContent = card.time;
    $('#cardSeats').textContent = card.seats.join(' · ');
    $('#cardReservationCode').textContent = card.reservationCode;
    $('#cardQr').src = `/api/cards/${encodeURIComponent(card.cardNumber)}/qr.svg?v=${encodeURIComponent(card.cardNumber)}`;
    $('#copyCardNumber').dataset.cardNumber = card.cardNumber;
    showScreen('memberCardScreen');
  }

  async function lookupCard(cardNumber) {
    const normalized = String(cardNumber || '').trim().toUpperCase();
    if (!normalized) throw new Error('Kart numaranı gir.');
    const result = await api('/api/cards/lookup', { method: 'POST', body: JSON.stringify({ cardNumber: normalized }) });
    setCardView(result.card);
  }

  $('#cardLookupForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = event.currentTarget.querySelector('button[type="submit"]');
    submit.disabled = true;
    $('#lookupError').textContent = '';
    try {
      await lookupCard($('#cardNumberInput').value);
    } catch (error) {
      $('#lookupError').textContent = error.message;
      submit.disabled = false;
    }
  });

  $('#navCardButton').addEventListener('click', async () => {
    const cardNumber = localStorage.getItem(LAST_CARD_KEY);
    if (cardNumber) {
      try { await lookupCard(cardNumber); }
      catch (error) { showToast(error.message); }
    }
  });
  $('#bookingCardButton').addEventListener('click', () => {
    $('#cardLookupForm button[type=submit]').disabled = false;
    $('#lookupError').textContent = '';
    $('#cardNumberInput').value = '';
    showScreen('cardLookupScreen');
  });
  $('#cardBack').addEventListener('click', () => showScreen('welcomeScreen'));
  $('#backToWelcome').addEventListener('click', () => {
    sessionStorage.removeItem(PROFILE_TOKEN_KEY);
    state.attendeeToken = '';
    state.attendee = null;
    showScreen('welcomeScreen');
    refreshResumePanel();
  });
  $('#printCard').addEventListener('click', () => window.print());
  $('#copyCardNumber').addEventListener('click', async (event) => {
    const number = event.currentTarget.dataset.cardNumber || '';
    try {
      await navigator.clipboard.writeText(number);
      showToast('Kart numarası kopyalandı.');
    } catch {
      showToast(`Kart numaran: ${number}`);
    }
  });

  function openTicketModal() {
    const selected = [...state.selected].sort((a, b) => a.localeCompare(b));
    if (!selected.length) return;
    $('#confirmAttendeeName').textContent = state.attendee.fullName;
    $('#confirmMemberType').textContent = state.attendee.memberType === 'member' ? 'KULÜP ÜYESİ' : 'MİSAFİR';
    $('#confirmSession').textContent = `${formatDate(state.date, { day: '2-digit', month: 'short' })} · ${state.time}`;
    $('#confirmSeats').textContent = selected.join(' · ');
    const askPhone = state.attendee.memberType === 'member' && !state.attendee.phone;
    $('#finalPhoneField').hidden = !askPhone;
    $('#finalPhone').value = '';
    $('#confirmInfoCheck').checked = false;
    $('#ticketError').textContent = '';
    $('#ticketModal').hidden = false;
    setBookingStep(4);
    document.body.style.overflow = 'hidden';
  }

  function closeTicketModal() {
    $('#ticketModal').hidden = true;
    setBookingStep(state.selected.size ? 3 : 2);
    document.body.style.overflow = '';
  }

  $('#continueButton').addEventListener('click', openTicketModal);
  $('#closeTicketModal').addEventListener('click', closeTicketModal);
  $('#ticketModal').addEventListener('click', (event) => { if (event.target === $('#ticketModal')) closeTicketModal(); });

  $('#createCardButton').addEventListener('click', async () => {
    const seats = [...state.selected].sort((a, b) => a.localeCompare(b));
    if (!seats.length) { $('#ticketError').textContent = 'Önce en az bir koltuk seç.'; return; }
    if (!$('#confirmInfoCheck').checked) { $('#ticketError').textContent = 'Bilgilerini kontrol edip onaylamalısın.'; return; }
    const phone = $('#finalPhone').value.trim();
    const button = $('#createCardButton');
    button.disabled = true;
    button.querySelector('span').textContent = 'KART OLUŞTURULUYOR…';
    $('#ticketError').textContent = '';
    try {
      const result = await api('/api/reservations', {
        method: 'POST',
        body: JSON.stringify({ date: state.date, time: state.time, seats, attendeeToken: state.attendeeToken, phone }),
      });
      const card = result.reservation;
      closeTicketModal();
      setCardView(card);
      state.selected.clear();
      updateSelectionUI();
      await loadAvailability();
      showToast('Dijital katılım kartın hazır.');
    } catch (error) {
      $('#ticketError').textContent = error.message;
      if (error.status === 409 && error.data?.occupied) {
        state.occupied = new Set(error.data.occupied);
        for (const seat of [...state.selected]) if (state.occupied.has(seat)) state.selected.delete(seat);
        updateSelectionUI();
      }
    } finally {
      button.disabled = false;
      button.querySelector('span').textContent = 'QR KARTIMI OLUŞTUR';
    }
  });

  $('#openPrivacy').addEventListener('click', () => { $('#privacyModal').hidden = false; document.body.style.overflow = 'hidden'; });
  $('#closePrivacy').addEventListener('click', () => { $('#privacyModal').hidden = true; document.body.style.overflow = ''; });
  $('#privacyDone').addEventListener('click', () => { $('#privacyModal').hidden = true; document.body.style.overflow = ''; $('#kvkkCheck').focus(); });
  $('#privacyModal').addEventListener('click', (event) => { if (event.target === $('#privacyModal')) { $('#privacyModal').hidden = true; document.body.style.overflow = ''; } });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!$('#privacyModal').hidden) { $('#privacyModal').hidden = true; document.body.style.overflow = ''; }
      else if (!$('#ticketModal').hidden) closeTicketModal();
      else if (state.viewMode === 'seat') setOverviewCamera(true);
    }
  });

  async function initialize() {
    chooseInitialSession();
    try {
      const config = await api('/api/config');
      const posterUrl = config.event.image || '/assets/son-isik-poster.webp';
      $('#eventPoster').src = posterUrl;
      const nextProjectionPoster = new Image();
      nextProjectionPoster.onload = () => { projectionPoster = nextProjectionPoster; render(); };
      nextProjectionPoster.src = posterUrl;
    } catch (error) {
      showToast(`Bağlantı kurulamadı: ${error.message}`);
    }
    if (localStorage.getItem(LAST_CARD_KEY)) $('#navCardButton').hidden = false;
    await restoreDraft();
    const cardQuery = new URLSearchParams(window.location.search).get('card');
    if (cardQuery) {
      try { await lookupCard(cardQuery); }
      catch (error) {
        showScreen('welcomeScreen');
        showToast(error.message);
      }
      window.history.replaceState({}, '', window.location.pathname);
    }
    makeDateButtons();
    setupSessionButtons();
    updateSessionAvailability();
    updateDateButtons();
  }

  initialize();
})();
