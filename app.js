'use strict';

(() => {
  const config = window.APP_CONFIG || {};
  const API_URL = config.apiUrl;
  const isAdminPage = document.body.dataset.page === 'admin' || document.body.dataset.loginRole === 'admin';
  const TOKEN_KEY = isAdminPage ? 'ml_admin_token' : 'ml_petugas_token';
  const USER_KEY = isAdminPage ? 'ml_admin_user' : 'ml_petugas_user';
  const LOCK_PREFIX = 'ml_login_lock_';
  let deferredInstallPrompt = null;
  let currentUser = null;
  let managedUsers = [];
  let managedKegiatan = [];
  let managedModules = [];
  let managedTransactions = [];
  let ownTransactions = [];
  let managedPonds = [];
  let managedCash = [];
  let reminderTimes = [];
  let feedingSchedules = [];
  const FEEDING_CACHE_KEY = 'ml_feeding_schedules_cache';
  const DAY_LABELS = { 1: 'Sen', 2: 'Sel', 3: 'Rab', 4: 'Kam', 5: 'Jum', 6: 'Sab', 7: 'Min' };

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
  }

  async function cancelOwnTransaction(table, id) {
    if (!window.confirm('Batalkan transaksi milik Anda ini? Stok dan transaksi terkait akan disesuaikan.')) return;
    try {
      await apiPost('batal_transaksi_saya', localStorage.getItem(TOKEN_KEY), { tabel: table, id: id });
      await loadDashboard();
      setMessage(document.getElementById('app-message'), 'Transaksi berhasil dibatalkan.', 'success');
    } catch (error) {
      setMessage(document.getElementById('app-message'), `Transaksi tidak dapat dibatalkan: ${error.message}`, 'error');
    }
  }

  async function deleteCancelledTransaction(table, id) {
    if (!window.confirm('Hapus permanen transaksi BATAL ini beserta mutasi dan kas terkait? Tindakan ini tidak dapat dibatalkan.')) return;
    try {
      await apiPost('hapus_transaksi_batal', localStorage.getItem(TOKEN_KEY), { tabel: table, id: id });
      await refreshAdminData();
      setMessage(document.getElementById('app-message'), 'Transaksi BATAL berhasil dihapus permanen.', 'success');
    } catch (error) {
      setMessage(document.getElementById('app-message'), `Transaksi tidak dapat dihapus: ${error.message}`, 'error');
    }
  }

  async function submitKegiatan(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const data = formValues(form);
    const editing = Boolean(data.kegiatan_id);
    button.disabled = true;
    try {
      await apiPost('manage_kegiatan', localStorage.getItem(TOKEN_KEY), Object.assign(data, { sub_action: editing ? 'update' : 'add' }));
      resetKegiatanForm();
      await loadKegiatan();
      setMessage(document.getElementById('app-message'), `Kegiatan berhasil ${editing ? 'diperbarui' : 'ditambahkan'}.`, 'success');
    } catch (error) {
      setMessage(document.getElementById('app-message'), `Kegiatan tidak dapat disimpan: ${error.message}`, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function submitModule(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const data = formValues(form);
    const editing = Boolean(data.modul_id);
    const file = form.elements.modulFile.files[0];
    const type = String(data.tipe || '').toUpperCase();
    delete data.modulFile;
    data.url = safeHttpUrl(data.url);
    if (type === 'FILE' && file) {
      if (file.size > 5 * 1024 * 1024) {
        setMessage(document.getElementById('app-message'), 'Ukuran file maksimal 5 MB.', 'error');
        return;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        data.file_base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
        data.file_name = file.name;
        data.file_mime = file.type || 'application/octet-stream';
      } catch (error) {
        setMessage(document.getElementById('app-message'), `File tidak dapat dibaca: ${error.message}`, 'error');
        return;
      }
    } else if (!data.url) {
      setMessage(document.getElementById('app-message'), 'Tautan materi harus diawali http:// atau https://, atau pilih file untuk diunggah.', 'error');
      return;
    }
    button.disabled = true;
    try {
      await apiPost('manage_modul', localStorage.getItem(TOKEN_KEY), Object.assign(data, { sub_action: editing ? 'update' : 'add' }));
      resetModuleForm();
      await loadModules();
      setMessage(document.getElementById('app-message'), `Modul berhasil ${editing ? 'diperbarui' : 'ditambahkan'}.`, 'success');
    } catch (error) {
      setMessage(document.getElementById('app-message'), `Modul tidak dapat disimpan: ${error.message}`, 'error');
    } finally {
      button.disabled = false;
    }
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener('load', () => resolve(String(reader.result || '')));
      reader.addEventListener('error', () => reject(new Error('FileReader gagal membaca file.')));
      reader.readAsDataURL(file);
    });
  }

  async function loadUsers() {
    if (!currentUser || currentUser.role !== 'admin' || document.body.dataset.page !== 'admin') return;
    const container = document.getElementById('user-list');
    if (!container) return;
    try {
      const response = await apiPost('manage_users', localStorage.getItem(TOKEN_KEY), { sub_action: 'list' });
      const users = arrayFrom(payloadOf(response), ['users']);
      managedUsers = users;
      if (!users.length) {
        container.innerHTML = '<div class="empty">Belum ada akun pengguna.</div>';
        return;
      }
      container.innerHTML = users.map(user => {
        const active = String(user.aktif).toUpperCase() === 'YA';
        const role = String(user.role || '').toLowerCase();
        const isSelf = String(user.user_id) === String(currentUser.user_id);
        const statusBadge = active ? 'badge-active' : 'badge-inactive';
        const roleBadge = role === 'admin' ? 'badge-admin' : 'badge-petugas';
        const toggleAction = isSelf && active
          ? ''
          : `<button class="btn btn-small btn-outline" type="button" data-toggle-user="${esc(user.user_id)}">${active ? 'Nonaktifkan' : 'Aktifkan'}</button>`;
        const deleteAction = isSelf
          ? ''
          : `<button class="btn btn-small btn-danger" type="button" data-delete-user="${esc(user.user_id)}">Hapus</button>`;
        return `<article class="account-row"><div class="account-info"><strong>${esc(user.nama_lengkap || user.username)}</strong><small>${esc(user.username)} · ${esc(user.created_at || '')}</small><div class="account-badges"><span class="badge ${roleBadge}">${esc(role.toUpperCase())}</span><span class="badge ${statusBadge}">${active ? 'AKTIF' : 'NONAKTIF'}</span></div></div><div class="account-actions"><button class="btn btn-small btn-secondary" type="button" data-edit-user="${esc(user.user_id)}">Edit</button>${toggleAction}${deleteAction}</div></article>`;
      }).join('');
      container.querySelectorAll('[data-edit-user]').forEach(button => button.addEventListener('click', () => {
        const user = managedUsers.find(item => String(item.user_id) === button.dataset.editUser);
        if (user) beginUserEdit(user);
      }));
      container.querySelectorAll('[data-toggle-user]').forEach(button => button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          await apiPost('manage_users', localStorage.getItem(TOKEN_KEY), {
            sub_action: 'toggle_aktif', user_id: button.dataset.toggleUser
          });
          await loadUsers();
          setMessage(document.getElementById('app-message'), 'Status akun berhasil diperbarui.', 'success');
        } catch (error) {
          setMessage(document.getElementById('app-message'), `Status akun tidak dapat diperbarui: ${error.message}`, 'error');
          button.disabled = false;
        }
      }));
      container.querySelectorAll('[data-delete-user]').forEach(button => button.addEventListener('click', async () => {
        const user = managedUsers.find(item => String(item.user_id) === button.dataset.deleteUser);
        if (!user || String(user.user_id) === String(currentUser.user_id)) return;
        if (!window.confirm(`Yakin hapus akun ${user.username}?`)) return;
        button.disabled = true;
        try {
          await apiPost('manage_users', localStorage.getItem(TOKEN_KEY), {
            sub_action: 'delete', user_id: user.user_id
          });
          await loadUsers();
          setMessage(document.getElementById('app-message'), 'Akun dan sesi aktifnya berhasil dihapus.', 'success');
        } catch (error) {
          setMessage(document.getElementById('app-message'), `Akun tidak dapat dihapus: ${error.message}`, 'error');
          button.disabled = false;
        }
      }));
    } catch (error) {
      managedUsers = [];
      container.innerHTML = `<div class="notice error">${esc(`Daftar pengguna tidak dapat dimuat: ${error.message}`)}</div>`;
    }
  }

  function resetUserEditor(form) {
    if (!form) return;
    form.reset();
    const userId = document.getElementById('edit-user-id');
    const username = document.getElementById('new-user-name');
    const password = document.getElementById('new-user-password');
    const role = document.getElementById('new-user-role');
    const statusField = document.getElementById('user-status-field');
    const status = document.getElementById('new-user-status');
    const submit = document.getElementById('user-form-submit');
    const cancel = document.getElementById('cancel-user-edit');
    const help = document.getElementById('user-password-help');
    if (userId) userId.value = '';
    if (username) username.readOnly = false;
    if (password) {
      password.value = '';
      password.required = true;
    }
    if (role) role.disabled = false;
    if (statusField) statusField.hidden = true;
    if (status) status.disabled = true;
    if (submit) submit.textContent = 'Buat akun';
    if (cancel) cancel.hidden = true;
    if (help) help.textContent = 'Minimal 6 karakter.';
  }

  function beginUserEdit(user) {
    const form = document.getElementById('user-form');
    if (!form) return;
    const isSelf = String(user.user_id) === String(currentUser.user_id);
    document.getElementById('edit-user-id').value = user.user_id;
    document.getElementById('new-user-name').value = user.username || '';
    document.getElementById('new-user-name').readOnly = true;
    document.getElementById('new-user-full-name').value = user.nama_lengkap || '';
    document.getElementById('new-user-password').value = '';
    document.getElementById('new-user-password').required = false;
    document.getElementById('new-user-role').value = user.role || 'petugas';
    document.getElementById('new-user-role').disabled = isSelf;
    document.getElementById('user-status-field').hidden = false;
    document.getElementById('new-user-status').disabled = isSelf;
    document.getElementById('new-user-status').value = String(user.aktif || 'YA').toUpperCase();
    document.getElementById('user-form-submit').textContent = 'Simpan Perubahan';
    document.getElementById('cancel-user-edit').hidden = false;
    document.getElementById('user-password-help').textContent = 'Kosongkan jika tidak ingin mereset password.';
    document.getElementById('new-user-full-name').focus();
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function setMessage(target, text, type) {
    if (!target) return;
    if (!text) {
      target.innerHTML = '';
      return;
    }
    target.innerHTML = `<div class="notice ${esc(type || 'info')}" role="status"><span>${esc(text)}</span><button class="notice-close" type="button" aria-label="Tutup pesan">&times;</button></div>`;
    target.querySelector('.notice-close')?.addEventListener('click', () => {
      target.innerHTML = '';
    });
  }

  function startClock() {
    const clockElements = document.querySelectorAll('[data-clock]');
    if (!clockElements.length) return;
    const formatter = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    });
    const dateFormatter = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta', weekday: 'short', day: 'numeric', month: 'short'
    });
    const tick = () => {
      const now = new Date();
      clockElements.forEach(element => {
        element.innerHTML = `${esc(formatter.format(now))}<span>${esc(dateFormatter.format(now))} · WIB</span>`;
      });
      updateNextFeedingBanner(now);
    };
    tick();
    window.setInterval(tick, 1000);
  }

  function updateConnectivity() {
    document.querySelectorAll('[data-offline-banner]').forEach(element => {
      element.classList.toggle('visible', !navigator.onLine);
    });
  }

  async function apiGet(action, data) {
    if (!API_URL) throw new Error('URL API belum dikonfigurasi.');
    const params = new URLSearchParams({ action });
    Object.entries(data || {}).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
    });
    const response = await fetch(`${API_URL}?${params.toString()}`, { method: 'GET', cache: 'no-store' });
    if (!response.ok) throw new Error(`Server mengembalikan status ${response.status}.`);
    return parseApiResponse(await response.text());
  }

  async function apiPost(action, token, data) {
    if (!API_URL) throw new Error('URL API belum dikonfigurasi.');
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token: token || '', data: data || {} })
    });
    if (!response.ok) throw new Error(`Server mengembalikan status ${response.status}.`);
    return parseApiResponse(await response.text());
  }

  function parseApiResponse(raw) {
    let result;
    try {
      result = JSON.parse(raw);
    } catch (error) {
      throw new Error('Respons server tidak dapat dibaca. Coba lagi beberapa saat.');
    }
    if (!result || typeof result !== 'object') throw new Error('Respons server tidak valid.');
    if (result.success === false || result.ok === false || result.status === 'error') {
      const error = new Error(result.message || result.error || 'Permintaan tidak berhasil.');
      error.code = result.code || '';
      error.retryAfterSec = Number(result.retry_after_sec) || 0;
      throw error;
    }
    return result;
  }

  function payloadOf(response) {
    return response && response.data !== undefined ? response.data : response;
  }

  function firstValue(objects, keys, fallback) {
    for (const object of objects) {
      if (!object || typeof object !== 'object') continue;
      for (const key of keys) {
        if (object[key] !== undefined && object[key] !== null) return object[key];
      }
    }
    return fallback;
  }

  function formatNumber(value, unit) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return `${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(number)}${unit ? ` ${unit}` : ''}`;
  }

  function formatCurrency(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(number);
  }

  function formatDate(value) {
    if (!value) return 'Tanggal tidak tersedia';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return String(value);
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    }).format(parsed);
  }

  function arrayFrom(value, keys) {
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      for (const key of keys) if (Array.isArray(value[key])) return value[key];
    }
    return [];
  }

  function safeHttpUrl(value) {
    try {
      const url = new URL(String(value || '').trim());
      return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
    } catch (error) {
      return '';
    }
  }

  async function loadKegiatan() {
    const container = document.getElementById('kegiatan-list');
    if (!container || !currentUser) return;
    try {
      const response = await apiPost('list_kegiatan', localStorage.getItem(TOKEN_KEY), {});
      managedKegiatan = arrayFrom(payloadOf(response), ['kegiatan']);
      if (!managedKegiatan.length) {
        container.innerHTML = '<div class="empty">Belum ada kegiatan.</div>';
        return;
      }
      container.innerHTML = managedKegiatan.map(item => {
        const actions = item.bisa_edit === true
          ? `<div class="actions"><button class="btn btn-small btn-secondary" type="button" data-edit-kegiatan="${esc(item.kegiatan_id)}">Edit</button><button class="btn btn-small btn-danger" type="button" data-delete-kegiatan="${esc(item.kegiatan_id)}">Hapus</button></div>`
          : '';
        const badgeClass = String(item.status).toUpperCase() === 'SELESAI' ? 'badge-active' : 'badge-low';
        return `<article class="account-row"><div class="account-info"><strong>${esc(item.judul)}</strong><small>${esc(item.tanggal)} · ${esc(item.unit)} · ${esc(item.username || '')}</small><p>${esc(item.deskripsi || '')}</p><span class="badge ${badgeClass}">${esc(item.status)}</span></div>${actions}</article>`;
      }).join('');
      container.querySelectorAll('[data-edit-kegiatan]').forEach(button => button.addEventListener('click', () => {
        const item = managedKegiatan.find(row => String(row.kegiatan_id) === button.dataset.editKegiatan);
        if (item) beginKegiatanEdit(item);
      }));
      container.querySelectorAll('[data-delete-kegiatan]').forEach(button => button.addEventListener('click', async () => {
        if (!window.confirm('Yakin hapus kegiatan ini?')) return;
        button.disabled = true;
        try {
          await apiPost('manage_kegiatan', localStorage.getItem(TOKEN_KEY), { sub_action: 'delete', kegiatan_id: button.dataset.deleteKegiatan });
          await loadKegiatan();
        } catch (error) {
          setMessage(document.getElementById('app-message'), `Kegiatan tidak dapat dihapus: ${error.message}`, 'error');
          button.disabled = false;
        }
      }));
    } catch (error) {
      managedKegiatan = [];
      container.innerHTML = `<div class="notice error">${esc(`Daftar kegiatan tidak dapat dimuat: ${error.message}`)}</div>`;
    }
  }

  function beginKegiatanEdit(item) {
    const form = document.getElementById('kegiatan-form');
    if (!form) return;
    form.elements.kegiatan_id.value = item.kegiatan_id || '';
    form.elements.tanggal.value = item.tanggal || '';
    form.elements.judul.value = item.judul || '';
    form.elements.unit.value = item.unit || 'UMUM';
    form.elements.status.value = item.status || 'RENCANA';
    form.elements.deskripsi.value = item.deskripsi || '';
    form.querySelector('button[type="submit"]').textContent = 'Simpan perubahan';
    form.querySelector('[data-cancel-kegiatan]').hidden = false;
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function resetKegiatanForm() {
    const form = document.getElementById('kegiatan-form');
    if (!form) return;
    form.reset();
    form.elements.kegiatan_id.value = '';
    form.querySelector('button[type="submit"]').textContent = 'Tambah kegiatan';
    form.querySelector('[data-cancel-kegiatan]').hidden = true;
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    form.elements.tanggal.value = date;
  }

  async function loadModules() {
    const container = document.getElementById('modul-list');
    if (!container) return;
    try {
      const response = await apiGet('list_modul');
      managedModules = arrayFrom(payloadOf(response), ['modul']);
      if (!managedModules.length) {
        container.innerHTML = '<div class="empty">Belum ada modul pembelajaran.</div>';
        return;
      }
      container.innerHTML = managedModules.map(item => {
        const type = String(item.tipe || '').toUpperCase();
        const href = safeHttpUrl(item.url);
        let preview = '<p class="notice warning">Tautan materi tidak valid.</p>';
        if (href && type === 'YOUTUBE') {
          const videoId = youtubeVideoId(href);
          preview = videoId
            ? `<div class="video-frame"><iframe src="https://www.youtube-nocookie.com/embed/${esc(videoId)}" title="${esc(item.judul)}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div><a class="btn btn-outline btn-small" href="${esc(href)}" target="_blank" rel="noopener noreferrer">Tonton di YouTube</a>`
            : `<a class="btn btn-outline btn-small" href="${esc(href)}" target="_blank" rel="noopener noreferrer">Tonton di YouTube</a>`;
        } else if (href && type === 'FILE') {
          preview = `<a class="btn btn-outline btn-small" href="${esc(href)}" target="_blank" rel="noopener noreferrer">Buka / Unduh Materi</a>`;
        }
        const actions = currentUser && currentUser.role === 'admin' && document.body.dataset.page === 'admin'
          ? `<div class="actions"><button class="btn btn-small btn-secondary" type="button" data-edit-modul="${esc(item.modul_id)}">Edit</button><button class="btn btn-small btn-danger" type="button" data-delete-modul="${esc(item.modul_id)}">Hapus</button></div>`
          : '';
        return `<article class="account-row"><div class="account-info"><span class="badge badge-petugas">${esc(item.kategori)}</span><strong>${esc(item.judul)}</strong><small>${esc(type)}</small><p>${esc(item.deskripsi || '')}</p>${preview}</div>${actions}</article>`;
      }).join('');
      container.querySelectorAll('[data-edit-modul]').forEach(button => button.addEventListener('click', () => {
        const item = managedModules.find(row => String(row.modul_id) === button.dataset.editModul);
        if (item) beginModuleEdit(item);
      }));
      container.querySelectorAll('[data-delete-modul]').forEach(button => button.addEventListener('click', async () => {
        if (!window.confirm('Yakin hapus modul ini?')) return;
        button.disabled = true;
        try {
          await apiPost('manage_modul', localStorage.getItem(TOKEN_KEY), { sub_action: 'delete', modul_id: button.dataset.deleteModul });
          await loadModules();
        } catch (error) {
          setMessage(document.getElementById('app-message'), `Modul tidak dapat dihapus: ${error.message}`, 'error');
          button.disabled = false;
        }
      }));
    } catch (error) {
      managedModules = [];
      container.innerHTML = `<div class="notice error">${esc(`Daftar modul tidak dapat dimuat: ${error.message}`)}</div>`;
    }
  }

  function youtubeVideoId(url) {
    try {
      const parsed = new URL(url);
      let candidate = '';
      if (parsed.hostname === 'youtu.be' || parsed.hostname === 'www.youtu.be') candidate = parsed.pathname.slice(1);
      else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'].includes(parsed.hostname)) {
        candidate = parsed.searchParams.get('v') || (parsed.pathname.match(/^\/(?:embed|shorts)\/([^/?]+)/) || [])[1] || '';
      }
      return /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : '';
    } catch (error) {
      return '';
    }
  }

  function beginModuleEdit(item) {
    const form = document.getElementById('modul-form');
    if (!form) return;
    form.elements.modul_id.value = item.modul_id || '';
    form.elements.judul.value = item.judul || '';
    form.elements.kategori.value = item.kategori || 'Umum';
    form.elements.tipe.value = item.tipe || 'FILE';
    form.elements.url.value = item.url || '';
    form.elements.deskripsi.value = item.deskripsi || '';
    form.querySelector('button[type="submit"]').textContent = 'Simpan perubahan';
    form.querySelector('[data-cancel-modul]').hidden = false;
    updateModuleFields();
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function resetModuleForm() {
    const form = document.getElementById('modul-form');
    if (!form) return;
    form.reset();
    form.elements.modul_id.value = '';
    form.querySelector('button[type="submit"]').textContent = 'Tambah modul';
    form.querySelector('[data-cancel-modul]').hidden = true;
    updateModuleFields();
  }

  function updateModuleFields() {
    const form = document.getElementById('modul-form');
    if (!form) return;
    const isFile = form.elements.tipe.value === 'FILE';
    form.querySelector('[data-modul-file-field]').hidden = !isFile;
    form.elements.modulFile.disabled = !isFile;
    form.querySelector('[data-modul-url-field]').querySelector('label').textContent =
      isFile ? 'Link dokumen (opsional jika upload file)' : 'URL YouTube';
    form.elements.url.required = !isFile;
  }

  async function loadPublicSummary() {
    const message = document.getElementById('public-message');
    try {
      const response = await apiGet('public_summary');
      const data = payloadOf(response);
      const stockRows = arrayFrom(data, ['stok']);
      const stockValue = item => {
        const row = stockRows.find(entry => entry.item === item);
        return row ? row.qty : null;
      };
      const fresh = stockValue('MAGGOT_SEGAR');
      const dry = stockValue('MAGGOT_KERING');
      const fishByPond = data.lele_hidup_per_kolam || {};
      const fish = Object.values(fishByPond).reduce((total, count) => total + Number(count || 0), 0);
      const feed = stockValue('PELET');
      const stockItems = stockRows.filter(row => row.min > 0);
      document.getElementById('public-maggot-fresh').textContent = formatNumber(fresh, 'kg');
      document.getElementById('public-maggot-dry').textContent = formatNumber(dry, 'kg');
      document.getElementById('public-fish-stock').textContent = formatNumber(fish, 'ekor');
      const low = stockItems.filter(item => item.menipis === true);
      const alert = document.getElementById('public-stock-alert');
      alert.textContent = low.length ? `${low.length} stok menipis` : 'Stok aman';
      alert.classList.toggle('badge-low', low.length > 0);
      const financeAllowed = data.tampilkan_keuangan === true || data.tampilkan_keuangan === 'YA';
      if (financeAllowed && data.keuangan) {
        document.getElementById('public-finance').hidden = false;
        document.getElementById('public-sales').textContent = formatCurrency(data.keuangan.total_penjualan);
        document.getElementById('public-cash').textContent = formatCurrency(data.keuangan.saldo_kas);
      }
      setMessage(message, '', '');
    } catch (error) {
      ['public-maggot-fresh', 'public-maggot-dry', 'public-fish-stock'].forEach(id => {
        document.getElementById(id).textContent = '—';
      });
      document.getElementById('public-stock-alert').textContent = 'Tidak tersedia';
      setMessage(message, `Ringkasan belum dapat dimuat: ${error.message}`, 'warning');
    }
  }

  function initInstallButton() {
    const button = document.querySelector('[data-install-app]');
    if (!button) return;
    const help = document.getElementById('install-help');
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      deferredInstallPrompt = event;
      button.disabled = false;
    });
    if (!('onbeforeinstallprompt' in window)) {
      help.textContent = 'Jika tombol tidak membuka pemasangan, gunakan menu browser lalu pilih “Tambahkan ke layar utama”.';
    }
    button.addEventListener('click', async () => {
      if (!deferredInstallPrompt) {
        help.textContent = 'Buka menu browser dan pilih “Tambahkan ke layar utama” untuk memasang aplikasi.';
        return;
      }
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      help.textContent = 'Terima kasih sudah memasang aplikasi.';
    });
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('./sw.js').catch(error => {
        console.error('Service Worker gagal didaftarkan:', error);
      });
    }
  }

  function initLogoutButton() {
    const button = document.getElementById('btnLogout');
    if (!button) return;
    button.addEventListener('click', async () => {
      if (!window.confirm('Yakin ingin keluar?')) return;
      button.disabled = true;
      const loginPage = document.body.dataset.page === 'admin' ? './login-admin.html' : './login.html';
      try {
        const token = localStorage.getItem(TOKEN_KEY);
        if (token) await apiPost('logout', token, {});
      } catch (error) {
        console.error('Logout server gagal:', error);
        window.alert(`Sesi lokal akan dihapus, tetapi server gagal memproses logout: ${error.message}`);
      } finally {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        location.href = loginPage;
      }
    });
  }

  function initPasswordToggles() {
    document.querySelectorAll('[data-toggle-password]').forEach(button => {
      button.addEventListener('click', () => {
        const input = document.getElementById(button.dataset.togglePassword);
        if (!input) return;
        const visible = input.type === 'password';
        input.type = visible ? 'text' : 'password';
        button.textContent = visible ? '🙈' : '👁️';
        button.setAttribute('aria-label', visible ? 'Sembunyikan kata sandi' : 'Lihat kata sandi');
        button.setAttribute('aria-pressed', String(visible));
      });
    });
  }

  function normalizeRole(role) {
    return String(role || '').trim().toLowerCase();
  }

  function loginPathForRole(role) {
    return normalizeRole(role) === 'admin' ? './login-admin.html' : './login.html';
  }

  async function initLoginPage() {
    const form = document.getElementById('login-form');
    const loginRole = normalizeRole(document.body.dataset.loginRole);
    if (!form || !['admin', 'petugas'].includes(loginRole)) {
      setMessage(document.getElementById('login-message'), 'Peran halaman login tidak valid.', 'error');
      return;
    }
    form.addEventListener('submit', event => handleLogin(event, loginRole));
    const username = form.elements.namedItem('username');
    username.addEventListener('input', () => updateLoginLockout(username.value));
    updateLoginLockout(username.value);
    const expired = new URLSearchParams(location.search).get('expired');
    if (expired) setMessage(document.getElementById('login-message'), expired, 'warning');
  }

  function lockKey(username) {
    return `${LOCK_PREFIX}${String(username || '').trim().toLowerCase()}`;
  }

  function updateLoginLockout(username, durationSec) {
    const form = document.getElementById('login-form');
    if (!form) return;
    const button = form.querySelector('button[type="submit"]');
    const message = document.getElementById('login-message');
    const key = lockKey(username);
    if (durationSec) localStorage.setItem(key, String(Date.now() + durationSec * 1000));
    const timerId = Number(form.dataset.lockTimer || 0);
    if (timerId) window.clearInterval(timerId);
    const tick = () => {
      const until = Number(localStorage.getItem(key) || 0);
      const remaining = Math.ceil((until - Date.now()) / 1000);
      if (remaining > 0) {
        button.disabled = true;
        const minutes = Math.floor(remaining / 60);
        const seconds = remaining % 60;
        setMessage(message, `Terkunci, coba lagi dalam ${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.`, 'error');
        return true;
      }
      localStorage.removeItem(key);
      button.disabled = false;
      if (message && message.textContent.includes('Terkunci')) setMessage(message, '', '');
      return false;
    };
    if (tick()) form.dataset.lockTimer = String(window.setInterval(() => {
      if (!tick()) {
        window.clearInterval(Number(form.dataset.lockTimer));
        form.dataset.lockTimer = '';
      }
    }, 1000));
  }

  async function handleLogin(event, loginRole) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const message = document.getElementById('login-message');
    const values = Object.fromEntries(new FormData(form).entries());
    if (Number(localStorage.getItem(lockKey(values.username)) || 0) > Date.now()) {
      updateLoginLockout(values.username);
      return;
    }
    button.disabled = true;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    setMessage(message, 'Sedang memeriksa akun…', 'info');
    try {
      const result = await apiPost('login', '', values);
      const data = payloadOf(result);
      const user = data.user || data.pengguna || result.user || result.pengguna || data;
      const role = normalizeRole(user.role || user.peran);
      const token = firstValue([data, result], ['token', 'ml_token'], '');
      if (role !== loginRole) {
        if (loginRole === 'petugas' && role === 'admin') {
          throw new Error('Akun ini adalah Admin. Silakan masuk melalui halaman Login Admin.');
        }
        if (loginRole === 'admin') {
          try {
            await apiPost('logout', token, {});
          } catch (logoutError) {
            console.error('Logout setelah role login tidak sesuai gagal:', logoutError);
          }
          throw new Error('Akses ditolak! Halaman ini khusus Admin.');
        }
        throw new Error('Peran akun tidak sesuai dengan halaman login ini.');
      }
      if (!token) throw new Error('Token login tidak ditemukan pada respons server.');
      localStorage.setItem(TOKEN_KEY, String(token));
      localStorage.setItem(USER_KEY, JSON.stringify({
        username: user.username || values.username,
        role,
        loginRole,
        wajib_ganti_pw: user.wajib_ganti_pw === true || user.wajib_ganti_pw === 'true'
      }));
      localStorage.removeItem(lockKey(values.username));
      location.href = loginRole === 'admin' ? './admin.html' : './app.html';
    } catch (error) {
      if (error.code === 'LOCKED') {
        updateLoginLockout(values.username, Math.max(1, error.retryAfterSec || 15 * 60));
      } else {
        setMessage(message, error.message, 'error');
        button.disabled = false;
      }
    }
  }

  async function checkSession() {
    const pageRole = document.body.dataset.page === 'admin' ? 'admin' : 'petugas';
    const loginPath = loginPathForRole(pageRole);
    const token = localStorage.getItem(TOKEN_KEY);
    let savedUser = {};
    try {
      savedUser = JSON.parse(localStorage.getItem(USER_KEY) || '{}');
    } catch (error) {
      localStorage.removeItem(USER_KEY);
    }
    const expectedRole = pageRole;
    if (!token) {
      location.replace(loginPath);
      return;
    }
    try {
      const response = await apiPost('check_session', token, {});
      const data = payloadOf(response);
      if (response.authenticated === false || data.authenticated === false || response.valid === false || data.valid === false || response.success === false || data.success === false) {
        throw new Error('Sesi sudah berakhir. Silakan masuk kembali.');
      }
      currentUser = data.user || data.pengguna || response.user || response.pengguna || data;
      if (!currentUser.role && !currentUser.peran) {
        currentUser.role = savedUser.role || 'petugas';
        currentUser.wajib_ganti_pw = currentUser.wajib_ganti_pw || savedUser.wajib_ganti_pw;
      }
      currentUser.role = currentUser.role || currentUser.peran || 'petugas';
      currentUser.role = normalizeRole(currentUser.role);
      if (!['admin', 'petugas'].includes(currentUser.role)) {
        throw new Error('Peran akun tidak valid. Silakan masuk kembali.');
      }
      if (currentUser.role !== expectedRole) {
        try {
          await apiPost('logout', token, {});
        } catch (logoutError) {
          console.error('Logout sesi dengan role yang tidak sesuai gagal:', logoutError);
        }
        throw new Error('Peran akun tidak sesuai dengan sesi yang tersimpan. Silakan masuk kembali.');
      }
      currentUser.wajib_ganti_pw = currentUser.wajib_ganti_pw === true || currentUser.wajib_ganti_pw === 'true';
      currentUser.loginRole = currentUser.role;
      localStorage.setItem(USER_KEY, JSON.stringify(currentUser));
      const publicSettings = response.settings_public || data.settings_public || null;
      if (publicSettings) {
        if (Array.isArray(publicSettings.jadwal_pakan)) {
          setFeedingSchedules(publicSettings.jadwal_pakan);
        }
        if (publicSettings.jadwal_notif_jam) {
          setReminderTimes(publicSettings.jadwal_notif_jam);
        }
      }
      const isAdmin = currentUser.role === 'admin';
      document.getElementById('user-greeting').textContent = `${currentUser.username || currentUser.nama || 'Pengguna'} · ${isAdmin ? 'Admin' : 'Petugas'}`;
      document.getElementById('bottom-nav').hidden = currentUser.wajib_ganti_pw;
      document.getElementById('app-content').hidden = false;
      if (currentUser.wajib_ganti_pw) {
        document.getElementById('change-password-panel').hidden = false;
        document.getElementById('app-content').hidden = true;
      } else {
        initTabs();
        await loadDashboard();
        if (document.body.dataset.page === 'admin') {
          loadCash();
          loadSettings();
          loadUsers();
          loadModules();
        }
      }
    } catch (error) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      location.replace(`${loginPath}?expired=${encodeURIComponent(error.message)}`);
    }
  }

  function initTabs() {
    const buttons = document.querySelectorAll('[data-tab]');
    buttons.forEach(button => button.addEventListener('click', () => {
      const tab = button.dataset.tab;
      document.querySelectorAll('[data-tab-panel]').forEach(panel => {
        panel.hidden = panel.dataset.tabPanel !== tab;
      });
      buttons.forEach(item => item.classList.toggle('active', item === button));
      if (tab === 'kas') loadCash();
      if (tab === 'kolam-stok') loadDashboard();
      if (tab === 'laporan') loadReport();
      if (tab === 'pengaturan') {
        loadFeedingSchedules();
        loadSettings();
        loadUsers();
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }));
  }

  async function loadDashboard() {
    loadKegiatan();
    loadModules();
    loadFeedingSchedules();
    try {
      const result = await apiPost('get_stok', localStorage.getItem(TOKEN_KEY), {});
      const data = payloadOf(result);
      const stockRows = arrayFrom(data, ['stok']);
      const stockQty = item => {
        const row = stockRows.find(entry => entry.item === item);
        return row ? row.qty : null;
      };
      const fishByPond = data.lele_hidup_per_kolam || {};
      const metrics = {
        'stock-fresh': formatNumber(stockQty('MAGGOT_SEGAR'), 'kg'),
        'stock-dry': formatNumber(stockQty('MAGGOT_KERING'), 'kg'),
        'stock-fish': formatNumber(Object.values(fishByPond).reduce((total, count) => total + Number(count || 0), 0), 'ekor'),
        'stock-feed': formatNumber(stockQty('PELET'), 'kg')
      };
      Object.entries(metrics).forEach(([id, value]) => {
        const element = document.getElementById(id);
        if (element) element.textContent = value;
      });
    } catch (error) {
      setMessage(document.getElementById('app-message'), `Ringkasan tidak dapat dimuat: ${error.message}`, 'warning');
      renderHistory([], document.getElementById('recent-history'));
    }
    try {
      const response = await apiPost('list_riwayat_saya', localStorage.getItem(TOKEN_KEY), {
        limit: 12, semua: Boolean(currentUser && currentUser.role === 'petugas')
      });
      const histories = arrayFrom(payloadOf(response), ['riwayat']);
      ownTransactions = histories;
      renderHistory(histories, document.getElementById('recent-history'));
      if (!currentUser || currentUser.role !== 'admin') {
        renderHistory(histories.slice(0, 12), document.getElementById('admin-recent-history'));
      }
    } catch (error) {
      renderHistory([], document.getElementById('recent-history'));
      if (!currentUser || currentUser.role !== 'admin') {
        renderHistory([], document.getElementById('admin-recent-history'));
      }
      setMessage(document.getElementById('app-message'), `Riwayat input tidak dapat dimuat: ${error.message}`, 'warning');
    }
    try {
      const result = await apiPost('list_kolam', localStorage.getItem(TOKEN_KEY), {
        hanya_aktif: false
      });
      renderPonds(arrayFrom(payloadOf(result), ['kolam', 'ponds', 'items']));
    } catch (error) {
      const select = document.getElementById('pond-select');
      if (select) select.innerHTML = '<option value="">Daftar kolam tidak dapat dimuat</option>';
      setMessage(document.getElementById('app-message'), `Daftar kolam tidak dapat dimuat: ${error.message}`, 'warning');
    }
    if (currentUser && currentUser.role === 'admin') await loadAdminTransactions();
  }

  function renderPonds(ponds) {
    managedPonds = ponds;
    const active = ponds.filter(pond => {
      const status = String(pond.status || pond.status_kolam || 'AKTIF').toUpperCase();
      return status === 'AKTIF' || status === 'ACTIVE' || status === 'TRUE';
    });
    const options = active.length
      ? `<option value="">Pilih kolam</option>${active.map(pond => {
        const id = pond.kolam_id || pond.id || pond.pond_id || pond.nama;
        const name = pond.nama_kolam || pond.nama || pond.name || `Kolam ${id}`;
        return `<option value="${esc(id)}">${esc(name)}</option>`;
      }).join('')}`
      : '<option value="">Belum ada kolam aktif</option>';
    document.querySelectorAll('#pond-select, [data-adjust-pond] select').forEach(select => {
      select.innerHTML = options;
    });
    const feedingPond = document.getElementById('feeding-pond');
    if (feedingPond) {
      const currentValue = feedingPond.value;
      feedingPond.innerHTML = `<option value="">Semua kolam</option>${active.map(pond => {
        const id = pond.kolam_id || pond.id || pond.pond_id || pond.nama;
        const name = pond.nama_kolam || pond.nama || pond.name || `Kolam ${id}`;
        return `<option value="${esc(id)}">${esc(name)}</option>`;
      }).join('')}`;
      feedingPond.value = currentValue;
    }
    const list = document.getElementById('pond-list-admin');
    if (list) {
      list.innerHTML = ponds.length ? ponds.map(pond => {
        const status = String(pond.status || '').toUpperCase();
        return `<article class="account-row"><div class="account-info"><strong>${esc(pond.nama_kolam)}</strong><small>${esc(pond.tanggal_tebar)} · Bibit awal ${esc(formatNumber(pond.jumlah_bibit_awal, 'ekor'))} · Hidup ${esc(formatNumber(pond.stok_ikan_hidup, 'ekor'))}</small><p>${esc(pond.catatan || '')}</p><span class="badge ${status === 'AKTIF' ? 'badge-active' : 'badge-low'}">${esc(status)}</span></div><div class="actions"><button class="btn btn-small btn-secondary" type="button" data-edit-pond="${esc(pond.kolam_id)}">Edit</button><button class="btn btn-small btn-danger" type="button" data-delete-pond="${esc(pond.kolam_id)}">Hapus</button></div></article>`;
      }).join('') : '<div class="empty">Belum ada kolam.</div>';
      list.querySelectorAll('[data-edit-pond]').forEach(button => button.addEventListener('click', () => {
        const pond = managedPonds.find(item => String(item.kolam_id) === button.dataset.editPond);
        if (pond) beginPondEdit(pond);
      }));
      list.querySelectorAll('[data-delete-pond]').forEach(button => button.addEventListener('click', async () => {
        if (!window.confirm('Yakin hapus kolam ini? Transaksi aktif pada kolam harus dibatalkan terlebih dahulu.')) return;
        button.disabled = true;
        try {
          await apiPost('manage_kolam', localStorage.getItem(TOKEN_KEY), { sub_action: 'delete', kolam_id: button.dataset.deletePond });
          await loadDashboard();
          setMessage(document.getElementById('app-message'), 'Kolam berhasil dihapus.', 'success');
        } catch (error) {
          setMessage(document.getElementById('app-message'), `Kolam tidak dapat dihapus: ${error.message}`, 'error');
          button.disabled = false;
        }
      }));
    }
  }

  function beginPondEdit(pond) {
    const form = document.querySelector('[data-api-form][data-action="create_pond"]');
    if (!form) return;
    form.elements.kolam_id.value = pond.kolam_id || '';
    form.elements.nama_kolam.value = pond.nama_kolam || '';
    form.elements.tanggal_tebar.value = pond.tanggal_tebar || '';
    form.elements.jumlah_bibit_awal.value = pond.jumlah_bibit_awal || 0;
    form.elements.status.value = pond.status || 'AKTIF';
    form.elements.catatan.value = pond.catatan || '';
    document.getElementById('pond-form-submit').textContent = 'Simpan perubahan';
    document.getElementById('cancel-pond-edit').hidden = false;
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function resetPondEditor() {
    const form = document.querySelector('[data-api-form][data-action="create_pond"]');
    if (!form) return;
    form.reset();
    form.elements.kolam_id.value = '';
    document.getElementById('pond-form-submit').textContent = 'Tambah kolam';
    document.getElementById('cancel-pond-edit').hidden = true;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    form.elements.tanggal_tebar.value = today;
  }

  async function loadAdminTransactions(start, end) {
    try {
      const response = await apiPost('list_transaksi_admin', localStorage.getItem(TOKEN_KEY), { start: start || '', end: end || '' });
      const data = payloadOf(response);
      managedTransactions = arrayFrom(data, ['transaksi']);
      const operations = managedTransactions.filter(item => item.tabel !== 'KAS');
      renderAdminTransactions(operations, document.getElementById('admin-recent-history'));
      renderAdminTransactions(operations, document.getElementById('admin-stock-history'));
      renderAdminTransactions(managedTransactions.filter(item =>
        (item.tabel === 'MAGGOT' && ['PENJUALAN_SEGAR', 'PENJUALAN_KERING'].includes(item.jenis)) ||
        (item.tabel === 'LELE' && item.jenis === 'PENJUALAN')
      ), document.getElementById('sales-history'));
      return managedTransactions;
    } catch (error) {
      setMessage(document.getElementById('app-message'), `Riwayat transaksi admin tidak dapat dimuat: ${error.message}`, 'warning');
      renderAdminTransactions([], document.getElementById('admin-recent-history'));
      renderAdminTransactions([], document.getElementById('admin-stock-history'));
      renderAdminTransactions([], document.getElementById('sales-history'));
      return [];
    }
  }

  function renderAdminTransactions(items, element) {
    if (!element) return;
    if (!items.length) {
      element.innerHTML = '<div class="empty">Belum ada transaksi.</div>';
      return;
    }
    element.innerHTML = items.map(item => {
      const isMaggot = item.tabel === 'MAGGOT';
      const isKas = item.tabel === 'KAS';
      const status = String(item.status || '').toUpperCase();
      const type = isKas ? item.kategori : (isMaggot ? item.jenis : `${item.jenis}${item.jenis === 'PAKAN' ? ` · ${item.jenis_pakan}` : ''}`);
      const quantity = isKas
        ? formatCurrency(item.nominal)
        : (isMaggot ? `${formatNumber(item.jumlah, item.satuan)}` : `${formatNumber(item.jumlah_kg, 'kg')} · ${formatNumber(item.jumlah_ekor, 'ekor')}`);
      const details = isKas
        ? item.keterangan
        : [isMaggot ? item.sumber_atau_pembeli : item.sebab_atau_pembeli, item.keterangan].filter(Boolean).join(' · ');
      const edit = status === 'AKTIF'
        ? (isKas
          ? `<button class="btn btn-small btn-secondary" type="button" data-edit-kas="${esc(item.kas_id)}">Edit</button><button class="btn btn-small btn-danger" type="button" data-cancel-kas="${esc(item.kas_id)}">Batal</button>`
          : `<button class="btn btn-small btn-secondary" type="button" ${isMaggot ? `data-edit-maggot="${esc(item.trx_id)}"` : `data-edit-lele="${esc(item.trx_id)}"`}>Edit</button><button class="btn btn-small btn-danger" type="button" data-cancel-transaction="${esc(item.tabel)}" data-transaction-id="${esc(item.trx_id)}">Batal</button>`)
        : (status === 'BATAL'
          ? `<button class="btn btn-small btn-danger" type="button" data-delete-cancelled="${esc(item.tabel)}" data-transaction-id="${esc(isKas ? item.kas_id : item.trx_id)}">Hapus permanen</button>`
          : '');
      return `<article class="account-row"><div class="account-info"><strong>${esc(type)}</strong><small>${esc(item.tanggal)}${item.kolam_id ? ` · Kolam ${esc(item.kolam_id)}` : ''}</small><p>${esc(details || '')}</p><span class="badge ${status === 'AKTIF' ? 'badge-active' : 'badge-cancelled'}">${esc(status)}</span></div><div class="account-actions"><span class="row-value">${esc(quantity)}</span>${edit}</div></article>`;
    }).join('');
  }

  function renderHistory(items, element) {
    if (!element) return;
    if (!items.length) {
      element.innerHTML = '<div class="empty">Belum ada riwayat terbaru.</div>';
      return;
    }
    element.innerHTML = items.map(item => {
      const label = item.jenis || item.aktivitas || item.action || item.keterangan || item.tabel || 'Kegiatan';
      const amount = item.tabel === 'LELE'
        ? (Number(item.jumlah_kg) > 0
          ? `${formatNumber(item.jumlah_kg, 'kg')} · ${formatNumber(item.jumlah_ekor, 'ekor')}`
          : formatNumber(item.jumlah_ekor, 'ekor'))
        : (item.jumlah !== undefined ? formatNumber(item.jumlah, item.satuan || '') : item.ringkasan || '');
      const date = formatDate(item.tanggal || item.timestamp || item.created_at);
      const status = String(item.status || 'AKTIF').toUpperCase();
      const badgeClass = status === 'BATAL' ? 'badge-cancelled' : 'badge-active';
      const isOwnHistory = currentUser && currentUser.role === 'petugas' && element.id === 'recent-history';
      const details = [item.sumber_atau_pembeli || item.sebab_atau_pembeli, item.keterangan].filter(Boolean).join(' · ');
      const canEdit = item.tabel === 'MAGGOT'
        ? !['PENJUALAN_SEGAR', 'PENJUALAN_KERING'].includes(item.jenis)
        : item.jenis !== 'PENJUALAN';
      const actions = isOwnHistory && status === 'AKTIF'
        ? `<div class="account-actions">${canEdit ? `<button class="btn btn-small btn-secondary" type="button" ${item.tabel === 'MAGGOT' ? `data-edit-my-maggot="${esc(item.trx_id)}"` : `data-edit-my-lele="${esc(item.trx_id)}"`}>Edit</button>` : ''}<button class="btn btn-small btn-danger" type="button" data-cancel-my-transaction="${esc(item.tabel)}" data-transaction-id="${esc(item.trx_id)}">Batal</button></div>`
        : '';
      return `<div class="list-row"><div class="account-info"><strong>${esc(label)}</strong><small>${esc(date)}</small>${details ? `<p>${esc(details)}</p>` : ''}<span class="badge ${badgeClass}">${esc(status)}</span></div><div class="account-actions"><span class="row-value">${esc(amount)}</span>${actions}</div></div>`;
    }).join('');
  }

  function newTransactionId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return `trx-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  }

  function formValues(form) {
    const values = {};
    new FormData(form).forEach((value, key) => {
      if (Object.prototype.hasOwnProperty.call(values, key)) {
        values[key] = Array.isArray(values[key]) ? values[key].concat(value) : [values[key], value];
      } else values[key] = value;
    });
    form.querySelectorAll('input[type="checkbox"][name]').forEach(input => {
      values[input.name] = input.checked;
    });
    return values;
  }

  function prepareApiSubmission(action, values) {
    const data = Object.assign({}, values);
    const routes = {
      record_maggot: 'input_maggot',
      record_fish: 'input_lele',
      record_cash: 'input_kas',
      create_pond: 'manage_kolam',
      update_settings: 'save_settings',
      create_user: 'manage_users',
      adjust_stock: 'adjust_stok',
      cancel_transaction: 'batal_transaksi'
    };

    if (action === 'record_maggot') {
      data.jumlah_hasil = data.jumlah_kering || 0;
      data.harga_total = data.nominal || 0;
      data.sumber_atau_pembeli = data.pembeli || '';
      data.keterangan = data.catatan || '';
      delete data.jumlah_kering;
      delete data.nominal;
      delete data.pembeli;
      delete data.catatan;
    } else if (action === 'record_fish') {
      const type = String(data.jenis || '').toUpperCase();
      data.keterangan = data.catatan || '';
      if (type === 'PAKAN') {
        data.jenis_pakan = data.jenis_pakan || 'PELET';
        data.jumlah_kg = data.jumlah || 0;
      } else if (type === 'KEMATIAN') {
        data.jumlah_ekor = data.jumlah || 0;
      } else if (type === 'PANEN' || type === 'PENJUALAN') {
        data.jumlah_kg = data.jumlah || 0;
        if (type === 'PENJUALAN') {
          data.harga_total = data.nominal || 0;
          data.sebab_atau_pembeli = data.pembeli || '';
        }
      } else if (type === 'CEK_AIR') {
        data.air_warna = data.air_warna || '';
        data.air_bau = data.air_bau || '';
        data.air_ph = data.air_ph || '';
      }
      delete data.jumlah;
      delete data.satuan;
      delete data.nominal;
      delete data.catatan;
      delete data.pembeli;
    } else if (action === 'record_cash') {
      const selected = String(data.jenis || 'KELUAR');
      const purchase = ['PEMBELIAN_PAKAN', 'PEMBELIAN_BIBIT', 'PEMBELIAN_TELUR'].includes(selected);
      data.jenis = selected === 'MASUK' ? 'MASUK' : 'KELUAR';
      data.kategori = purchase ? selected : (data.kategori || 'OPERASIONAL');
      data.qty_beli = data.jumlah_dibeli || 0;
      data.keterangan = data.keterangan || '';
      if (purchase) {
        data.unit = selected === 'PEMBELIAN_TELUR' ? 'MAGGOT' : 'LELE';
      }
      delete data.jumlah_dibeli;
      if (data.kas_id) data.__action = 'update_kas';
    } else if (action === 'create_pond') {
      data.sub_action = data.kolam_id ? 'update' : 'add';
      data.nama_kolam = data.nama_kolam || data.nama || '';
      data.jumlah_bibit_awal = data.jumlah_bibit_awal || 0;
      data.catatan = data.catatan || '';
      delete data.nama;
      delete data.kapasitas;
      delete data.keterangan;
    } else if (action === 'create_user') {
      data.sub_action = data.user_id ? 'update' : 'add';
      if (!data.user_id) delete data.aktif;
    } else if (action === 'update_settings') {
      const times = Array.isArray(data.jadwal_notifikasi) ? data.jadwal_notifikasi : [];
      return {
        action: routes[action],
        data: {
          settings: {
            tampilkan_keuangan_publik: data.tampilkan_keuangan_publik ? 'YA' : 'TIDAK',
            jadwal_notif_aktif: times.length ? 'YA' : 'TIDAK',
            jadwal_notif_jam: times.join(',')
          }
        }
      };
    } else if (action === 'adjust_stock') {
      data.arah = data.arah || 'MASUK';
    } else if (action === 'cancel_transaction') {
      data.id = data.id || data.trx_id || '';
    }

    if (['record_maggot', 'record_fish', 'record_cash'].includes(action) && !data.trx_id && !data.kas_id) {
      data.trx_id = newTransactionId();
    }
    const apiAction = data.__action || routes[action] || action;
    delete data.__action;
    return { action: apiAction, data };
  }

  async function submitApiForm(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const formAction = form.dataset.action;
    const values = formValues(form);
    const submission = prepareApiSubmission(formAction, values);
    if (formAction === 'record_fish' && !values.kolam_id) {
      setMessage(document.getElementById('app-message'), 'Pilih kolam aktif terlebih dahulu.', 'warning');
      return;
    }
    if (formAction === 'adjust_stock' && values.item === 'LELE_HIDUP' && !values.kolam_id) {
      setMessage(document.getElementById('app-message'), 'Pilih kolam untuk menyesuaikan stok lele hidup.', 'warning');
      return;
    }
    if (formAction === 'cancel_transaction' && !window.confirm('Batalkan transaksi ini? Tindakan ini akan mengubah status transaksi dan mutasi terkait.')) return;
    if (!navigator.onLine) {
      setMessage(document.getElementById('app-message'), 'Belum ada koneksi. Data form tetap terisi; kirim kembali saat online.', 'warning');
      return;
    }
    button.disabled = true;
    const message = document.getElementById('app-message');
    setMessage(message, 'Menyimpan data…', 'info');
    try {
      await apiPost(submission.action, localStorage.getItem(TOKEN_KEY), submission.data);
      form.reset();
      updateConditionalFields();
      if (formAction === 'record_cash') resetCashEditor();
      if (formAction === 'create_pond') resetPondEditor();
      setMessage(message, 'Data berhasil disimpan.', 'success');
      if (formAction === 'record_cash') {
        loadCash();
        loadDashboard();
      }
      if (formAction === 'create_pond' || formAction === 'adjust_stock' || formAction === 'cancel_transaction') loadDashboard();
      if (formAction === 'update_settings') loadSettings();
      if (formAction === 'record_maggot' || formAction === 'record_fish') loadDashboard();
      if (formAction === 'create_user') {
        resetUserEditor(form);
        loadUsers();
      }
    } catch (error) {
      setMessage(message, `Data belum tersimpan: ${error.message}. Form tetap terisi agar bisa dicoba kembali.`, 'error');
    } finally {
      button.disabled = false;
    }
  }

  function setVisible(container, visible, input, required) {
    if (!container) return;
    container.hidden = !visible;
    if (input) {
      input.disabled = !visible;
      input.required = Boolean(visible && required);
    }
  }

  function updateConditionalFields() {
    const maggotType = document.getElementById('maggot-type');
    if (maggotType) {
      const type = maggotType.value;
      setVisible(document.querySelector('[data-maggot-dry-quantity]'), type === 'PENGERINGAN', document.getElementById('maggot-dry-quantity'), true);
      const isSale = type === 'PENJUALAN_SEGAR' || type === 'PENJUALAN_KERING';
      setVisible(document.querySelector('[data-maggot-sale-fields]'), isSale, document.getElementById('maggot-sale-price'), true);
      const quantityLabel = document.querySelector('label[for="maggot-quantity"]');
      if (quantityLabel) quantityLabel.textContent = type === 'TELUR_TETAS' ? 'Jumlah (gram)' : 'Jumlah (kg)';
    }
    const fishType = document.getElementById('fish-type');
    if (fishType) {
      const type = fishType.value;
      const amount = document.getElementById('fish-quantity');
      const amountLabel = document.getElementById('fish-quantity-label');
      const needsAmount = type !== 'CEK_AIR';
      setVisible(document.querySelector('[data-fish-quantity]'), needsAmount, amount, needsAmount);
      if (amountLabel) {
        const labels = { PAKAN: 'Jumlah pakan (kg)', KEMATIAN: 'Jumlah ikan mati (ekor)', PANEN: 'Berat panen (kg)', PENJUALAN: 'Berat penjualan (kg)' };
        amountLabel.textContent = labels[type] || 'Jumlah';
      }
      const feedType = document.getElementById('fish-feed-type');
      setVisible(document.querySelector('[data-fish-feed-fields]'), type === 'PAKAN', feedType, type === 'PAKAN');
      document.querySelectorAll('[data-fish-water-fields]').forEach(field => {
        const hidden = type !== 'CEK_AIR';
        field.hidden = hidden;
        field.querySelectorAll('input').forEach(input => { input.disabled = hidden; });
      });
      document.querySelectorAll('[data-fish-harvest-count]').forEach(field => {
        const hidden = type !== 'PANEN';
        field.hidden = hidden;
        field.querySelectorAll('input').forEach(input => { input.disabled = hidden; });
      });
      const sale = document.querySelector('[data-fish-sale-fields]');
      if (sale) setVisible(sale, type === 'PENJUALAN', document.getElementById('fish-sale-price'), type === 'PENJUALAN');
    }
    const cashType = document.getElementById('cash-type');
    if (cashType) {
      const visible = ['PEMBELIAN_PAKAN', 'PEMBELIAN_BIBIT', 'PEMBELIAN_TELUR'].includes(cashType.value);
      setVisible(document.querySelector('[data-cash-quantity]'), visible, document.getElementById('cash-quantity'), visible);
    }
    const stockType = document.getElementById('adjust-stock-type');
    if (stockType) {
      const needsPond = stockType.value === 'LELE_HIDUP';
      setVisible(document.querySelector('[data-adjust-pond]'), needsPond, document.getElementById('adjust-pond-select'), needsPond);
    }
    const period = document.getElementById('report-period');
    if (period) {
      const value = period.value;
      document.querySelector('[data-report-date]').hidden = !['harian', 'mingguan'].includes(value);
      document.querySelector('[data-report-month]').hidden = value !== 'bulanan';
      document.querySelector('[data-report-year]').hidden = value !== 'tahunan';
      document.querySelector('[data-report-from]').hidden = value !== 'rentang';
      document.querySelector('[data-report-to]').hidden = value !== 'rentang';
    }
  }

  async function loadCash() {
    if (!currentUser || currentUser.role !== 'admin' || document.body.dataset.page !== 'admin') return;
    try {
      const response = await apiPost('list_kas', localStorage.getItem(TOKEN_KEY), { limit: 100 });
      const data = payloadOf(response);
      const balance = document.getElementById('cash-balance');
      if (balance) balance.textContent = formatCurrency(data.saldo);
      managedCash = arrayFrom(data, ['kas']);
      renderCashHistory(managedCash, document.getElementById('cash-history'));
    } catch (error) {
      const balance = document.getElementById('cash-balance');
      if (balance) balance.textContent = 'Tidak tersedia';
      renderCashHistory([], document.getElementById('cash-history'));
      setMessage(document.getElementById('app-message'), `Data kas tidak dapat dimuat: ${error.message}`, 'warning');
    }
  }

  function renderCashHistory(items, element) {
    if (!element) return;
    if (!items.length) {
      element.innerHTML = '<div class="empty">Belum ada transaksi kas.</div>';
      return;
    }
    element.innerHTML = items.map(item => {
      const status = String(item.status || 'AKTIF').toUpperCase();
      const badge = status === 'BATAL' ? 'badge-cancelled' : 'badge-active';
      const actions = status === 'AKTIF'
        ? `<div class="actions"><button class="btn btn-small btn-secondary" type="button" data-edit-kas="${esc(item.kas_id)}">Edit</button><button class="btn btn-small btn-danger" type="button" data-cancel-kas="${esc(item.kas_id)}">Batal</button></div>`
        : (status === 'BATAL'
          ? `<div class="actions"><button class="btn btn-small btn-danger" type="button" data-delete-cancelled="KAS" data-transaction-id="${esc(item.kas_id)}">Hapus permanen</button></div>`
          : '');
      return `<div class="list-row"><div><strong>${esc(item.kategori || item.jenis || 'Transaksi kas')}</strong><small>${esc(item.tanggal || '')} · ${esc(item.keterangan || '')} · ${esc(item.kas_id || '')}</small><span class="badge ${badge}">${esc(status)}</span></div><div><div class="row-value">${esc(formatCurrency(item.nominal))}</div>${actions}</div></div>`;
    }).join('');
  }

  function beginCashEdit(item) {
    const form = document.querySelector('[data-api-form][data-action="record_cash"]');
    if (!form) return;
    form.elements.kas_id.value = item.kas_id || '';
    form.elements.tanggal.value = item.tanggal || '';
    form.elements.jenis.value = ['PEMBELIAN_PAKAN', 'PEMBELIAN_BIBIT', 'PEMBELIAN_TELUR'].includes(item.kategori)
      ? item.kategori : item.jenis;
    form.elements.kategori.value = item.kategori || 'OPERASIONAL';
    form.elements.nominal.value = item.nominal || '';
    form.elements.nomor_nota.value = item.nomor_nota || '';
    form.elements.keterangan.value = item.keterangan || '';
    form.elements.unit.value = item.unit || 'UMUM';
    form.elements.jumlah_dibeli.value = item.qty_beli || '';
    updateConditionalFields();
    document.getElementById('cash-form-submit').textContent = 'Simpan perubahan';
    document.getElementById('cancel-cash-edit').hidden = false;
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function resetCashEditor() {
    const form = document.querySelector('[data-api-form][data-action="record_cash"]');
    if (!form) return;
    form.reset();
    form.elements.kas_id.value = '';
    document.getElementById('cash-form-submit').textContent = 'Simpan transaksi kas';
    document.getElementById('cancel-cash-edit').hidden = true;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    form.elements.tanggal.value = today;
    updateConditionalFields();
  }

  function beginTransactionEdit(item) {
    if (!item || String(item.status).toUpperCase() !== 'AKTIF') return;
    const dialog = document.getElementById('transaction-edit-dialog');
    const maggotForm = document.getElementById('edit-maggot-transaction');
    const leleForm = document.getElementById('edit-lele-transaction');
    if (!dialog || !maggotForm || !leleForm) return;
    const isMaggot = item.tabel === 'MAGGOT';
    maggotForm.hidden = !isMaggot;
    leleForm.hidden = isMaggot;
    if (isMaggot) {
      maggotForm.elements.trx_id.value = item.trx_id;
      maggotForm.elements.tanggal.value = item.tanggal;
      maggotForm.elements.jenis.value = item.jenis;
      maggotForm.elements.jumlah.value = item.jumlah;
      maggotForm.elements.jumlah_hasil.value = item.jumlah_hasil;
      maggotForm.elements.sumber_atau_pembeli.value = item.sumber_atau_pembeli || '';
      maggotForm.elements.harga_total.value = item.harga_total || '';
      maggotForm.elements.nomor_nota.value = item.nomor_nota || '';
      maggotForm.elements.keterangan.value = item.keterangan || '';
    } else {
      leleForm.elements.trx_id.value = item.trx_id;
      leleForm.elements.tanggal.value = item.tanggal;
      const pondSelect = leleForm.elements.kolam_id;
      pondSelect.innerHTML = `<option value="">Pilih kolam</option>${managedPonds.map(pond =>
        `<option value="${esc(pond.kolam_id)}">${esc(pond.nama_kolam)}${String(pond.status).toUpperCase() !== 'AKTIF' ? ' · NONAKTIF' : ''}</option>`
      ).join('')}`;
      pondSelect.value = item.kolam_id || '';
      leleForm.elements.jenis.value = item.jenis;
      leleForm.elements.jenis_pakan.value = item.jenis_pakan || 'PELET';
      leleForm.elements.jumlah_kg.value = item.jumlah_kg || '';
      leleForm.elements.jumlah_ekor.value = item.jumlah_ekor || '';
      leleForm.elements.sebab_atau_pembeli.value = item.sebab_atau_pembeli || '';
      leleForm.elements.harga_total.value = item.harga_total || '';
      leleForm.elements.nomor_nota.value = item.nomor_nota || '';
      leleForm.elements.keterangan.value = item.keterangan || '';
    }
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  function closeTransactionDialog() {
    const dialog = document.getElementById('transaction-edit-dialog');
    if (!dialog) return;
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  async function submitTransactionEdit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const isMaggot = form.id === 'edit-maggot-transaction';
    const action = currentUser && currentUser.role === 'petugas'
      ? (isMaggot ? 'update_my_maggot' : 'update_my_lele')
      : (isMaggot ? 'update_maggot' : 'update_lele');
    button.disabled = true;
    try {
      await apiPost(action, localStorage.getItem(TOKEN_KEY), formValues(form));
      closeTransactionDialog();
      if (currentUser && currentUser.role === 'admin') await refreshAdminData();
      else await loadDashboard();
      setMessage(document.getElementById('app-message'), 'Transaksi berhasil diperbarui.', 'success');
    } catch (error) {
      setMessage(document.getElementById('app-message'), `Transaksi tidak dapat diperbarui: ${error.message}`, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function cancelAdminTransaction(table, id) {
    if (!window.confirm('Yakin ingin membatalkan transaksi ini?')) return;
    try {
      await apiPost('batal_transaksi', localStorage.getItem(TOKEN_KEY), {
        tabel: table, id: id, alasan: 'Dibatalkan Admin dari daftar transaksi'
      });
      await refreshAdminData();
      setMessage(document.getElementById('app-message'), 'Transaksi berhasil dibatalkan.', 'success');
    } catch (error) {
      setMessage(document.getElementById('app-message'), `Transaksi tidak dapat dibatalkan: ${error.message}`, 'error');
    }
  }

  async function refreshAdminData() {
    await loadDashboard();
    await loadCash();
    if (document.getElementById('report-form')) await loadReport();
  }

  async function handleAdminActionClick(event) {
    const button = event.target.closest('[data-edit-maggot], [data-edit-lele], [data-cancel-transaction], [data-edit-kas], [data-cancel-kas], [data-edit-my-maggot], [data-edit-my-lele], [data-cancel-my-transaction], [data-delete-cancelled]');
    if (!button) return;
    if (button.dataset.editMaggot) {
      const item = managedTransactions.find(row => row.tabel === 'MAGGOT' && String(row.trx_id) === button.dataset.editMaggot);
      beginTransactionEdit(item);
    } else if (button.dataset.editLele) {
      const item = managedTransactions.find(row => row.tabel === 'LELE' && String(row.trx_id) === button.dataset.editLele);
      beginTransactionEdit(item);
    } else if (button.dataset.cancelTransaction) {
      await cancelAdminTransaction(button.dataset.cancelTransaction, button.dataset.transactionId);
    } else if (button.dataset.editMyMaggot || button.dataset.editMyLele) {
      const isMaggot = Boolean(button.dataset.editMyMaggot);
      const id = button.dataset.editMyMaggot || button.dataset.editMyLele;
      const item = ownTransactions.find(row => row.tabel === (isMaggot ? 'MAGGOT' : 'LELE') && String(row.trx_id) === id);
      beginTransactionEdit(item);
    } else if (button.dataset.cancelMyTransaction) {
      await cancelOwnTransaction(button.dataset.cancelMyTransaction, button.dataset.transactionId);
    } else if (button.dataset.deleteCancelled) {
      const table = button.dataset.deleteCancelled;
      const id = button.dataset.transactionId;
      if (table === 'KAS') {
        const kasItem = managedCash.find(row => String(row.kas_id) === id) ||
          managedTransactions.find(row => row.tabel === 'KAS' && String(row.kas_id) === id);
        const linkedSale = kasItem && String(kasItem.kategori).toUpperCase() === 'PENJUALAN'
          ? managedTransactions.find(row => row.tabel !== 'KAS' && String(row.trx_id) === String(kasItem.ref_trx_id))
          : null;
        if (linkedSale && String(linkedSale.status).toUpperCase() === 'BATAL') {
          await deleteCancelledTransaction(linkedSale.tabel, linkedSale.trx_id);
          return;
        }
      }
      await deleteCancelledTransaction(table, id);
    } else if (button.dataset.editKas || button.dataset.cancelKas) {
      const kasId = button.dataset.editKas || button.dataset.cancelKas;
      const item = managedCash.find(row => String(row.kas_id) === kasId) ||
        managedTransactions.find(row => row.tabel === 'KAS' && String(row.kas_id) === kasId);
      if (!item) return;
      const linkedSale = String(item.kategori).toUpperCase() === 'PENJUALAN'
        ? managedTransactions.find(row => String(row.trx_id) === String(item.ref_trx_id))
        : null;
      if (button.dataset.editKas) {
        if (linkedSale) beginTransactionEdit(linkedSale);
        else beginCashEdit(item);
      } else if (linkedSale) {
        await cancelAdminTransaction(linkedSale.tabel, linkedSale.trx_id);
      } else {
        await cancelAdminTransaction('KAS', item.kas_id);
      }
    }
  }

  function setReminderTimes(value) {
    const values = Array.isArray(value) ? value : String(value).split(/[,\s;]+/);
    reminderTimes = values.map(item => String(item).trim()).filter(item => /^([01]\d|2[0-3]):[0-5]\d$/.test(item));
    const input = document.getElementById('reminder-times');
    if (input) input.value = reminderTimes.join(', ');
    scheduleNotifications();
  }

  function normalizeDaysArray(value) {
    const raw = Array.isArray(value) ? value : String(value || '1,2,3,4,5,6,7').split(/[,\s]+/);
    const nums = [];
    raw.forEach(item => {
      const n = Number(String(item).trim());
      if (n >= 1 && n <= 7 && !nums.includes(n)) nums.push(n);
    });
    nums.sort((a, b) => a - b);
    return nums;
  }

  function formatDaysLabel(value) {
    const nums = normalizeDaysArray(value);
    const key = nums.join(',');
    if (!nums.length || key === '1,2,3,4,5,6,7') return 'Setiap hari';
    if (key === '1,2,3,4,5') return 'Sen–Jum';
    if (key === '6,7') return 'Sab–Min';
    return nums.map(n => DAY_LABELS[n] || n).join(', ');
  }

  function setFeedingSchedules(list) {
    feedingSchedules = Array.isArray(list) ? list.slice() : [];
    try {
      localStorage.setItem(FEEDING_CACHE_KEY, JSON.stringify(feedingSchedules));
    } catch (error) {
      // Abaikan jika storage penuh
    }
    renderFeedingSchedules();
    updateNextFeedingBanner();
    scheduleNotifications();
  }

  function loadCachedFeedingSchedules() {
    try {
      const raw = localStorage.getItem(FEEDING_CACHE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        feedingSchedules = parsed;
        renderFeedingSchedules();
        updateNextFeedingBanner();
      }
    } catch (error) {
      localStorage.removeItem(FEEDING_CACHE_KEY);
    }
  }

  function getPondDisplayName(kolamId) {
    if (!kolamId) return '';
    const pond = managedPonds.find(item => String(item.kolam_id) === String(kolamId));
    return pond ? (pond.nama_kolam || kolamId) : kolamId;
  }

  function wibWeekday(date) {
    const ymd = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(date);
    const parts = ymd.split('-').map(Number);
    const jsDay = new Date(parts[0], parts[1] - 1, parts[2]).getDay();
    return jsDay === 0 ? 7 : jsDay;
  }

  function getNextFeedingSchedule(now) {
    const active = feedingSchedules.filter(item => item && item.aktif !== false && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(item.jam || '')));
    if (!active.length) return null;
    const ref = now || new Date();
    const parts = wibTimeParts(ref);
    const nowMinutes = Number(parts.hour) * 60 + Number(parts.minute);
    const todayWeekday = wibWeekday(ref);
    let best = null;
    for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
      const targetWeekday = ((todayWeekday - 1 + dayOffset) % 7) + 1;
      for (const item of active) {
        const days = normalizeDaysArray(item.hari);
        if (days.length && !days.includes(targetWeekday)) continue;
        const [hh, mm] = String(item.jam).split(':').map(Number);
        const schedMinutes = hh * 60 + mm;
        const diff = dayOffset * 1440 + (schedMinutes - nowMinutes);
        if (diff < 0) continue;
        if (!best || diff < best.minutesUntil) {
          best = { item, minutesUntil: diff, dayOffset, dayLabel: dayOffset === 0 ? 'Hari ini' : (dayOffset === 1 ? 'Besok' : DAY_LABELS[targetWeekday]) };
        }
      }
      if (best) break;
    }
    return best;
  }

  function formatCountdown(minutesUntil) {
    if (minutesUntil === 0) return 'Sekarang!';
    if (minutesUntil < 60) return `dalam ${minutesUntil} menit`;
    const hours = Math.floor(minutesUntil / 60);
    const mins = minutesUntil % 60;
    if (hours < 24) return mins ? `dalam ${hours} jam ${mins} mnt` : `dalam ${hours} jam`;
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return remHours ? `dalam ${days} hari ${remHours} jam` : `dalam ${days} hari`;
  }

  function updateNextFeedingBanner(now) {
    const banners = [
      document.getElementById('next-feeding-banner-admin'),
      document.getElementById('next-feeding-banner-app')
    ].filter(Boolean);
    if (!banners.length) return;
    const next = getNextFeedingSchedule(now);
    banners.forEach(banner => {
      if (!next) {
        banner.hidden = true;
        return;
      }
      banner.hidden = false;
      const meta = [next.item.label, `${next.dayLabel} ${next.item.jam} WIB`].filter(Boolean).join(' · ');
      banner.innerHTML = `<div><strong>Jadwal berikutnya:</strong> ${esc(meta)}</div><span class="next-feeding-countdown">${esc(formatCountdown(next.minutesUntil))}</span>`;
    });
  }

  function renderFeedingSchedules() {
    const adminList = document.getElementById('feeding-schedule-list');
    if (adminList) {
      if (!feedingSchedules.length) {
        adminList.innerHTML = '<div class="empty">Belum ada jadwal memberi pakan. Tambahkan jadwal di atas.</div>';
      } else {
        adminList.innerHTML = feedingSchedules.map(item => {
          const active = item.aktif !== false;
          const unitBadge = item.unit === 'MAGGOT' ? 'badge-maggot' : 'badge-unit';
          const details = [
            item.kolam_id ? `Kolam ${getPondDisplayName(item.kolam_id)}` : '',
            item.jenis_pakan ? `Pakan: ${item.jenis_pakan}` : '',
            item.dosis ? `Takaran: ${item.dosis}` : ''
          ].filter(Boolean).join(' · ');
          return `<article class="schedule-card${active ? '' : ' is-inactive'}">
            <div class="schedule-main">
              <div class="schedule-time">${esc(item.jam)}<small>WIB</small></div>
              <div class="schedule-info">
                <strong>${esc(item.label)}</strong>
                ${details ? `<small>${esc(details)}</small>` : ''}
                ${item.pesan ? `<p>${esc(item.pesan)}</p>` : ''}
                <div class="schedule-meta">
                  <span class="badge ${unitBadge}">${esc(item.unit || 'LELE')}</span>
                  <span class="badge badge-days">${esc(formatDaysLabel(item.hari))}</span>
                  <span class="badge ${active ? 'badge-active' : 'badge-inactive'}">${active ? 'AKTIF' : 'NONAKTIF'}</span>
                </div>
              </div>
            </div>
            <div class="schedule-actions">
              <button class="btn btn-small btn-outline" type="button" data-toggle-feeding="${esc(item.jadwal_id)}">${active ? 'Nonaktifkan' : 'Aktifkan'}</button>
              <button class="btn btn-small btn-secondary" type="button" data-edit-feeding="${esc(item.jadwal_id)}">Edit</button>
              <button class="btn btn-small btn-danger" type="button" data-delete-feeding="${esc(item.jadwal_id)}">Hapus</button>
            </div>
          </article>`;
        }).join('');
        adminList.querySelectorAll('[data-edit-feeding]').forEach(btn => btn.addEventListener('click', () => {
          const item = feedingSchedules.find(entry => String(entry.jadwal_id) === btn.dataset.editFeeding);
          if (item) beginFeedingEdit(item);
        }));
        adminList.querySelectorAll('[data-toggle-feeding]').forEach(btn => btn.addEventListener('click', () => {
          toggleFeedingSchedule(btn.dataset.toggleFeeding, btn);
        }));
        adminList.querySelectorAll('[data-delete-feeding]').forEach(btn => btn.addEventListener('click', () => {
          deleteFeedingSchedule(btn.dataset.deleteFeeding, btn);
        }));
      }
    }

    const petugasList = document.getElementById('petugas-feeding-schedule-list');
    if (petugasList) {
      const activeItems = feedingSchedules.filter(item => item && item.aktif !== false);
      if (!activeItems.length) {
        petugasList.innerHTML = '<div class="empty">Admin belum menambahkan jadwal pakan aktif.</div>';
      } else {
        petugasList.innerHTML = activeItems.map(item => {
          const unitBadge = item.unit === 'MAGGOT' ? 'badge-maggot' : 'badge-unit';
          const details = [
            item.kolam_id ? `Kolam ${getPondDisplayName(item.kolam_id)}` : '',
            item.jenis_pakan ? `Pakan: ${item.jenis_pakan}` : '',
            item.dosis ? `Takaran: ${item.dosis}` : ''
          ].filter(Boolean).join(' · ');
          return `<article class="schedule-card">
            <div class="schedule-main">
              <div class="schedule-time">${esc(item.jam)}<small>WIB</small></div>
              <div class="schedule-info">
                <strong>${esc(item.label)}</strong>
                ${details ? `<small>${esc(details)}</small>` : ''}
                ${item.pesan ? `<p>${esc(item.pesan)}</p>` : ''}
                <div class="schedule-meta">
                  <span class="badge ${unitBadge}">${esc(item.unit || 'LELE')}</span>
                  <span class="badge badge-days">${esc(formatDaysLabel(item.hari))}</span>
                </div>
              </div>
            </div>
          </article>`;
        }).join('');
      }
    }
  }

  async function loadFeedingSchedules() {
    if (!document.getElementById('feeding-schedule-list') && !document.getElementById('petugas-feeding-schedule-list')) return;
    try {
      const response = await apiPost('list_jadwal_pakan', localStorage.getItem(TOKEN_KEY), {});
      const list = arrayFrom(payloadOf(response), ['jadwal']);
      setFeedingSchedules(list);
    } catch (error) {
      if (!feedingSchedules.length) {
        const msg = `<div class="empty">Jadwal pakan belum dapat dimuat: ${esc(error.message)}</div>`;
        const adminList = document.getElementById('feeding-schedule-list');
        const petugasList = document.getElementById('petugas-feeding-schedule-list');
        if (adminList) adminList.innerHTML = msg;
        if (petugasList) petugasList.innerHTML = msg;
      }
    }
  }

  function updateFeedingFields() {
    const unitSelect = document.getElementById('feeding-unit');
    const pondField = document.querySelector('[data-feeding-pond]');
    const pondSelect = document.getElementById('feeding-pond');
    if (unitSelect && pondField) {
      const showPond = unitSelect.value === 'LELE';
      pondField.hidden = !showPond;
      if (pondSelect) pondSelect.disabled = !showPond;
    }
  }

  function setFeedingDayCheckboxes(days) {
    const selected = normalizeDaysArray(days);
    document.querySelectorAll('#feeding-days input[name="hari"]').forEach(input => {
      input.checked = selected.includes(Number(input.value));
    });
  }

  function beginFeedingEdit(item) {
    const form = document.getElementById('feeding-schedule-form');
    if (!form) return;
    form.elements.jadwal_id.value = item.jadwal_id || '';
    form.elements.jam.value = item.jam || '';
    form.elements.label.value = item.label || '';
    form.elements.unit.value = item.unit || 'LELE';
    updateFeedingFields();
    if (form.elements.kolam_id) form.elements.kolam_id.value = item.kolam_id || '';
    form.elements.jenis_pakan.value = item.jenis_pakan || '';
    form.elements.dosis.value = item.dosis || '';
    form.elements.pesan.value = item.pesan || '';
    form.elements.aktif.checked = item.aktif !== false;
    setFeedingDayCheckboxes(item.hari);
    document.getElementById('feeding-form-submit').textContent = 'Simpan perubahan';
    document.getElementById('cancel-feeding-edit').hidden = false;
    form.elements.jam.focus();
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function resetFeedingForm() {
    const form = document.getElementById('feeding-schedule-form');
    if (!form) return;
    form.reset();
    form.elements.jadwal_id.value = '';
    form.elements.aktif.checked = true;
    setFeedingDayCheckboxes('1,2,3,4,5,6,7');
    document.getElementById('feeding-form-submit').textContent = 'Tambah jadwal';
    document.getElementById('cancel-feeding-edit').hidden = true;
    updateFeedingFields();
  }

  async function submitFeedingSchedule(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = document.getElementById('feeding-form-submit');
    const selectedDays = Array.from(form.querySelectorAll('#feeding-days input[name="hari"]:checked')).map(input => Number(input.value));
    if (!selectedDays.length) {
      setMessage(document.getElementById('app-message'), 'Pilih minimal satu hari aktif untuk jadwal pakan.', 'warning');
      return;
    }
    const data = formValues(form);
    const editing = Boolean(data.jadwal_id);
    data.hari = selectedDays.join(',');
    data.aktif = Boolean(form.elements.aktif.checked);
    data.sub_action = editing ? 'update' : 'add';
    button.disabled = true;
    try {
      const response = await apiPost('manage_jadwal_pakan', localStorage.getItem(TOKEN_KEY), data);
      const list = arrayFrom(payloadOf(response), ['jadwal']);
      if (list.length || Array.isArray(payloadOf(response).jadwal)) setFeedingSchedules(list);
      else await loadFeedingSchedules();
      resetFeedingForm();
      setMessage(document.getElementById('app-message'), `Jadwal pakan berhasil ${editing ? 'diperbarui' : 'ditambahkan'}.`, 'success');
    } catch (error) {
      setMessage(document.getElementById('app-message'), `Jadwal pakan belum tersimpan: ${error.message}`, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function toggleFeedingSchedule(jadwalId, button) {
    button.disabled = true;
    try {
      const response = await apiPost('manage_jadwal_pakan', localStorage.getItem(TOKEN_KEY), {
        sub_action: 'toggle', jadwal_id: jadwalId
      });
      const list = arrayFrom(payloadOf(response), ['jadwal']);
      if (list.length || Array.isArray(payloadOf(response).jadwal)) setFeedingSchedules(list);
      else await loadFeedingSchedules();
      setMessage(document.getElementById('app-message'), response.message || 'Status jadwal berhasil diperbarui.', 'success');
    } catch (error) {
      setMessage(document.getElementById('app-message'), `Status jadwal tidak dapat diubah: ${error.message}`, 'error');
      button.disabled = false;
    }
  }

  async function deleteFeedingSchedule(jadwalId, button) {
    if (!window.confirm('Yakin hapus jadwal memberi pakan ini?')) return;
    button.disabled = true;
    try {
      const response = await apiPost('manage_jadwal_pakan', localStorage.getItem(TOKEN_KEY), {
        sub_action: 'delete', jadwal_id: jadwalId
      });
      const list = arrayFrom(payloadOf(response), ['jadwal']);
      setFeedingSchedules(list);
      setMessage(document.getElementById('app-message'), 'Jadwal pakan berhasil dihapus.', 'success');
    } catch (error) {
      setMessage(document.getElementById('app-message'), `Jadwal pakan tidak dapat dihapus: ${error.message}`, 'error');
      button.disabled = false;
    }
  }

  async function loadSettings() {
    if (!currentUser || currentUser.role !== 'admin' || document.body.dataset.page !== 'admin') return;
    try {
      const response = await apiPost('get_settings', localStorage.getItem(TOKEN_KEY), {});
      const data = response.settings || payloadOf(response);
      const financeSetting = document.getElementById('public-finance-setting');
      if (financeSetting) financeSetting.checked = data.tampilkan_keuangan_publik === 'YA';
      const schedule = data.jadwal_notif_jam || '';
      setReminderTimes(schedule);
    } catch (error) {
      setMessage(document.getElementById('app-message'), `Pengaturan belum dapat dimuat: ${error.message}`, 'warning');
    }
  }

  function wibTimeParts(date) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    }).formatToParts(date);
    return Object.fromEntries(parts.map(part => [part.type, part.value]));
  }

  function scheduleNotifications() {
    if (!('Notification' in window)) return;
    const hasSchedules = feedingSchedules.some(item => item && item.aktif !== false);
    if (!hasSchedules && !reminderTimes.length) return;
    window.clearInterval(window.__mlReminderTimer);
    window.__mlReminderTimer = window.setInterval(async () => {
      if (Notification.permission !== 'granted') return;
      const now = new Date();
      const parts = wibTimeParts(now);
      const currentTime = `${parts.hour}:${parts.minute}`;
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
      const todayWeekday = wibWeekday(now);
      const activeItems = feedingSchedules.filter(item => item && item.aktif !== false);
      if (activeItems.length) {
        activeItems.forEach(item => {
          if (item.jam !== currentTime) return;
          const days = normalizeDaysArray(item.hari);
          if (days.length && !days.includes(todayWeekday)) return;
          const sentKey = `ml_reminder_${day}_${item.jadwal_id}_${currentTime}`;
          if (localStorage.getItem(sentKey)) return;
          localStorage.setItem(sentKey, '1');
          const bodyParts = [item.label];
          if (item.jenis_pakan) bodyParts.push(item.jenis_pakan);
          if (item.dosis) bodyParts.push(item.dosis);
          const message = `${bodyParts.join(' · ')}${item.pesan ? ` — ${item.pesan}` : ''}`;
          triggerLocalNotif(`Waktunya ${item.label} (${item.jam} WIB)`, message, `jadwal-${item.jadwal_id}`);
        });
        return;
      }
      if (!reminderTimes.includes(currentTime)) return;
      const sentKey = `ml_reminder_${day}_${currentTime}`;
      if (localStorage.getItem(sentKey)) return;
      localStorage.setItem(sentKey, '1');
      triggerLocalNotif('BSF & CATFISH FARM', 'Saatnya mencatat kegiatan usaha budidaya hari ini.', 'pengingat-maggot-lele');
    }, 15000);
  }

  async function triggerLocalNotif(title, message, tag) {
    if ('vibrate' in navigator) navigator.vibrate([200, 100, 200, 100, 300]);
    try {
      const registration = await navigator.serviceWorker.ready;
      const options = {
        body: message || 'Saatnya mencatat kegiatan usaha budidaya hari ini.',
        icon: './icons/icon-192.png',
        badge: './icons/icon-192.png',
        vibrate: [200, 100, 200, 100, 300],
        requireInteraction: true,
        tag: tag || 'pengingat-maggot-lele',
        data: { url: './app.html' }
      };
      if (registration.active) {
        registration.active.postMessage({ type: 'SHOW_REMINDER', title: title || 'BSF & CATFISH FARM', message: options.body, options });
      } else {
        await registration.showNotification(title || 'BSF & CATFISH FARM', options);
      }
    } catch (error) {
      console.error('Pengingat tidak dapat ditampilkan:', error);
    }
  }

  async function enableNotifications() {
    const status = document.getElementById('notification-status');
    if (!('Notification' in window)) {
      status.textContent = 'Browser ini belum mendukung notifikasi.';
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      const activeTimes = feedingSchedules.filter(item => item && item.aktif !== false).map(item => `${item.jam} (${item.label})`);
      const fallbackTimes = reminderTimes.join(', ');
      const label = activeTimes.length ? activeTimes.join(', ') : fallbackTimes;
      status.textContent = permission === 'granted'
        ? (label ? `Notifikasi aktif. Jadwal WIB: ${label}.` : 'Notifikasi aktif. Admin belum mengatur jadwal pengingat.')
        : 'Izin notifikasi belum diberikan. Ubah izin melalui pengaturan browser.';
      if (permission === 'granted') scheduleNotifications();
    } catch (error) {
      status.textContent = `Notifikasi tidak dapat diaktifkan: ${error.message}`;
    }
  }

  function defaultReportValues() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const dateInput = document.getElementById('report-date');
    if (dateInput) dateInput.value = parts;
    const monthInput = document.getElementById('report-month');
    if (monthInput) monthInput.value = parts.slice(0, 7);
    const yearInput = document.getElementById('report-year');
    if (yearInput) yearInput.value = parts.slice(0, 4);
    const from = document.getElementById('report-from');
    const to = document.getElementById('report-to');
    if (from) from.value = parts;
    if (to) to.value = parts;
  }

  let reportRequestId = 0;

  async function loadReport(event) {
    if (event) event.preventDefault();
    const form = document.getElementById('report-form');
    if (!form) return;
    const requestId = ++reportRequestId;
    const values = reportQueryData(formValues(form));
    setMessage(document.getElementById('app-message'), 'Memuat laporan…', 'info');
    try {
      const response = await apiPost('get_laporan', localStorage.getItem(TOKEN_KEY), values);
      if (requestId !== reportRequestId) return;
      const data = payloadOf(response);
      renderReport(data, values.unit);
      setMessage(document.getElementById('app-message'), 'Laporan berhasil dimuat.', 'success');
    } catch (error) {
      if (requestId !== reportRequestId) return;
      setMessage(document.getElementById('app-message'), `Laporan tidak dapat dimuat: ${error.message}`, 'error');
    }
  }

  function reportQueryData(values) {
    const data = { mode: values.periode || 'bulanan', unit: values.unit || 'SEMUA' };
    if (data.mode === 'rentang') {
      data.start = values.dari || '';
      data.end = values.sampai || '';
    } else if (data.mode === 'bulanan') {
      data.tanggal = values.bulan ? `${values.bulan}-01` : values.tanggal;
    } else if (data.mode === 'tahunan') {
      data.tanggal = values.tahun ? `${values.tahun}-01-01` : values.tanggal;
    } else {
      data.tanggal = values.tanggal || '';
    }
    return data;
  }

  function renderReport(data, requestedUnit) {
    const production = data.produksi || {};
    const finance = data.keuangan || {};
    const reportUnit = String(requestedUnit || data.unit || 'SEMUA').trim().toUpperCase();
    const unitLabels = { SEMUA: 'Semua unit', MAGGOT: 'Maggot', LELE: 'Lele', KAS: 'Kas' };
    const summaryFields = [
      ['Saldo awal', formatCurrency(finance.saldo_awal)],
      ['Penjualan', formatCurrency(finance.penjualan)],
      ['Kas masuk', formatCurrency(finance.kas_masuk)],
      ['Kas keluar', formatCurrency(finance.kas_keluar)],
      ['Laba / rugi', formatCurrency(finance.laba_rugi)],
      ['Saldo akhir', formatCurrency(finance.saldo_akhir)]
    ];
    const summaryEl = document.getElementById('report-summary');
    if (summaryEl) {
      summaryEl.innerHTML = summaryFields.map(([label, value]) =>
        `<article class="card metric"><span class="metric-label">${esc(label)}</span><strong class="metric-value">${esc(value)}</strong></article>`
      ).join('');
    }
    const printedAt = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short'
    }).format(new Date());
    const periodLabel = document.getElementById('report-period-label');
    if (periodLabel) periodLabel.textContent = data.periode && data.periode.label || '—';
    const unitLabel = document.getElementById('report-unit-label');
    if (unitLabel) unitLabel.textContent = unitLabels[reportUnit] || reportUnit;
    const printTime = document.getElementById('report-print-time');
    if (printTime) printTime.textContent = printedAt;
    const financeRows = [
      ['Saldo Awal', finance.saldo_awal, false],
      ['Total Penjualan', finance.penjualan, false],
      ['Kas Masuk', finance.kas_masuk, false],
      ['Kas Keluar', finance.kas_keluar, false],
      ['Laba/Rugi', finance.laba_rugi, false],
      ['Saldo Akhir', finance.saldo_akhir, true]
    ];
    const financeBody = document.getElementById('report-finance-rows');
    if (financeBody) {
      financeBody.innerHTML = financeRows.map(([label, value, total]) =>
        `<tr${total ? ' class="total"' : ''}><td>${esc(label)}</td><td class="num">${esc(formatCurrency(value))}</td></tr>`
      ).join('');
    }
    const showMaggot = reportUnit === 'SEMUA' || reportUnit === 'MAGGOT';
    const showLele = reportUnit === 'SEMUA' || reportUnit === 'LELE';
    const productionSection = document.getElementById('report-production-section');
    if (productionSection) productionSection.hidden = reportUnit === 'KAS';
    const productionHtml = [];
    const addProductionGroup = (title, rows) => {
      if (!rows.length) return;
      productionHtml.push(`<tr class="group-row"><th colspan="2">${esc(title)}</th></tr>`);
      rows.forEach(([label, value]) => {
        productionHtml.push(`<tr><td>${esc(label)}</td><td class="num">${esc(value)}</td></tr>`);
      });
    };
    if (showMaggot) {
      addProductionGroup('Unit Maggot BSF', [
        ['Sampah Masuk', formatNumber(production.sampah_masuk_kg, 'kg')],
        ['Telur Tetas', formatNumber(production.telur_tetas_gram, 'gram')],
        ['Panen Maggot Segar', formatNumber(production.panen_maggot_segar_kg, 'kg')],
        ['Hasil Kering', formatNumber(production.hasil_maggot_kering_kg, 'kg')],
        ['Maggot untuk Pakan Lele', formatNumber(production.maggot_untuk_pakan_kg, 'kg')],
        ['Penjualan Maggot Segar', formatNumber(production.jual_maggot_segar_kg, 'kg')],
        ['Penjualan Maggot Kering', formatNumber(production.jual_maggot_kering_kg, 'kg')]
      ]);
    }
    if (showLele) {
      addProductionGroup('Unit Lele', [
        ['Pakan Pelet', formatNumber(production.pakan_pelet_kg, 'kg')],
        ['Pakan Maggot Segar', formatNumber(production.pakan_maggot_segar_kg, 'kg')],
        ['Pakan Maggot Kering', formatNumber(production.pakan_maggot_kering_kg, 'kg')],
        ['Panen Lele', `${formatNumber(production.panen_lele_kg, 'kg')} · ${formatNumber(production.panen_lele_ekor, 'ekor')}`],
        ['Penjualan Lele', formatNumber(production.jual_lele_kg, 'kg')],
        ['Kematian & Persentase', `${formatNumber(production.kematian_ekor, 'ekor')} · ${formatNumber(production.persen_kematian, '%')}`]
      ]);
    }
    const allowedStockItems = {
      MAGGOT: ['TELUR', 'MAGGOT_SEGAR', 'MAGGOT_KERING'],
      LELE: ['PELET', 'BIBIT', 'LELE_PANEN']
    };
    const stockRows = arrayFrom(data, ['stok_akhir']).filter(item => {
      if (reportUnit === 'SEMUA') return true;
      if (reportUnit === 'KAS') return false;
      const itemKey = String(item.item || '').trim().toUpperCase();
      return (allowedStockItems[reportUnit] || []).includes(itemKey);
    }).map(item => [item.label || item.item || 'Item', formatNumber(item.qty, item.satuan || '')]);
    if (stockRows.length) {
      addProductionGroup(reportUnit === 'SEMUA' ? 'Stok Akhir' : `Stok Akhir (${unitLabels[reportUnit] || reportUnit})`, stockRows);
    }
    const productionBody = document.getElementById('report-production-rows');
    if (productionBody) {
      productionBody.innerHTML = productionHtml.join('');
    }
    renderChart(arrayFrom(data, ['grafik_harian']));

    const transactions = arrayFrom(data, ['transaksi']).filter(item => {
      if (reportUnit === 'SEMUA') return true;
      const tableName = String(item.tabel || '').trim().toUpperCase();
      if (tableName === 'KAS') return reportUnit === 'KAS' || String(item.unit || '').trim().toUpperCase() === reportUnit;
      return tableName === reportUnit;
    });
    const detail = document.getElementById('report-table');
    if (!detail) return;
    const rows = transactions.map(item => {
      const isMaggot = item.tabel === 'MAGGOT';
      const isKas = item.tabel === 'KAS';
      const label = isKas ? item.kategori : (isMaggot ? item.jenis : `${item.jenis}${item.jenis === 'PAKAN' ? ` · ${item.jenis_pakan}` : ''}`);
      const amount = isKas
        ? formatCurrency(item.nominal)
        : (isMaggot ? formatNumber(item.jumlah, item.satuan) : `${formatNumber(item.jumlah_kg, 'kg')} · ${formatNumber(item.jumlah_ekor, 'ekor')}`);
      const detailText = item.keterangan || item.sumber_atau_pembeli || item.sebab_atau_pembeli || '';
      return `<tr><td>${esc(item.tanggal)}</td><td>${esc(label)}</td><td class="num">${esc(amount)}</td><td>${esc(detailText)}</td><td>${esc(item.status)}</td></tr>`;
    }).join('');
    const header = '<thead><tr><th>Tanggal</th><th>Jenis</th><th class="num">Jumlah</th><th>Keterangan</th><th>Status</th></tr></thead>';
    if (!rows.length) {
      detail.innerHTML = `<table class="report-table">${header}<tbody><tr><td colspan="5">Tidak ada transaksi pada periode ini.</td></tr></tbody></table>`;
      return;
    }
    detail.innerHTML = `<table class="report-table">${header}<tbody>${rows}</tbody></table>`;
  }

  function renderChart(items) {
    const chart = document.getElementById('report-chart');
    if (!chart) return;
    if (!items.length) {
      chart.innerHTML = '<div class="empty">Tidak ada data grafik untuk filter ini.</div>';
      return;
    }
    const values = items.map(item => Number(item.value || item.jumlah || item.nominal || item.total || item.masuk || 0) + Number(item.keluar || 0));
    const max = Math.max(...values, 1);
    const visibleItems = items.slice(-14);
    chart.innerHTML = visibleItems.map((item, index) => {
      const value = Number(item.value || item.jumlah || item.nominal || item.total || item.masuk || 0) + Number(item.keluar || 0);
      const height = Math.max(4, Math.round((value / max) * 112));
      const label = item.label || item.tanggal || item.periode || `#${index + 1}`;
      return `<div class="chart-column" title="${esc(label)}: ${esc(value)}"><strong>${esc(value)}</strong><div class="chart-bar" style="height:${height}px"></div><small>${esc(String(label).slice(0, 10))}</small></div>`;
    }).join('');
  }

  function downloadCsv() {
    const form = document.getElementById('report-form');
    const query = reportQueryData(formValues(form));
    if (!['MAGGOT', 'LELE', 'KAS'].includes(query.unit)) {
      setMessage(document.getElementById('app-message'), 'Pilih unit Maggot, Lele, atau Kas untuk mengunduh CSV.', 'warning');
      return;
    }
    const table = query.unit;
    setMessage(document.getElementById('app-message'), 'Menyiapkan berkas CSV…', 'info');
    apiPost('export_csv', localStorage.getItem(TOKEN_KEY), Object.assign({}, query, { tabel: table }))
      .then(response => {
        const data = payloadOf(response);
        const blob = new Blob(['\uFEFF', data.csv || ''], { type: 'text/csv;charset=utf-8' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = data.filename || `laporan-${table.toLowerCase()}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(link.href);
        setMessage(document.getElementById('app-message'), 'CSV berhasil diunduh.', 'success');
      })
      .catch(error => setMessage(document.getElementById('app-message'), `CSV tidak dapat diunduh: ${error.message}`, 'error'));
  }

  function bindAppEvents() {
    document.querySelectorAll('[data-api-form]').forEach(form => {
      if (form.dataset.action !== 'change_password' && form.id !== 'settings-form') {
        form.addEventListener('submit', submitApiForm);
      }
    });
    ['maggot-type', 'fish-type', 'cash-type', 'report-period', 'adjust-stock-type'].forEach(id => {
      const element = document.getElementById(id);
      if (element) element.addEventListener('change', updateConditionalFields);
    });
    document.getElementById('enable-notifications')?.addEventListener('click', enableNotifications);
    document.getElementById('feeding-schedule-form')?.addEventListener('submit', submitFeedingSchedule);
    document.getElementById('cancel-feeding-edit')?.addEventListener('click', resetFeedingForm);
    document.getElementById('feeding-unit')?.addEventListener('change', updateFeedingFields);
    document.querySelectorAll('[data-days-preset]').forEach(button => button.addEventListener('click', () => {
      const preset = button.dataset.daysPreset;
      if (preset === 'all') setFeedingDayCheckboxes('1,2,3,4,5,6,7');
      else if (preset === 'weekday') setFeedingDayCheckboxes('1,2,3,4,5');
      else if (preset === 'weekend') setFeedingDayCheckboxes('6,7');
    }));
    document.getElementById('report-form')?.addEventListener('submit', loadReport);
    document.getElementById('report-unit')?.addEventListener('change', () => loadReport());
    document.getElementById('print-report')?.addEventListener('click', () => window.print());
    document.getElementById('download-csv')?.addEventListener('click', downloadCsv);
    document.querySelectorAll('[data-kegiatan-form]').forEach(form => form.addEventListener('submit', submitKegiatan));
    document.querySelectorAll('[data-cancel-kegiatan]').forEach(button => button.addEventListener('click', resetKegiatanForm));
    document.querySelectorAll('[data-modul-form]').forEach(form => form.addEventListener('submit', submitModule));
    document.querySelectorAll('[data-cancel-modul]').forEach(button => button.addEventListener('click', resetModuleForm));
    document.getElementById('modul-type')?.addEventListener('change', updateModuleFields);
    document.getElementById('cancel-cash-edit')?.addEventListener('click', resetCashEditor);
    document.getElementById('cancel-pond-edit')?.addEventListener('click', resetPondEditor);
    document.getElementById('edit-maggot-transaction')?.addEventListener('submit', submitTransactionEdit);
    document.getElementById('edit-lele-transaction')?.addEventListener('submit', submitTransactionEdit);
    document.querySelectorAll('[data-close-transaction]').forEach(button => button.addEventListener('click', closeTransactionDialog));
    document.addEventListener('click', handleAdminActionClick);
    document.getElementById('cancel-user-edit')?.addEventListener('click', () => {
      resetUserEditor(document.getElementById('user-form'));
    });
    document.getElementById('settings-form')?.addEventListener('submit', event => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = formValues(form);
      try {
        const times = String(values.jadwal_notifikasi || '').split(/[,\s;]+/).filter(Boolean);
        if (times.some(time => !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) {
          setMessage(document.getElementById('app-message'), 'Jadwal harus memakai format HH:mm, contoh 08:00, 16:00.', 'error');
          return;
        }
        values.jadwal_notifikasi = times;
        values.tampilkan_keuangan_publik = Boolean(values.tampilkan_keuangan_publik);
      } catch (error) {
        setMessage(document.getElementById('app-message'), error.message, 'error');
        return;
      }
      saveSettings(form, values);
    });
    document.querySelector('[data-api-form][data-action="change_password"]')?.addEventListener('submit', async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = formValues(form);
      try {
        await apiPost('change_password', localStorage.getItem(TOKEN_KEY), values);
        const savedUser = JSON.parse(localStorage.getItem(USER_KEY) || '{}');
        savedUser.wajib_ganti_pw = false;
        localStorage.setItem(USER_KEY, JSON.stringify(savedUser));
        document.getElementById('change-password-panel').hidden = true;
        document.getElementById('app-content').hidden = false;
        document.getElementById('bottom-nav').hidden = false;
        currentUser = savedUser;
        initTabs();
        await loadDashboard();
      } catch (error) {
        setMessage(document.getElementById('app-message'), `Kata sandi belum dapat diubah: ${error.message}`, 'error');
      }
    });
    document.getElementById('bottom-nav')?.addEventListener('dblclick', event => {
      if (event.target.closest('button')) event.preventDefault();
    });
  }

  async function saveSettings(form, values) {
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const submission = prepareApiSubmission('update_settings', values);
      await apiPost(submission.action, localStorage.getItem(TOKEN_KEY), submission.data);
      setReminderTimes(values.jadwal_notifikasi);
      setMessage(document.getElementById('app-message'), 'Pengaturan berhasil disimpan.', 'success');
    } catch (error) {
      setMessage(document.getElementById('app-message'), `Pengaturan belum tersimpan: ${error.message}`, 'error');
    } finally {
      button.disabled = false;
    }
  }

  function init() {
    startClock();
    initPasswordToggles();
    initLogoutButton();
    updateConnectivity();
    window.addEventListener('online', updateConnectivity);
    window.addEventListener('offline', updateConnectivity);
    registerServiceWorker();
    if (document.body.dataset.page === 'public') {
      initInstallButton();
      loadPublicSummary();
      loadModules();
    }
    if (document.body.dataset.page === 'login') {
      initLoginPage();
    }
    if (document.body.dataset.page === 'app' || document.body.dataset.page === 'admin') {
      bindAppEvents();
      updateConditionalFields();
      updateModuleFields();
      updateFeedingFields();
      loadCachedFeedingSchedules();
      defaultReportValues();
      resetKegiatanForm();
      resetCashEditor();
      resetPondEditor();
      checkSession();
    }
  }

  init();
})();
