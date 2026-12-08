'use strict';
// GAU MARINE CLUB CODING.
(() => {
  const $ = (selector) => document.querySelector(selector);
  const loginCard = $('#loginCard');
  const dashboard = $('#dashboard');
  let toastTimer;
  let selectedImageData = '';

  async function api(path, options = {}) {
    const response = await fetch(path, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    let data = {};
    try { data = await response.json(); } catch {}
    if (!response.ok) throw new Error(data.error || 'İstek tamamlanamadı.');
    return data;
  }

  function showToast(message) {
    const toast = $('#adminToast');
    toast.textContent = message;
    toast.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('visible'), 3000);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }

  function displayDate(value) {
    const [year, month, day] = value.split('-').map(Number);
    return new Intl.DateTimeFormat('tr-TR', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(year, month - 1, day));
  }

  function renderReservations(reservations) {
    const active = reservations.filter((item) => item.status !== 'cancelled');
    $('#totalReservations').textContent = reservations.length;
    $('#activeReservations').textContent = active.length;
    $('#reservedSeats').textContent = active.reduce((sum, item) => sum + (Array.isArray(item.seats) ? item.seats.length : 0), 0);
    const tbody = $('#reservationRows');
    tbody.innerHTML = '';
    if (!reservations.length) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="6" class="empty-row">Henüz rezervasyon bulunmuyor.</td>';
      tbody.append(tr);
      return;
    }
    for (const item of reservations) {
      const tr = document.createElement('tr');
      const status = item.status === 'cancelled' ? 'İPTAL EDİLDİ' : 'AKTİF';
      tr.innerHTML = `
        <td><span class="booking-id">${escapeHtml(item.code)}</span><br><small>${escapeHtml(new Date(item.createdAt).toLocaleString('tr-TR'))}</small></td>
        <td><span class="customer-name">${escapeHtml(item.customer?.fullName || item.customer?.name || '—')}</span><span class="customer-email">${escapeHtml(item.customer?.memberType === 'member' ? 'KULÜP ÜYESİ' : 'MİSAFİR')} · ${escapeHtml(item.customer?.phone || 'Telefon paylaşılmadı')}<br>KART: ${escapeHtml(item.cardNumber || '—')}</span></td>
        <td>${escapeHtml(displayDate(item.date))}<br><small>${escapeHtml(item.time)}</small></td>
        <td>${escapeHtml((item.seats || []).join(' · '))}</td>
        <td><span class="status${item.status === 'cancelled' ? ' cancelled' : ''}">${status}</span></td>
        <td>${item.status === 'cancelled' ? '—' : `<button class="cancel-button" data-cancel="${escapeHtml(item.id)}">İPTAL ET</button>`}</td>`;
      tbody.append(tr);
    }
    tbody.querySelectorAll('[data-cancel]').forEach((button) => {
      button.addEventListener('click', async () => {
        if (!window.confirm('Bu rezervasyonu iptal etmek istiyor musun? Koltuklar yeniden müsait olacak.')) return;
        button.disabled = true;
        try {
          await api(`/api/admin/reservations/${encodeURIComponent(button.dataset.cancel)}/cancel`, { method: 'POST', body: '{}' });
          showToast('Rezervasyon iptal edildi.');
          await refresh();
        } catch (error) { showToast(error.message); button.disabled = false; }
      });
    });
  }

  async function refresh() {
    const result = await api('/api/admin/reservations');
    renderReservations(result.reservations || []);
  }

  async function loadPoster() {
    const result = await api('/api/admin/settings');
    $('#posterPreview').src = result.eventImage || '/assets/son-isik-default.svg';
  }

  function showDashboard() {
    loginCard.hidden = true;
    dashboard.hidden = false;
    Promise.all([refresh(), loadPoster()]).catch((error) => {
      if (error.message.includes('oturumu')) { dashboard.hidden = true; loginCard.hidden = false; }
      else showToast(error.message);
    });
  }

  $('#loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('#loginButton');
    button.disabled = true;
    $('#loginError').textContent = '';
    try {
      await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: $('#adminPassword').value }) });
      showDashboard();
    } catch (error) { $('#loginError').textContent = error.message; }
    finally { button.disabled = false; }
  });

  $('#posterFile').addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    selectedImageData = '';
    $('#savePosterButton').disabled = true;
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      $('#uploadStatus').textContent = 'PNG, JPG veya WebP biçiminde görsel seç.';
      event.target.value = '';
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      $('#uploadStatus').textContent = 'Görsel 4 MB sınırını aşıyor.';
      event.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      selectedImageData = String(reader.result || '');
      $('#posterPreview').src = selectedImageData;
      $('#savePosterButton').disabled = !selectedImageData;
      $('#uploadStatus').textContent = `${file.name} · ${(file.size / 1024 / 1024).toFixed(2)} MB · Yayınlamaya hazır.`;
    };
    reader.onerror = () => { $('#uploadStatus').textContent = 'Görsel okunamadı. Yeniden dene.'; };
    reader.readAsDataURL(file);
  });

  $('#savePosterButton').addEventListener('click', async () => {
    if (!selectedImageData) return;
    const button = $('#savePosterButton');
    button.disabled = true;
    button.textContent = 'YÜKLENİYOR…';
    try {
      const result = await api('/api/admin/event-image', { method: 'POST', body: JSON.stringify({ dataUrl: selectedImageData }) });
      $('#posterPreview').src = `${result.eventImage}?v=${Date.now()}`;
      selectedImageData = '';
      $('#posterFile').value = '';
      $('#uploadStatus').textContent = 'Görsel yayınlandı. Ana sayfada gösteriliyor.';
      showToast('Son Işık görseli güncellendi.');
    } catch (error) {
      $('#uploadStatus').textContent = error.message;
      showToast(error.message);
    } finally {
      button.textContent = 'GÖRSELİ YAYINLA ↗';
      button.disabled = !selectedImageData;
    }
  });

  $('#refreshButton').addEventListener('click', () => refresh().then(() => showToast('Kayıtlar güncellendi.')).catch((error) => showToast(error.message)));
  $('#logoutButton').addEventListener('click', async () => {
    await api('/api/admin/logout', { method: 'POST', body: '{}' }).catch(() => {});
    dashboard.hidden = true;
    loginCard.hidden = false;
    $('#adminPassword').value = '';
  });

  api('/api/admin/reservations').then(() => showDashboard()).catch(() => { loginCard.hidden = false; dashboard.hidden = true; });
})();
