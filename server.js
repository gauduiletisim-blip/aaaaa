'use strict';
// GAU MARINE CLUB CODING.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const QRCode = require('./lib/QRCode');
const QRErrorCorrectLevel = require('./lib/QRCode/QRErrorCorrectLevel');

const ROOT = __dirname;
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

const PUBLIC_DIR = path.join(ROOT, 'public');
const UPLOAD_DIR = path.join(PUBLIC_DIR, 'uploads');
const DATA_DIR = path.join(ROOT, 'data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'GAUMarine-Change-Me-2026!';
const COOKIE_SECURE = process.env.COOKIE_SECURE === 'true';
const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL ? new URL(process.env.PUBLIC_BASE_URL).origin : '';
const MAX_BODY = 6 * 1024 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const DEFAULT_EVENT_IMAGE = '/assets/son-isik-poster.webp';
const PRIVACY_VERSION = '2026-12-08';
const sessions = [
  { time: '13:30', label: 'Öğleden sonra' },
  { time: '16:15', label: 'İkindi gösterimi' },
  { time: '19:00', label: 'Akşam gösterimi' },
  { time: '21:45', label: 'Gece gösterimi' },
];

for (const dir of [DATA_DIR, UPLOAD_DIR]) if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
if (!fs.existsSync(STORE_FILE)) fs.writeFileSync(STORE_FILE, JSON.stringify({ reservations: [], attendees: [], settings: {} }, null, 2), { mode: 0o600 });
try { fs.chmodSync(STORE_FILE, 0o600); } catch {}

function readStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    if (!Array.isArray(parsed.reservations)) parsed.reservations = [];
    if (!Array.isArray(parsed.attendees)) parsed.attendees = [];
    if (!parsed.settings || typeof parsed.settings !== 'object') parsed.settings = {};
    return parsed;
  } catch {
    return { reservations: [], attendees: [], settings: {} };
  }
}

function writeStore(store) {
  const temp = `${STORE_FILE}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(store, null, 2), { mode: 0o600 });
  try { fs.chmodSync(temp, 0o600); } catch {}
  fs.renameSync(temp, STORE_FILE);
  try { fs.chmodSync(STORE_FILE, 0o600); } catch {}
}

function json(res, status, payload, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...headers,
  });
  res.end(JSON.stringify(payload));
}

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map((part) => {
    const index = part.indexOf('=');
    if (index < 0) return ['', ''];
    return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
  }).filter(([key]) => key));
}

function deviceIdentity(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  let deviceId = cookies.gau_marine_device || '';
  if (!/^[a-f0-9]{64}$/i.test(deviceId)) {
    deviceId = crypto.randomBytes(32).toString('hex');
    const forwardedProtocol = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const secure = COOKIE_SECURE || forwardedProtocol === 'https' || Boolean(req.socket.encrypted);
    const cookieParts = [
      `gau_marine_device=${deviceId}`,
      'Max-Age=31536000',
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
    ];
    if (secure) cookieParts.push('Secure');
    return { hash: sha256(deviceId), setCookie: cookieParts.join('; ') };
  }
  return { hash: sha256(deviceId), setCookie: null };
}

function deviceCookieHeaders(identity) {
  return identity.setCookie ? { 'Set-Cookie': identity.setCookie } : {};
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('İstek gövdesi çok büyük.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(new Error('Geçersiz JSON.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

const adminSessions = new Map();
const adminLoginAttempts = new Map();

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validSeatId(seat) {
  return typeof seat === 'string' && /^[A-L][1-6]$/.test(seat);
}

function istanbulDateTime() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { date: `${values.year}-${values.month}-${values.day}`, time: `${values.hour}:${values.minute}` };
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function normalizeCardNumber(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function createCardNumber() {
  const value = crypto.randomBytes(10).toString('hex').toUpperCase();
  return `GMC-${value.match(/.{1,5}/g).join('-')}`;
}

function safeAttendee(attendee) {
  return {
    firstName: attendee.firstName,
    lastName: attendee.lastName,
    fullName: attendee.fullName,
    memberType: attendee.memberType,
    phone: attendee.phone || '',
    status: attendee.status,
  };
}

function findAttendeeByToken(store, token) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 200) return null;
  const tokenHash = sha256(token);
  return store.attendees.find((item) => item.tokenHash === tokenHash) || null;
}

function findReservationByCard(store, cardNumber) {
  const normalized = normalizeCardNumber(cardNumber);
  if (!/^GMC[0-9A-F]{20}$/.test(normalized)) return null;
  return store.reservations.find((item) => normalizeCardNumber(item.cardNumber) === normalized) || null;
}

function cardPayload(reservation) {
  return {
    cardNumber: reservation.cardNumber,
    reservationCode: reservation.code,
    event: reservation.event,
    date: reservation.date,
    time: reservation.time,
    seats: reservation.seats,
    status: reservation.status,
    customer: {
      firstName: reservation.customer.firstName,
      lastName: reservation.customer.lastName,
      fullName: reservation.customer.fullName,
      memberType: reservation.customer.memberType,
    },
  };
}

function adminAuthorized(req) {
  const token = parseCookies(req.headers.cookie || '').gau_marine_admin;
  if (!token || !adminSessions.has(token)) return false;
  const createdAt = adminSessions.get(token);
  if (Date.now() - createdAt > 12 * 60 * 60 * 1000) {
    adminSessions.delete(token);
    return false;
  }
  return true;
}

function mimeType(file) {
  const ext = path.extname(file).toLowerCase();
  return ({
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  })[ext] || 'application/octet-stream';
}

function serveStatic(req, res, pathname) {
  let requested = pathname === '/' ? '/index.html' : pathname;
  if (requested === '/admin' || requested === '/admin/') requested = '/admin.html';
  let decoded;
  try { decoded = decodeURIComponent(requested); }
  catch { res.writeHead(400); res.end('Bad Request'); return; }
  const file = path.resolve(PUBLIC_DIR, `.${decoded}`);
  if (!file.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(file, (error, content) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Sayfa bulunamadı.');
      return;
    }
    res.writeHead(200, {
      'Content-Type': mimeType(file),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
    });
    res.end(content);
  });
}

function validateImageData(dataUrl) {
  if (typeof dataUrl !== 'string') throw Object.assign(new Error('Görsel dosyası okunamadı.'), { status: 400 });
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw Object.assign(new Error('Yalnızca PNG, JPG veya WebP görseli yükleyebilirsiniz.'), { status: 400 });
  const mime = match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) throw Object.assign(new Error('Görsel en fazla 4 MB olabilir.'), { status: 400 });
  const signatures = {
    'image/png': buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'image/jpeg': buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
    'image/webp': buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP',
  };
  if (!signatures[mime]) throw Object.assign(new Error('Görsel dosyasının biçimi doğrulanamadı.'), { status: 400 });
  const ext = mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1];
  return { buffer, ext };
}

function makeQrSvg(value) {
  const qr = new QRCode(-1, QRErrorCorrectLevel.M);
  qr.addData(value);
  qr.make();
  const count = qr.getModuleCount();
  const quiet = 4;
  const pathParts = [];
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) pathParts.push(`M${col + quiet} ${row + quiet}h1v1h-1z`);
    }
  }
  const size = count + quiet * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size * 10}" height="${size * 10}" viewBox="0 0 ${size} ${size}" role="img" aria-label="GAU Marine Club kart QR kodu" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#ffffff"/><path d="${pathParts.join('')}" fill="#071b2b"/></svg>`;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    if (pathname.startsWith('/api/')) {
      if (req.method === 'GET' && pathname === '/api/config') {
        const store = readStore();
        const device = deviceIdentity(req);
        return json(res, 200, {
          brand: 'GAU MARINE CLUB',
          event: {
            id: 'son-isik', title: 'SON IŞIK', subtitle: 'Ufkun ardında buluşuyoruz.',
            label: 'GAU MARINE CLUB ETKİNLİĞİ',
            description: 'GAU Marine Club üyeleri ve konukları için özel bir akşam.',
            image: store.settings.eventImage || DEFAULT_EVENT_IMAGE,
          },
          sessions,
          auditorium: { rows: 12, seatsPerRow: 6, seatsPerSide: 3, totalSeats: 72, centreAisle: true },
          maxSeatsPerReservation: { member: 1, guest: 6 },
          privacyVersion: PRIVACY_VERSION,
        }, deviceCookieHeaders(device));
      }

      if (req.method === 'POST' && pathname === '/api/attendees') {
        const body = await readBody(req);
        const device = deviceIdentity(req);
        const cookieHeaders = deviceCookieHeaders(device);
        const firstName = String(body.firstName || '').trim().replace(/\s+/g, ' ');
        const lastName = String(body.lastName || '').trim().replace(/\s+/g, ' ');
        const memberType = body.memberType;
        const phone = String(body.phone || '').trim();
        if (firstName.length < 2 || firstName.length > 45 || lastName.length < 2 || lastName.length > 55) {
          return json(res, 400, { error: 'Ad ve soyad alanlarını kontrol edin.' });
        }
        if (!['member', 'guest'].includes(memberType)) return json(res, 400, { error: 'Üyelik türü seçilmelidir.' });
        if (memberType === 'guest' && !/^[+0-9()\s-]{7,22}$/.test(phone)) return json(res, 400, { error: 'Misafir katılımcılar için geçerli telefon numarası gereklidir.' });
        if (memberType === 'member' && phone && !/^[+0-9()\s-]{7,22}$/.test(phone)) return json(res, 400, { error: 'Telefon numarası geçersiz görünüyor.' });
        if (body.kvkkAcknowledged !== true) return json(res, 400, { error: 'Devam etmek için KVKK aydınlatma metnini okuduğunuzu onaylayın.' });
        const store = readStore();
        if (memberType === 'member' && store.reservations.some((reservation) =>
          reservation.status !== 'cancelled' &&
          reservation.customer?.memberType === 'member' &&
          reservation.deviceHash === device.hash
        )) {
          return json(res, 409, { error: 'Bu cihazdan daha önce kulüp üyesi bileti alınmış. Üye başına bir bilet sınırı uygulanıyor. Mevcut kartını “Kartım var” bölümünden açabilirsin.' }, cookieHeaders);
        }
        const attendeeToken = crypto.randomBytes(32).toString('hex');
        const attendee = {
          id: crypto.randomUUID(),
          deviceHash: device.hash,
          tokenHash: sha256(attendeeToken),
          firstName,
          lastName,
          fullName: `${firstName} ${lastName}`,
          memberType,
          phone: memberType === 'guest' ? phone : '',
          kvkkAcknowledgedAt: new Date().toISOString(),
          privacyVersion: PRIVACY_VERSION,
          status: 'draft',
          reservationId: null,
          createdAt: new Date().toISOString(),
        };
        store.attendees.push(attendee);
        writeStore(store);
        return json(res, 201, { attendeeToken, attendee: safeAttendee(attendee) }, cookieHeaders);
      }

      if (req.method === 'GET' && pathname === '/api/attendees/me') {
        const device = deviceIdentity(req);
        const attendee = findAttendeeByToken(readStore(), req.headers['x-attendee-token']);
        if (!attendee) return json(res, 401, { error: 'Katılımcı oturumu bulunamadı. Lütfen bilgilerinizi yeniden girin.' }, deviceCookieHeaders(device));
        if (!attendee.deviceHash || attendee.deviceHash !== device.hash) return json(res, 403, { error: 'Bu katılımcı profili farklı bir cihazda oluşturulmuş.' }, deviceCookieHeaders(device));
        return json(res, 200, { attendee: safeAttendee(attendee), status: attendee.status }, deviceCookieHeaders(device));
      }

      if (req.method === 'PATCH' && pathname === '/api/attendees/me') {
        const body = await readBody(req);
        const device = deviceIdentity(req);
        const cookieHeaders = deviceCookieHeaders(device);
        const store = readStore();
        const attendee = findAttendeeByToken(store, req.headers['x-attendee-token']);
        if (!attendee || attendee.status !== 'draft') return json(res, 401, { error: 'Düzenlenebilir katılımcı kaydı bulunamadı.' }, cookieHeaders);
        if (!attendee.deviceHash || attendee.deviceHash !== device.hash) return json(res, 403, { error: 'Bu katılımcı profili farklı bir cihazda oluşturulmuş.' }, cookieHeaders);
        const firstName = String(body.firstName || '').trim().replace(/\s+/g, ' ');
        const lastName = String(body.lastName || '').trim().replace(/\s+/g, ' ');
        const phone = String(body.phone || '').trim();
        if (firstName.length < 2 || firstName.length > 45 || lastName.length < 2 || lastName.length > 55) return json(res, 400, { error: 'Ad ve soyad alanlarını kontrol edin.' });
        if (attendee.memberType === 'guest' && !/^[+0-9()\s-]{7,22}$/.test(phone)) return json(res, 400, { error: 'Misafir katılımcılar için geçerli telefon numarası gereklidir.' });
        if (attendee.memberType === 'member' && phone && !/^[+0-9()\s-]{7,22}$/.test(phone)) return json(res, 400, { error: 'Telefon numarası geçersiz görünüyor.' });
        if (body.kvkkAcknowledged !== true) return json(res, 400, { error: 'Devam etmek için KVKK aydınlatma metnini yeniden onaylayın.' });
        attendee.firstName = firstName; attendee.lastName = lastName; attendee.fullName = `${firstName} ${lastName}`;
        attendee.phone = attendee.memberType === 'guest' ? phone : phone;
        attendee.kvkkAcknowledgedAt = new Date().toISOString(); attendee.privacyVersion = PRIVACY_VERSION; attendee.updatedAt = new Date().toISOString();
        writeStore(store);
        return json(res, 200, { attendee: safeAttendee(attendee) }, cookieHeaders);
      }

      if (req.method === 'GET' && pathname === '/api/seats') {
        const sessionId = url.searchParams.get('session') || '';
        const [date, time] = sessionId.split('|');
        if (!isValidDate(date) || !sessions.some((item) => item.time === time)) return json(res, 400, { error: 'Geçersiz gösterim bilgisi.' });
        const store = readStore();
        const occupied = store.reservations
          .filter((item) => item.date === date && item.time === time && item.status !== 'cancelled')
          .flatMap((item) => (Array.isArray(item.seats) ? item.seats.filter(validSeatId) : []));
        return json(res, 200, { occupied: [...new Set(occupied)] });
      }

      if (req.method === 'POST' && pathname === '/api/reservations') {
        const body = await readBody(req);
        const device = deviceIdentity(req);
        const cookieHeaders = deviceCookieHeaders(device);
        const { date, time, seats, attendeeToken } = body;
        if (!isValidDate(date) || !sessions.some((item) => item.time === time)) return json(res, 400, { error: 'Gösterim bilgisi geçersiz.' });
        const current = istanbulDateTime();
        if (date < current.date || (date === current.date && time <= current.time)) return json(res, 400, { error: 'Bu gösterimin saati geçmiş. Lütfen ileri bir saat seçin.' });
        if (!Array.isArray(seats) || seats.length < 1 || seats.length > 6 || !seats.every(validSeatId) || new Set(seats).size !== seats.length) {
          return json(res, 400, { error: '1 ile 6 arasında geçerli ve farklı koltuk seçin.' }, cookieHeaders);
        }
        const store = readStore();
        const attendee = findAttendeeByToken(store, attendeeToken);
        if (!attendee) return json(res, 401, { error: 'Katılımcı bilgileri bulunamadı. Lütfen başlangıç adımını tamamlayın.' }, cookieHeaders);
        if (!attendee.deviceHash || attendee.deviceHash !== device.hash) return json(res, 403, { error: 'Bilet yalnızca katılımcı kaydının oluşturulduğu cihazdan alınabilir.' }, cookieHeaders);
        if (attendee.memberType === 'member' && seats.length !== 1) return json(res, 400, { error: 'Kulüp üyeleri yalnızca bir kişilik bilet alabilir.' }, cookieHeaders);
        if (attendee.status === 'reserved' && attendee.reservationId) return json(res, 409, { error: 'Bu katılımcı profiliyle daha önce kart oluşturulmuş. Kartım var bölümünden kartınıza erişebilirsiniz.' }, cookieHeaders);
        if (attendee.memberType === 'member' && store.reservations.some((reservation) =>
          reservation.status !== 'cancelled' &&
          reservation.customer?.memberType === 'member' &&
          reservation.deviceHash === device.hash
        )) return json(res, 409, { error: 'Bu cihazdan daha önce kulüp üyesi bileti alınmış. Üye başına bir bilet sınırı uygulanıyor.' }, cookieHeaders);
        const phone = String(body.phone || attendee.phone || '').trim();
        if (phone && !/^[+0-9()\s-]{7,22}$/.test(phone)) return json(res, 400, { error: 'Telefon numarası geçersiz görünüyor.' });

        const alreadyBooked = new Set(store.reservations
          .filter((item) => item.date === date && item.time === time && item.status !== 'cancelled')
          .flatMap((item) => (Array.isArray(item.seats) ? item.seats : [])));
        const conflict = seats.filter((seat) => alreadyBooked.has(seat));
        if (conflict.length) return json(res, 409, { error: `Bu koltuklar az önce rezerve edildi: ${conflict.join(', ')}. Lütfen yeniden seçim yapın.`, occupied: [...alreadyBooked] }, cookieHeaders);

        const cardNumber = createCardNumber();
        const reservation = {
          id: crypto.randomUUID(),
          code: `GAU-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
          cardNumber,
          event: 'SON IŞIK', date, time, seats: [...seats].sort(), total: 0,
          customer: {
            firstName: attendee.firstName,
            lastName: attendee.lastName,
            fullName: attendee.fullName,
            memberType: attendee.memberType,
            phone,
          },
          attendeeId: attendee.id,
          deviceHash: device.hash,
          status: 'confirmed',
          createdAt: new Date().toISOString(),
          payment: 'Ücretsiz etkinlik kaydı',
        };
        store.reservations.push(reservation);
        attendee.phone = phone;
        attendee.status = 'reserved';
        attendee.reservationId = reservation.id;
        attendee.updatedAt = new Date().toISOString();
        writeStore(store);
        return json(res, 201, { reservation: cardPayload(reservation) }, cookieHeaders);
      }

      if (req.method === 'POST' && pathname === '/api/cards/lookup') {
        const body = await readBody(req);
        const reservation = findReservationByCard(readStore(), body.cardNumber);
        if (!reservation || reservation.status === 'cancelled') return json(res, 404, { error: 'Kart bulunamadı veya iptal edilmiş. Kart numarasını kontrol edin.' });
        return json(res, 200, { card: cardPayload(reservation) });
      }

      const qrMatch = pathname.match(/^\/api\/cards\/([A-Z0-9-]+)\/qr\.svg$/i);
      if (req.method === 'GET' && qrMatch) {
        const store = readStore();
        const reservation = findReservationByCard(store, qrMatch[1]);
        if (!reservation || reservation.status === 'cancelled') return json(res, 404, { error: 'Kart bulunamadı.' });
        const host = req.headers.host || 'localhost';
        const forwardedProtocol = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
        const protocol = forwardedProtocol || (req.socket.encrypted ? 'https' : 'http');
        const baseUrl = PUBLIC_BASE_URL || `${protocol}://${host}`;
        const cardUrl = `${baseUrl}/?card=${encodeURIComponent(reservation.cardNumber)}`;
        const svg = makeQrSvg(cardUrl);
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        });
        return res.end(svg);
      }

      if (req.method === 'POST' && pathname === '/api/admin/login') {
        const ip = req.socket.remoteAddress || 'unknown';
        const attempt = adminLoginAttempts.get(ip) || { count: 0, until: 0 };
        if (attempt.until > Date.now()) return json(res, 429, { error: 'Çok fazla giriş denemesi. Birkaç dakika sonra yeniden deneyin.' });
        const body = await readBody(req);
        const provided = String(body.password || '');
        const ok = provided.length === ADMIN_PASSWORD.length && crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(ADMIN_PASSWORD));
        if (!ok) {
          attempt.count += 1;
          if (attempt.count >= 6) { attempt.count = 0; attempt.until = Date.now() + 10 * 60 * 1000; }
          adminLoginAttempts.set(ip, attempt);
          return json(res, 401, { error: 'Yönetici şifresi hatalı.' });
        }
        adminLoginAttempts.delete(ip);
        const token = crypto.randomBytes(32).toString('hex');
        adminSessions.set(token, Date.now());
        const cookie = `gau_marine_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${COOKIE_SECURE ? '; Secure' : ''}`;
        return json(res, 200, { ok: true }, { 'Set-Cookie': cookie });
      }

      if (req.method === 'POST' && pathname === '/api/admin/logout') {
        const token = parseCookies(req.headers.cookie || '').gau_marine_admin;
        if (token) adminSessions.delete(token);
        return json(res, 200, { ok: true }, { 'Set-Cookie': 'gau_marine_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
      }

      if (pathname.startsWith('/api/admin/')) {
        if (!adminAuthorized(req)) return json(res, 401, { error: 'Yönetici oturumu gerekli.' });

        if (req.method === 'GET' && pathname === '/api/admin/reservations') {
          const store = readStore();
          const reservations = [...store.reservations].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          return json(res, 200, { reservations });
        }

        if (req.method === 'GET' && pathname === '/api/admin/settings') {
          const store = readStore();
          return json(res, 200, { eventImage: store.settings.eventImage || DEFAULT_EVENT_IMAGE });
        }

        if (req.method === 'POST' && pathname === '/api/admin/event-image') {
          const body = await readBody(req);
          const { buffer, ext } = validateImageData(body.dataUrl);
          const fileName = `son-isik-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.${ext}`;
          for (const oldFile of fs.readdirSync(UPLOAD_DIR)) {
            if (oldFile.startsWith('son-isik-')) fs.unlinkSync(path.join(UPLOAD_DIR, oldFile));
          }
          fs.writeFileSync(path.join(UPLOAD_DIR, fileName), buffer);
          const store = readStore();
          store.settings.eventImage = `/uploads/${fileName}`;
          writeStore(store);
          return json(res, 200, { ok: true, eventImage: store.settings.eventImage });
        }

        const cancelMatch = pathname.match(/^\/api\/admin\/reservations\/([0-9a-f-]+)\/cancel$/i);
        if (req.method === 'POST' && cancelMatch) {
          const store = readStore();
          const reservation = store.reservations.find((item) => item.id === cancelMatch[1]);
          if (!reservation) return json(res, 404, { error: 'Rezervasyon bulunamadı.' });
          reservation.status = 'cancelled';
          reservation.cancelledAt = new Date().toISOString();
          writeStore(store);
          return json(res, 200, { ok: true });
        }
      }

      return json(res, 404, { error: 'API adresi bulunamadı.' });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }); res.end('Method Not Allowed'); return;
    }
    serveStatic(req, res, pathname);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) json(res, error.status || 500, { error: error.status ? error.message : 'Sunucuda beklenmeyen bir hata oluştu.' });
    else res.destroy();
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\nGAU MARINE CLUB: http://localhost:${PORT}`);
  console.log(`Yönetim paneli: http://localhost:${PORT}/admin`);
  if (!process.env.ADMIN_PASSWORD) console.warn('Yönetici parolasını ilk yayından önce .env dosyasından değiştirin.');
});

process.on('SIGINT', () => { server.close(() => process.exit(0)); });
process.on('SIGTERM', () => { server.close(() => process.exit(0)); });
