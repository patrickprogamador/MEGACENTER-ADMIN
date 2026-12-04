import { processarImagemParaEnvio } from './assets/js/upload-imagem.js';

const DEFAULT_SIZES = ['PP', 'P', 'M', 'G', 'GG', 'XG', 'U'];

const state = {
  csrfToken: '',
  email: '',
  categories: [],
  products: [],
  settings: { originCep: '35931112', shippingEnabled: true, maxItemQty: 10 },
  audit: [],
  turnstileSiteKey: null,
  turnstileToken: '',
  pendingConfirm: null,
  editingSizes: []
};

const els = {
  loginView: document.getElementById('loginView'),
  appShell: document.getElementById('appShell'),
  loginForm: document.getElementById('loginForm'),
  loginEmail: document.getElementById('loginEmail'),
  loginPassword: document.getElementById('loginPassword'),
  togglePasswordBtn: document.getElementById('togglePasswordBtn'),
  loginSubmit: document.getElementById('loginSubmit'),
  loginError: document.getElementById('loginError'),
  turnstileContainer: document.getElementById('turnstileContainer'),
  sessionUser: document.getElementById('sessionUser'),
  logoutBtn: document.getElementById('logoutBtn'),
  sidebar: document.getElementById('sidebar'),
  sidebarBackdrop: document.getElementById('sidebarBackdrop'),
  openSidebarBtn: document.getElementById('openSidebarBtn'),
  closeSidebarBtn: document.getElementById('closeSidebarBtn'),
  sidebarNav: document.getElementById('sidebarNav'),
  pageTitle: document.getElementById('pageTitle'),
  toast: document.getElementById('toast'),
  productsByCategory: document.getElementById('productsByCategory'),
  categoriesList: document.getElementById('categoriesList'),
  categoryForm: document.getElementById('categoryForm'),
  categoryNameInput: document.getElementById('categoryNameInput'),
  newProductBtn: document.getElementById('newProductBtn'),
  productModal: document.getElementById('productModal'),
  productModalTitle: document.getElementById('productModalTitle'),
  productForm: document.getElementById('productForm'),
  prodIdInput: document.getElementById('prodIdInput'),
  prodNameInput: document.getElementById('prodNameInput'),
  prodCategoryInput: document.getElementById('prodCategoryInput'),
  prodDescInput: document.getElementById('prodDescInput'),
  prodPriceInput: document.getElementById('prodPriceInput'),
  prodWeightInput: document.getElementById('prodWeightInput'),
  prodMaxQtyInput: document.getElementById('prodMaxQtyInput'),
  prodLengthInput: document.getElementById('prodLengthInput'),
  prodWidthInput: document.getElementById('prodWidthInput'),
  prodHeightInput: document.getElementById('prodHeightInput'),
  prodVisibleInput: document.getElementById('prodVisibleInput'),
  sizesEditor: document.getElementById('sizesEditor'),
  customSizeInput: document.getElementById('customSizeInput'),
  addCustomSizeBtn: document.getElementById('addCustomSizeBtn'),
  closeProductModalBtn: document.getElementById('closeProductModalBtn'),
  cancelProductModalBtn: document.getElementById('cancelProductModalBtn'),
  photoUploadForm: document.getElementById('photoUploadForm'),
  photoProductSelect: document.getElementById('photoProductSelect'),
  photoAltInput: document.getElementById('photoAltInput'),
  photoFileInput: document.getElementById('photoFileInput'),
  photoUploadFeedback: document.getElementById('photoUploadFeedback'),
  photoUploadBtn: document.getElementById('photoUploadBtn'),
  productPhotosGrid: document.getElementById('productPhotosGrid'),
  settingsForm: document.getElementById('settingsForm'),
  originCepInput: document.getElementById('originCepInput'),
  shippingEnabledInput: document.getElementById('shippingEnabledInput'),
  maxItemQtyInput: document.getElementById('maxItemQtyInput'),
  downloadBackupBtn: document.getElementById('downloadBackupBtn'),
  restoreBackupForm: document.getElementById('restoreBackupForm'),
  restoreFileInput: document.getElementById('restoreFileInput'),
  auditTableBody: document.getElementById('auditTableBody'),
  refreshAuditBtn: document.getElementById('refreshAuditBtn'),
  confirmModal: document.getElementById('confirmModal'),
  confirmMessage: document.getElementById('confirmMessage'),
  confirmCancelBtn: document.getElementById('confirmCancelBtn'),
  confirmOkBtn: document.getElementById('confirmOkBtn'),
  openPasswordModalBtn: document.getElementById('openPasswordModalBtn'),
  passwordModal: document.getElementById('passwordModal'),
  passwordForm: document.getElementById('passwordForm'),
  currentPasswordInput: document.getElementById('currentPasswordInput'),
  newPasswordInput: document.getElementById('newPasswordInput'),
  closePasswordModalBtn: document.getElementById('closePasswordModalBtn'),
  cancelPasswordModalBtn: document.getElementById('cancelPasswordModalBtn')
};

function formatBRL(cents) {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function parsePriceToCents(str) {
  const normalized = String(str || '').replace(/\./g, '').replace(',', '.').replace(/[^\d.]/g, '');
  const val = Number(normalized);
  return Number.isFinite(val) && val > 0 ? Math.round(val * 100) : 0;
}

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 3400);
}

async function apiFetch(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});
  if (method !== 'GET' && method !== 'HEAD' && state.csrfToken) {
    headers.set('X-CSRF-Token', state.csrfToken);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...options, method, headers, credentials: 'same-origin' });
  const isJson = (res.headers.get('Content-Type') || '').includes('application/json');
  const data = isJson ? await res.json() : null;
  if (!res.ok) {
    const err = new Error(data?.error || `Erro HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function setSidebarOpen(open) {
  els.sidebar.classList.toggle('is-open', open);
  els.sidebarBackdrop.hidden = !open;
  document.body.classList.toggle('sidebar-open', open);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (els.sidebar.classList.contains('is-open')) setSidebarOpen(false);
    else if (!els.confirmModal.hidden) {
      els.confirmModal.hidden = true;
      state.pendingConfirm = null;
    } else if (!els.productModal.hidden) {
      els.productModal.hidden = true;
    } else if (!els.passwordModal.hidden) {
      els.passwordModal.hidden = true;
    }
  }
});

function switchTab(tabName) {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.hidden = panel.id !== `tab-${tabName}`;
  });
  const labels = {
    pecas: 'Peças',
    categorias: 'Categorias',
    fotos: 'Fotos',
    frete: 'Frete e origem',
    backups: 'Backups',
    auditoria: 'Auditoria'
  };
  els.pageTitle.textContent = labels[tabName] || 'Painel';
  setSidebarOpen(false);
  if (tabName === 'auditoria') loadAudit();
}

function renderTurnstileIfNeeded() {
  if (!state.turnstileSiteKey) return;
  els.turnstileContainer.hidden = false;
  if (window.turnstile) {
    els.turnstileContainer.innerHTML = '';
    window.turnstile.render(els.turnstileContainer, {
      sitekey: state.turnstileSiteKey,
      callback: (token) => { state.turnstileToken = token; }
    });
    return;
  }
  if (!document.getElementById('cfTurnstileScript')) {
    const s = document.createElement('script');
    s.id = 'cfTurnstileScript';
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
    s.async = true;
    s.onload = renderTurnstileIfNeeded;
    document.head.appendChild(s);
  }
}

function showConfirm(message, onConfirm) {
  els.confirmMessage.textContent = message;
  state.pendingConfirm = onConfirm;
  els.confirmModal.hidden = false;
}

function renderCategories() {
  els.categoriesList.innerHTML = '';
  if (!state.categories.length) {
    const p = document.createElement('p');
    p.className = 'panel-sub';
    p.textContent = 'Nenhuma categoria cadastrada ainda.';
    els.categoriesList.appendChild(p);
  }

  state.categories.forEach((cat, idx) => {
    const row = document.createElement('div');
    row.className = 'list-row';

    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = cat.name;
    const sub = document.createElement('div');
    sub.className = 'panel-sub';
    const count = state.products.filter((p) => p.categoryId === cat.id).length;
    sub.textContent = `${count} peça(s)`;
    info.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'compact-actions';

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'btn btn-outline btn-sm';
    upBtn.textContent = 'Subir';
    upBtn.disabled = idx === 0;
    upBtn.onclick = () => reorderCategory(cat.id, 'up');

    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'btn btn-outline btn-sm';
    downBtn.textContent = 'Descer';
    downBtn.disabled = idx === state.categories.length - 1;
    downBtn.onclick = () => reorderCategory(cat.id, 'down');

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger btn-sm';
    delBtn.textContent = 'Excluir';
    delBtn.onclick = () =>
      showConfirm(`Excluir a categoria "${cat.name}"?`, async () => {
        await apiFetch(`/api/admin/categories/${cat.id}`, { method: 'DELETE' });
        showToast('Categoria excluída.');
        await loadAllData();
      });

    actions.append(upBtn, downBtn, delBtn);
    row.append(info, actions);
    els.categoriesList.appendChild(row);
  });

  // Update category selects
  els.prodCategoryInput.innerHTML = '';
  state.categories.forEach((c) => {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = c.name;
    els.prodCategoryInput.appendChild(opt);
  });
}

function renderProductsByCategory() {
  els.productsByCategory.innerHTML = '';
  if (!state.categories.length) {
    const box = document.createElement('div');
    box.className = 'surface-box';
    box.textContent = 'Crie uma categoria na aba Categorias antes de cadastrar peças.';
    els.productsByCategory.appendChild(box);
    return;
  }

  state.categories.forEach((cat) => {
    const block = document.createElement('div');
    block.className = 'category-block';

    const head = document.createElement('div');
    head.className = 'category-block-head';
    const h4 = document.createElement('h4');
    h4.textContent = cat.name;
    const catItems = state.products.filter((p) => p.categoryId === cat.id);
    const countSpan = document.createElement('span');
    countSpan.textContent = `${catItems.length} peça(s)`;
    head.append(h4, countSpan);

    const rowsWrap = document.createElement('div');
    rowsWrap.className = 'product-rows';

    if (!catItems.length) {
      const empty = document.createElement('div');
      empty.className = 'product-row';
      empty.textContent = 'Nenhuma peça nesta categoria.';
      rowsWrap.appendChild(empty);
    }

    catItems.forEach((prod, idx) => {
      const row = document.createElement('div');
      row.className = 'product-row';

      if (prod.photos.length) {
        const link = document.createElement('a');
        link.href = `/api/admin/photos/${prod.photos[0].id}`;
        link.target = '_blank';
        link.rel = 'noopener';
        link.className = 'product-thumb-link';
        link.setAttribute('aria-label', `Abrir foto original de ${prod.name} em nova aba`);
        const img = document.createElement('img');
        img.src = `/api/admin/photos/${prod.photos[0].id}`;
        img.alt = prod.photos[0].altText;
        img.className = 'product-thumb';
        link.appendChild(img);
        row.appendChild(link);
      } else {
        const ph = document.createElement('div');
        ph.className = 'product-thumb-empty';
        ph.textContent = 'Sem foto';
        row.appendChild(ph);
      }

      const meta = document.createElement('div');
      meta.className = 'product-meta';
      const title = document.createElement('h5');
      title.textContent = prod.name;
      if (!prod.visible) {
        const hiddenBadge = document.createElement('span');
        hiddenBadge.className = 'badge-hidden';
        hiddenBadge.textContent = 'Oculta';
        title.appendChild(hiddenBadge);
      }
      const priceP = document.createElement('p');
      priceP.textContent = `${formatBRL(prod.priceCents)} • ${prod.weightGrams} g`;

      const sizesWrap = document.createElement('div');
      sizesWrap.className = 'size-badges';
      prod.sizes
        .filter((s) => s.enabled)
        .forEach((s) => {
          const chip = document.createElement('span');
          chip.className = `size-chip${s.inStock ? '' : ' is-out'}`;
          chip.textContent = s.label;
          sizesWrap.appendChild(chip);
        });

      meta.append(title, priceP, sizesWrap);
      row.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'compact-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-outline btn-sm';
      editBtn.textContent = 'Editar';
      editBtn.onclick = () => openProductModal(prod);

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn btn-outline btn-sm';
      toggleBtn.textContent = prod.visible ? 'Ocultar' : 'Exibir';
      toggleBtn.onclick = async () => {
        await apiFetch(`/api/admin/products/${prod.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ visible: !prod.visible })
        });
        showToast(prod.visible ? 'Peça ocultada do catálogo.' : 'Peça exibida no catálogo.');
        await loadAllData();
      };

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'btn btn-outline btn-sm';
      upBtn.textContent = 'Subir';
      upBtn.disabled = idx === 0;
      upBtn.onclick = () => reorderProduct(prod.id, 'up');

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'btn btn-outline btn-sm';
      downBtn.textContent = 'Descer';
      downBtn.disabled = idx === catItems.length - 1;
      downBtn.onclick = () => reorderProduct(prod.id, 'down');

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger btn-sm';
      delBtn.textContent = 'Excluir';
      delBtn.onclick = () =>
        showConfirm(`Excluir definitivamente a peça "${prod.name}"?`, async () => {
          await apiFetch(`/api/admin/products/${prod.id}`, { method: 'DELETE' });
          showToast('Peça excluída.');
          await loadAllData();
        });

      actions.append(editBtn, toggleBtn, upBtn, downBtn, delBtn);
      row.appendChild(actions);
      rowsWrap.appendChild(row);
    });

    block.append(head, rowsWrap);
    els.productsByCategory.appendChild(block);
  });
}

function renderPhotosWorkspace() {
  const currentSelected = els.photoProductSelect.value;
  els.photoProductSelect.innerHTML = '';
  state.products.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    els.photoProductSelect.appendChild(opt);
  });
  if (currentSelected && state.products.some((p) => p.id === currentSelected)) {
    els.photoProductSelect.value = currentSelected;
  }

  const selectedId = els.photoProductSelect.value;
  const prod = state.products.find((p) => p.id === selectedId);
  els.productPhotosGrid.innerHTML = '';
  if (!prod || !prod.photos.length) {
    const p = document.createElement('p');
    p.className = 'panel-sub';
    p.textContent = prod ? 'Nenhuma foto enviada para esta peça.' : 'Cadastre uma peça primeiro.';
    els.productPhotosGrid.appendChild(p);
    return;
  }

  prod.photos.forEach((ph, idx) => {
    const card = document.createElement('div');
    card.className = 'photo-card';

    const mediaLink = document.createElement('a');
    mediaLink.href = `/api/admin/photos/${ph.id}`;
    mediaLink.target = '_blank';
    mediaLink.rel = 'noopener';
    mediaLink.className = 'photo-card-media';
    mediaLink.setAttribute('aria-label', 'Abrir foto original em nova aba');

    const img = document.createElement('img');
    img.src = `/api/admin/photos/${ph.id}`;
    img.alt = ph.altText;
    mediaLink.appendChild(img);

    const body = document.createElement('div');
    body.className = 'photo-card-body';

    const info = document.createElement('div');
    info.className = 'photo-info';
    info.textContent = `${(ph.sizeBytes / 1024).toFixed(1)} KB • ${ph.width}×${ph.height} px`;

    const altP = document.createElement('div');
    altP.className = 'panel-sub';
    altP.textContent = ph.altText;

    const actions = document.createElement('div');
    actions.className = 'compact-actions';

    const up = document.createElement('button');
    up.type = 'button';
    up.className = 'btn btn-outline btn-sm';
    up.textContent = 'Subir';
    up.disabled = idx === 0;
    up.onclick = () => reorderPhoto(ph.id, 'up');

    const down = document.createElement('button');
    down.type = 'button';
    down.className = 'btn btn-outline btn-sm';
    down.textContent = 'Descer';
    down.disabled = idx === prod.photos.length - 1;
    down.onclick = () => reorderPhoto(ph.id, 'down');

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn btn-danger btn-sm';
    del.textContent = 'Excluir';
    del.onclick = () =>
      showConfirm('Excluir esta foto?', async () => {
        await apiFetch(`/api/admin/photos/${ph.id}`, { method: 'DELETE' });
        showToast('Foto excluída.');
        await loadAllData();
      });

    actions.append(up, down, del);
    body.append(info, altP, actions);
    card.append(mediaLink, body);
    els.productPhotosGrid.appendChild(card);
  });
}

function renderSizesEditor() {
  els.sizesEditor.innerHTML = '';
  state.editingSizes.forEach((sz, idx) => {
    const row = document.createElement('div');
    row.className = 'size-editor-row';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = `size-toggle-btn${sz.enabled ? ' is-on' : ''}`;
    toggleBtn.textContent = sz.label;
    toggleBtn.onclick = () => {
      state.editingSizes[idx].enabled = !state.editingSizes[idx].enabled;
      renderSizesEditor();
    };

    const stockBtn = document.createElement('button');
    stockBtn.type = 'button';
    stockBtn.className = `stock-toggle-btn${sz.inStock ? '' : ' is-out'}`;
    stockBtn.textContent = sz.inStock ? 'Em estoque' : 'Sem estoque';
    stockBtn.disabled = !sz.enabled;
    stockBtn.onclick = () => {
      state.editingSizes[idx].inStock = !state.editingSizes[idx].inStock;
      renderSizesEditor();
    };

    row.append(toggleBtn, stockBtn);
    els.sizesEditor.appendChild(row);
  });
}

function openProductModal(prod = null) {
  if (!state.categories.length) {
    showToast('Crie uma categoria primeiro.');
    return;
  }
  els.prodIdInput.value = prod ? prod.id : '';
  els.productModalTitle.textContent = prod ? 'Editar peça' : 'Nova peça';
  els.prodNameInput.value = prod ? prod.name : '';
  els.prodCategoryInput.value = prod ? prod.categoryId : state.categories[0].id;
  els.prodDescInput.value = prod ? prod.description : '';
  els.prodPriceInput.value = prod ? (prod.priceCents / 100).toFixed(2).replace('.', ',') : '';
  els.prodWeightInput.value = prod ? prod.weightGrams : 300;
  els.prodMaxQtyInput.value = prod ? prod.maxQty : state.settings.maxItemQty || 10;
  els.prodLengthInput.value = prod ? prod.lengthCm : 25;
  els.prodWidthInput.value = prod ? prod.widthCm : 20;
  els.prodHeightInput.value = prod ? prod.heightCm : 5;
  els.prodVisibleInput.checked = prod ? prod.visible : true;

  const existingMap = new Map((prod?.sizes || []).map((s) => [s.label, s]));
  const labels = [...new Set([...DEFAULT_SIZES, ...existingMap.keys()])];
  state.editingSizes = labels.map((label) => {
    const found = existingMap.get(label);
    return found
      ? { label, enabled: found.enabled, inStock: found.inStock }
      : { label, enabled: ['P', 'M', 'G'].includes(label), inStock: true };
  });

  renderSizesEditor();
  els.productModal.hidden = false;
}

async function reorderCategory(id, direction) {
  await apiFetch(`/api/admin/categories/${id}`, {
    method: 'POST',
    body: JSON.stringify({ direction })
  });
  await loadAllData();
}

async function reorderProduct(id, direction) {
  await apiFetch(`/api/admin/products/${id}`, {
    method: 'POST',
    body: JSON.stringify({ direction })
  });
  await loadAllData();
}

async function reorderPhoto(id, direction) {
  await apiFetch(`/api/admin/photos/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ direction })
  });
  await loadAllData();
}

async function loadAudit() {
  const data = await apiFetch('/api/admin/audit');
  els.auditTableBody.innerHTML = '';
  data.logs.forEach((log) => {
    const tr = document.createElement('tr');
    const tdDate = document.createElement('td');
    tdDate.textContent = new Date(log.created_at).toLocaleString('pt-BR');
    const tdActor = document.createElement('td');
    tdActor.textContent = log.actor_email;
    const tdAction = document.createElement('td');
    tdAction.textContent = log.action;
    const tdSummary = document.createElement('td');
    tdSummary.textContent = log.summary;
    tr.append(tdDate, tdActor, tdAction, tdSummary);
    els.auditTableBody.appendChild(tr);
  });
}

async function loadAllData() {
  const [prodData, settingsData] = await Promise.all([
    apiFetch('/api/admin/products'),
    apiFetch('/api/admin/settings')
  ]);
  state.categories = prodData.categories;
  state.products = prodData.products;
  state.settings = settingsData;

  els.originCepInput.value = settingsData.originCep.replace(/^(\d{5})(\d{3})$/, '$1-$2');
  els.shippingEnabledInput.checked = settingsData.shippingEnabled;
  els.maxItemQtyInput.value = settingsData.maxItemQty;

  renderCategories();
  renderProductsByCategory();
  renderPhotosWorkspace();
}

async function bootstrap() {
  try {
    const res = await fetch('/api/auth/session', { credentials: 'same-origin' });
    const data = await res.json();
    state.turnstileSiteKey = data.turnstileSiteKey || null;
    if (!res.ok || !data.authenticated) {
      els.loginView.hidden = false;
      els.appShell.hidden = true;
      renderTurnstileIfNeeded();
      return;
    }
    state.csrfToken = data.csrfToken;
    state.email = data.user.email;
    els.sessionUser.textContent = state.email;
    els.loginView.hidden = true;
    els.appShell.hidden = false;
    await loadAllData();
  } catch {
    els.loginView.hidden = false;
    els.appShell.hidden = true;
  }
}

if (els.togglePasswordBtn) {
  els.togglePasswordBtn.addEventListener('click', () => {
    const show = els.loginPassword.type === 'password';
    els.loginPassword.type = show ? 'text' : 'password';
    els.togglePasswordBtn.textContent = show ? 'Ocultar' : 'Mostrar';
    els.togglePasswordBtn.setAttribute('aria-pressed', show ? 'true' : 'false');
  });
}

els.loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (els.loginSubmit.disabled) return;
  els.loginError.hidden = true;
  els.loginSubmit.disabled = true;
  els.loginSubmit.textContent = 'Entrando...';

  let loggedIn = false;
  try {
    const data = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: els.loginEmail.value.trim(),
        password: els.loginPassword.value,
        turnstileToken: state.turnstileToken || undefined
      })
    });
    loggedIn = true;
    state.csrfToken = data.csrfToken;
    state.email = data.user.email;
    els.sessionUser.textContent = state.email;
    els.loginPassword.value = '';
    els.loginPassword.type = 'password';
    if (els.togglePasswordBtn) {
      els.togglePasswordBtn.textContent = 'Mostrar';
      els.togglePasswordBtn.setAttribute('aria-pressed', 'false');
    }
    els.loginView.hidden = true;
    els.appShell.hidden = false;
  } catch (err) {
    els.loginError.textContent = err.message || 'Falha ao tentar entrar.';
    els.loginError.hidden = false;
    els.loginError.scrollIntoView({ block: 'nearest' });
    if (window.turnstile && state.turnstileSiteKey) {
      window.turnstile.reset();
      state.turnstileToken = '';
    }
  } finally {
    els.loginSubmit.disabled = false;
    els.loginSubmit.textContent = 'Entrar no painel';
  }

  if (loggedIn) {
    try {
      await loadAllData();
    } catch (err) {
      showToast(err.message || 'Erro ao carregar dados do painel.');
    }
  }
});

els.logoutBtn.addEventListener('click', async () => {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } finally {
    state.csrfToken = '';
    els.appShell.hidden = true;
    els.loginView.hidden = false;
  }
});

els.sidebarNav.addEventListener('click', (e) => {
  const btn = e.target.closest('.nav-item');
  if (btn) switchTab(btn.dataset.tab);
});

els.openSidebarBtn.addEventListener('click', () => setSidebarOpen(true));
els.closeSidebarBtn.addEventListener('click', () => setSidebarOpen(false));
els.sidebarBackdrop.addEventListener('click', () => setSidebarOpen(false));

els.categoryForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = els.categoryNameInput.value.trim();
  if (!name) return;
  try {
    await apiFetch('/api/admin/categories', {
      method: 'POST',
      body: JSON.stringify({ name })
    });
    els.categoryNameInput.value = '';
    showToast('Categoria adicionada.');
    await loadAllData();
  } catch (err) {
    showToast(err.message);
  }
});

els.newProductBtn.addEventListener('click', () => openProductModal(null));
els.closeProductModalBtn.addEventListener('click', () => { els.productModal.hidden = true; });
els.cancelProductModalBtn.addEventListener('click', () => { els.productModal.hidden = true; });

els.addCustomSizeBtn.addEventListener('click', () => {
  const label = els.customSizeInput.value.trim().toUpperCase();
  if (!label) return;
  if (!state.editingSizes.some((s) => s.label === label)) {
    state.editingSizes.push({ label, enabled: true, inStock: true });
    renderSizesEditor();
  }
  els.customSizeInput.value = '';
});

els.productForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const priceCents = parsePriceToCents(els.prodPriceInput.value);
  if (!priceCents) {
    showToast('Informe um preço válido.');
    return;
  }
  const activeSizes = state.editingSizes.filter((s) => s.enabled);
  if (!activeSizes.length) {
    showToast('Ative pelo menos um tamanho.');
    return;
  }
  const payload = {
    name: els.prodNameInput.value.trim(),
    categoryId: els.prodCategoryInput.value,
    description: els.prodDescInput.value.trim(),
    priceCents,
    weightGrams: Number(els.prodWeightInput.value),
    lengthCm: Number(els.prodLengthInput.value),
    widthCm: Number(els.prodWidthInput.value),
    heightCm: Number(els.prodHeightInput.value),
    maxQty: Number(els.prodMaxQtyInput.value),
    visible: els.prodVisibleInput.checked,
    sizes: state.editingSizes
  };

  try {
    const id = els.prodIdInput.value;
    if (id) {
      await apiFetch(`/api/admin/products/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      showToast('Peça atualizada.');
    } else {
      await apiFetch('/api/admin/products', { method: 'POST', body: JSON.stringify(payload) });
      showToast('Peça criada.');
    }
    els.productModal.hidden = true;
    await loadAllData();
  } catch (err) {
    showToast(err.message);
  }
});

els.photoProductSelect.addEventListener('change', renderPhotosWorkspace);

els.photoUploadForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.photoUploadFeedback.hidden = true;
  const file = els.photoFileInput.files[0];
  const productId = els.photoProductSelect.value;
  const altText = els.photoAltInput.value.trim();

  if (!productId || !file || !altText) {
    showToast('Preencha a peça, a foto e o texto alternativo.');
    return;
  }

  els.photoUploadBtn.disabled = true;
  els.photoUploadBtn.textContent = 'Convertendo foto...';

  try {
    const processed = await processarImagemParaEnvio(file);
    const form = new FormData();
    form.append('productId', productId);
    form.append('altText', altText);
    form.append(
      'file',
      new File([processed.blob], processed.fileName, { type: processed.blob.type }),
      processed.fileName
    );

    const result = await apiFetch('/api/admin/photos', { method: 'POST', body: form });
    els.photoUploadFeedback.className = 'form-alert is-ok';
    els.photoUploadFeedback.textContent = `${result.photo.width} × ${result.photo.height} · ${result.photo.sizeKb} KB · ${result.photo.ext || processed.ext}`;
    els.photoUploadFeedback.hidden = false;
    els.photoFileInput.value = '';
    els.photoAltInput.value = '';
    await loadAllData();
  } catch (err) {
    els.photoUploadFeedback.className = 'form-alert is-error';
    if (err.data?.error === 'formato_nao_suportado') {
      const detected = err.data.detectado || 'desconhecido';
      els.photoUploadFeedback.textContent = `Formato não suportado (${detected}): nada de imagem detectado no arquivo. Envie JPG, PNG ou WebP.`;
    } else {
      els.photoUploadFeedback.textContent = err.message;
    }
    els.photoUploadFeedback.hidden = false;
  } finally {
    els.photoUploadBtn.disabled = false;
    els.photoUploadBtn.textContent = 'Converter e enviar foto';
  }
});

els.settingsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        originCep: els.originCepInput.value.trim(),
        shippingEnabled: els.shippingEnabledInput.checked,
        maxItemQty: Number(els.maxItemQtyInput.value)
      })
    });
    showToast('Configurações de frete salvas.');
  } catch (err) {
    showToast(err.message);
  }
});

els.downloadBackupBtn.addEventListener('click', () => {
  window.location.href = '/api/admin/backups';
});

els.restoreBackupForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const file = els.restoreFileInput.files[0];
  if (!file) return;
  showConfirm('Restaurar backup substituirá categorias, peças e fotos atuais. Continuar?', async () => {
    const text = await file.text();
    const json = JSON.parse(text);
    await apiFetch('/api/admin/backups/restore', {
      method: 'POST',
      body: JSON.stringify(json)
    });
    els.restoreFileInput.value = '';
    showToast('Backup restaurado com sucesso.');
    await loadAllData();
  });
});

els.refreshAuditBtn.addEventListener('click', loadAudit);

els.confirmCancelBtn.addEventListener('click', () => {
  els.confirmModal.hidden = true;
  state.pendingConfirm = null;
});

els.confirmOkBtn.addEventListener('click', async () => {
  const fn = state.pendingConfirm;
  els.confirmModal.hidden = true;
  state.pendingConfirm = null;
  if (fn) {
    try {
      await fn();
    } catch (err) {
      showToast(err.message);
    }
  }
});

els.openPasswordModalBtn.addEventListener('click', () => { els.passwordModal.hidden = false; });
els.closePasswordModalBtn.addEventListener('click', () => { els.passwordModal.hidden = true; });
els.cancelPasswordModalBtn.addEventListener('click', () => { els.passwordModal.hidden = true; });

els.passwordForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify({
        currentPassword: els.currentPasswordInput.value,
        newPassword: els.newPasswordInput.value
      })
    });
    els.currentPasswordInput.value = '';
    els.newPasswordInput.value = '';
    els.passwordModal.hidden = true;
    showToast('Senha atualizada com segurança.');
  } catch (err) {
    showToast(err.message);
  }
});

bootstrap();
