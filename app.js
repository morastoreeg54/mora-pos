'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const S = { view: 'pos', products: [], categories: [], sales: [], settings: {}, cart: [], q: '', cat: '', saleId: null, discount: '', paid: '' };

const toastEl = $('#toast'); // نحتفظ به لأن محتوى النافذة يُستبدل
function toast(msg, err) {
  const t = toastEl, d = $('#dlg');
  (d.open ? d : document.body).append(t);
  t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(t._h); t._h = setTimeout(() => t.className = '', err ? 5000 : 2500);
}
const safe = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message || 'حدث خطأ', true); } };

async function load() {
  const [products, categories, sales, settings] = await Promise.all(['products', 'categories', 'sales', 'settings'].map(DB.all));
  Object.assign(S, { products, categories, sales: sales.sort((a, b) => b.number - a.number), settings: Object.fromEntries(settings.map(s => [s.key, s.value])) });
  S.cart = S.cart.filter(l => products.some(p => p.id === l.productId));
  const logo = $('#logo'); logo.hidden = !S.settings.logo; if (S.settings.logo) logo.src = S.settings.logo;
}
const refresh = async () => { await load(); render(); };
const channel = 'BroadcastChannel' in self ? new BroadcastChannel('mora-pos') : null;
async function changed() { channel?.postMessage(1); await refresh(); }

const catName = id => S.categories.find(c => c.id === id)?.name ?? 'بدون تصنيف';
const thumb = p => p.image ? `<img class="thumb" src="${p.image}" alt="">` : `<span class="thumb">◆</span>`;
const filtered = () => {
  const q = Core.digits(S.q).toLowerCase();
  return S.products.filter(p => (!S.cat || p.categoryId === S.cat) && (!q || p.name.toLowerCase().includes(q) || p.barcode.includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
};
const filterBar = (extra = '') => `<div class="bar"><input id="q" type="search" placeholder="ابحث بالاسم أو امسح الباركود" value="${esc(S.q)}">
  <select id="cat" aria-label="التصنيف"><option value="">كل التصنيفات</option>${S.categories.map(c => `<option value="${esc(c.id)}" ${S.cat === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>${extra}</div>`;

const views = {
  pos: () => `<div class="pos"><section>${filterBar('BarcodeDetector' in self ? '<button data-act="scan">مسح بالكاميرا</button>' : '')}<div id="list"></div></section><aside class="panel cart" id="cart"></aside></div><button class="primary fab" id="fab" data-act="gocart"></button>`,
  products: () => `<h1>المنتجات والمخزون</h1>${filterBar('<button class="primary" data-act="edit">إضافة منتج</button>')}<div class="panel" id="list"></div>`,
  categories: () => `<h1>التصنيفات</h1><form class="bar" id="catForm"><input name="name" placeholder="اسم تصنيف جديد" required><button class="primary">إضافة</button></form>
    <div class="panel">${S.categories.map(c => `<div class="row"><span class="grow">${esc(c.name)} <span class="mute">(${S.products.filter(p => p.categoryId === c.id).length})</span></span><button data-act="renameCat" data-id="${esc(c.id)}">تعديل</button><button class="danger" data-act="delCat" data-id="${esc(c.id)}">حذف</button></div>`).join('') || 'لا توجد تصنيفات بعد'}</div>`,
  sales: () => {
    const today = new Date().toDateString(), list = S.sales.filter(s => !s.voidedAt && new Date(s.date).toDateString() === today);
    const sum = f => list.reduce((a, s) => a + f(s), 0);
    const profit = sum(s => s.total - s.items.reduce((a, i) => a + i.cost * i.qty, 0));
    return `<h1>الفواتير</h1><div class="stats">${[['فواتير اليوم', list.length], ['مبيعات اليوم', Core.fmt(sum(s => s.total))], ['ربح اليوم', `<bdi dir="ltr">${(profit < 0 ? '-' : '') + Core.fmt(Math.abs(profit))}</bdi>`]]
      .map(([a, b]) => `<div class="panel"><div class="mute">${a}</div><div class="total">${b}</div></div>`).join('')}</div>
      <div class="panel">${S.sales.slice(0, 200).map(s => `<div class="row"><span class="grow">فاتورة ${s.number} ${s.voidedAt ? '<span class="low">(ملغاة)</span>' : ''}<br><span class="mute">${new Date(s.date).toLocaleString('ar-EG')}</span></span><span class="price">${Core.fmt(s.total)}</span><button data-act="show" data-id="${esc(s.id)}">عرض</button></div>`).join('') || 'لا توجد مبيعات بعد'}</div>`;
  },
  backup: () => `<h1>النسخ الاحتياطي والإعدادات</h1>
    <div class="panel"><p>بياناتك محفوظة على هذا الجهاز فقط. احفظ نسخة بعد كل يوم عمل، وضعها في مكان آخر (فلاشة أو بريدك).</p>
    <p class="mute">آخر نسخة: ${S.settings.lastBackup ? new Date(S.settings.lastBackup).toLocaleString('ar-EG') : 'لم تُحفظ أي نسخة'}</p>
    <p class="mute" id="persist"></p>
    <div class="bar" style="margin-top:12px"><button class="primary" data-act="backup">تنزيل نسخة احتياطية</button></div>
    <label>استعادة نسخة (تستبدل كل البيانات الحالية)<input type="file" id="restore" accept=".json,application/json"></label></div>
    <div class="panel" style="margin-top:14px"><label>لوجو المتجر<input type="file" id="logoFile" accept="image/png,image/jpeg,image/webp"></label></div>`
};

function render() {
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.view === S.view));
  $('#view').innerHTML = views[S.view]();
  renderList(); renderCart();
  if (S.view === 'backup') navigator.storage?.persisted?.().then(ok => {
    const el = $('#persist'); if (el) el.textContent = ok ? 'التخزين الدائم مفعّل' : 'تنبيه: المتصفح لم يمنح تخزيناً دائماً، فالنسخ الاحتياطي ضروري';
  });
}
function renderList() {
  const el = $('#list'); if (!el) return;
  const list = filtered();
  if (!list.length) { el.innerHTML = '<p class="mute">لا توجد منتجات مطابقة</p>'; return; }
  if (S.view === 'pos') {
    el.className = 'grid';
    el.innerHTML = list.map(p => `<button class="item" data-act="add" data-id="${esc(p.id)}" ${p.stock ? '' : 'disabled'}>${thumb(p)}<span>${esc(p.name)}</span><span class="price">${Core.fmt(p.price)}</span><span class="mute ${p.stock <= 3 ? 'low' : ''}">المتاح: ${p.stock}</span></button>`).join('');
  } else el.innerHTML = list.map(p => `<div class="row">${thumb(p)}<span class="grow">${esc(p.name)}<br><span class="mute">${esc(catName(p.categoryId))} · ${esc(p.barcode)}<br>شراء ${Core.fmt(p.cost)} · بيع ${Core.fmt(p.price)} · <span class="${p.stock <= 3 ? 'low' : ''}">مخزون ${p.stock}</span></span></span><button data-act="edit" data-id="${esc(p.id)}">تعديل</button><button class="danger" data-act="delete" data-id="${esc(p.id)}">حذف</button></div>`).join('');
}

const optMoney = v => Core.digits(v) ? Core.money(v) : 0;
function totals() {
  const lines = S.cart.map(l => ({ ...l, p: S.products.find(p => p.id === l.productId) }));
  const subtotal = lines.reduce((a, l) => a + l.price * l.qty, 0);
  return { lines, subtotal };
}
function renderCart() {
  const el = $('#cart'); if (!el) return;
  const { lines, subtotal } = totals();
  el.innerHTML = `<h1>السلة</h1>${lines.map((l, i) => `<div class="row"><span class="grow">${esc(l.p.name)}<br><span class="price">${Core.fmt(l.price * l.qty)}</span></span><span class="qty"><button data-act="dec" data-i="${i}" aria-label="إنقاص">−</button>${l.qty}<button data-act="inc" data-i="${i}" aria-label="زيادة">+</button></span></div>`).join('') || '<p class="mute">اختر منتجاً للبدء</p>'}
    <label>الخصم (ج.م)<input id="discount" inputmode="decimal" value="${esc(S.discount)}"></label>
    <label>المدفوع (ج.م) — اتركه فارغاً لو المبلغ بالضبط<input id="paid" inputmode="decimal" value="${esc(S.paid)}"></label>
    <div id="sum"></div><button class="primary" data-act="checkout" style="width:100%" ${lines.length ? '' : 'disabled'}>إتمام البيع</button>`;
  renderSum();
  const fab = $('#fab'); fab.hidden = !lines.length; fab.textContent = `السلة (${lines.reduce((a, l) => a + l.qty, 0)}) — ${Core.fmt(subtotal)}`;
}
function renderSum() {
  let html;
  try {
    const total = totals().subtotal - optMoney(S.discount);
    const change = Core.digits(S.paid) ? optMoney(S.paid) - total : 0;
    html = total < 0 ? '<p class="low">الخصم أكبر من الإجمالي</p>' : `<div class="row"><span>المطلوب</span><span class="total">${Core.fmt(total)}</span></div><div class="row"><span>${change < 0 ? 'ناقص' : 'الباقي'}</span><span class="${change < 0 ? 'low' : ''}">${Core.fmt(Math.abs(change))}</span></div>`;
  } catch (e) { html = `<p class="low">${esc(e.message)}</p>`; }
  $('#sum').innerHTML = html;
}
function addToCart(id) {
  const p = S.products.find(p => p.id === id); if (!p) return;
  const line = S.cart.find(l => l.productId === id);
  if ((line?.qty ?? 0) >= p.stock) return toast('لا يوجد مخزون كافٍ', true);
  if (line) line.qty++; else S.cart.push({ productId: id, qty: 1, price: p.price });
  S.saleId ??= DB.uid(); renderCart(); toast('أضيف: ' + p.name);
}
function byBarcode(code) {
  const p = S.products.find(p => p.barcode === Core.barcode(code));
  if (p) addToCart(p.id); else toast('باركود غير مسجل', true);
  return p;
}

function modal(html) { const d = $('#dlg'); d.innerHTML = html; if (!d.open) d.showModal(); return d; }

/* تصغير الصور قبل الحفظ */
async function shrink(file, max = 700) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('تعذر قراءة الصورة. استخدم JPG أو PNG أو WebP'); }
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  const url = c.toDataURL('image/webp', .82);
  return url.startsWith('data:image/webp') ? url : c.toDataURL('image/png');
}
function newBarcode() {
  let code;
  do code = '20' + String(crypto.getRandomValues(new Uint32Array(1))[0]).padStart(10, '0'); while (S.products.some(p => p.barcode === code));
  return code;
}
function productForm(id) {
  const p = S.products.find(p => p.id === id);
  const val = k => p ? (k === 'cost' || k === 'price' ? (p[k] / 100).toFixed(2) : p[k]) : '';
  const field = (k, label, mode = 'text') => `<label>${label}<input name="${k}" inputmode="${mode}" value="${esc(val(k))}" required></label>`;
  const d = modal(`<form id="pf"><h1>${p ? 'تعديل منتج' : 'منتج جديد'}</h1>${field('name', 'اسم المنتج')}${field('barcode', 'الباركود')}
    <button type="button" id="gen">توليد باركود</button>
    <label>التصنيف<select name="categoryId"><option value="">بدون تصنيف</option>${S.categories.map(c => `<option value="${esc(c.id)}" ${p?.categoryId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    <div class="two">${field('cost', 'سعر الشراء', 'decimal')}${field('price', 'سعر البيع', 'decimal')}</div>${field('stock', 'الكمية في المخزون', 'numeric')}
    <label>صورة المنتج<input type="file" id="img" accept="image/*"></label>
    <div class="bar" style="margin-top:14px"><button class="primary">حفظ</button><button type="button" data-act="close">إلغاء</button>${p?.image ? '<button type="button" class="danger" id="noimg">حذف الصورة</button>' : ''}</div></form>`);
  let image = p?.image ?? '', pending = Promise.resolve();
  $('#gen', d).onclick = () => $('[name=barcode]', d).value = newBarcode();
  if ($('#noimg', d)) $('#noimg', d).onclick = e => { image = ''; e.target.remove(); };
  $('#img', d).onchange = e => { const f = e.target.files[0]; if (f) pending = shrink(f).then(u => { image = u; }).catch(err => toast(err.message, true)); };
  $('#pf', d).onsubmit = safe(async e => {
    e.preventDefault();
    const btn = e.submitter; if (btn) btn.disabled = true;
    try {
      await pending;
      await DB.saveProduct({ ...Object.fromEntries(new FormData(e.target)), id: p?.id, rev: p?.rev, image });
      d.close(); await changed(); toast('تم الحفظ');
    } finally { if (btn) btn.disabled = false; }
  });
}
function showSale(id) {
  const s = S.sales.find(s => s.id === id);
  modal(`<h1>فاتورة ${s.number}${s.voidedAt ? ' (ملغاة)' : ''}</h1>${s.items.map(i => `<div class="row"><span class="grow">${esc(i.name)} × ${i.qty}</span><span>${Core.fmt(i.price * i.qty)}</span></div>`).join('')}
    <div class="row"><span>الخصم</span><span>${Core.fmt(s.discount)}</span></div><div class="row"><span>الإجمالي</span><span class="total">${Core.fmt(s.total)}</span></div>
    <div class="row"><span>المدفوع / الباقي</span><span>${Core.fmt(s.paid)} / ${Core.fmt(s.paid - s.total)}</span></div>
    <div class="bar" style="margin-top:14px"><button class="primary" data-act="print" data-id="${esc(s.id)}">طباعة</button><button data-act="close">إغلاق</button>${s.voidedAt ? '' : `<button class="danger" data-act="void" data-id="${esc(s.id)}">إلغاء الفاتورة</button>`}</div>`);
}
function printSale(id) {
  const s = S.sales.find(s => s.id === id);
  $('#receipt').innerHTML = `${S.settings.logo ? `<img src="${S.settings.logo}" alt="">` : ''}<h2>MORA STORE</h2><p>فاتورة ${s.number}${s.voidedAt ? ' (ملغاة)' : ''}<br>${new Date(s.date).toLocaleString('ar-EG')}</p>
    <table>${s.items.map(i => `<tr><td>${esc(i.name)} × ${i.qty}</td><td>${Core.fmt(i.price * i.qty)}</td></tr>`).join('')}<tr><td>الخصم</td><td>${Core.fmt(s.discount)}</td></tr><tr><td><b>الإجمالي</b></td><td><b>${Core.fmt(s.total)}</b></td></tr><tr><td>المدفوع</td><td>${Core.fmt(s.paid)}</td></tr><tr><td>الباقي</td><td>${Core.fmt(s.paid - s.total)}</td></tr></table><p>شكراً لزيارتكم</p>`;
  window.print();
}
async function scan() {
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); }
  catch { throw new Error('تعذر فتح الكاميرا. تأكد من السماح بها'); }
  const d = modal('<h1>وجّه الكاميرا إلى الباركود</h1><video autoplay playsinline muted></video><button data-act="close">إغلاق</button>');
  const video = $('video', d); video.srcObject = stream;
  d.addEventListener('close', () => stream.getTracks().forEach(t => t.stop()), { once: true });
  const detector = new BarcodeDetector();
  (async function tick() {
    if (!d.open || !video.isConnected) return;
    const [hit] = await detector.detect(video).catch(() => []);
    if (hit) { d.close(); byBarcode(hit.rawValue); } else setTimeout(tick, 200);
  })();
}
function download(name, text) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

let busy = false;
const actions = {
  close: () => $('#dlg').close(),
  add: b => addToCart(b.dataset.id),
  inc: b => addToCart(S.cart[b.dataset.i].productId),
  dec: b => { const l = S.cart[b.dataset.i]; if (!--l.qty) S.cart.splice(b.dataset.i, 1); if (!S.cart.length) S.saleId = null; renderCart(); },
  gocart: () => $('#cart').scrollIntoView({ behavior: 'smooth' }),
  scan,
  edit: b => productForm(b.dataset.id),
  delete: async b => {
    const p = S.products.find(p => p.id === b.dataset.id);
    if (!confirm(`حذف "${p.name}"؟ لا يمكن التراجع (الفواتير القديمة تبقى)`)) return;
    await DB.deleteProduct(p.id); await changed();
  },
  renameCat: async b => {
    const c = S.categories.find(c => c.id === b.dataset.id), name = prompt('الاسم الجديد', c.name);
    if (name !== null) { await DB.saveCategory({ id: c.id, name }); await changed(); }
  },
  delCat: async b => { if (confirm('حذف التصنيف؟ المنتجات تبقى بدون تصنيف')) { await DB.deleteCategory(b.dataset.id); S.cat = ''; await changed(); } },
  checkout: async () => {
    const { lines, subtotal } = totals(), discount = optMoney(S.discount);
    const sale = await DB.checkout({ saleId: S.saleId, lines: lines.map(({ productId, qty, price }) => ({ productId, qty, price })),
      discount, paid: Core.digits(S.paid) ? optMoney(S.paid) : subtotal - discount });
    Object.assign(S, { cart: [], saleId: null, discount: '', paid: '' });
    await changed(); showSale(sale.id);
  },
  show: b => showSale(b.dataset.id),
  print: b => printSale(b.dataset.id),
  void: async b => {
    if (!confirm('إلغاء الفاتورة وإرجاع الكميات للمخزون؟')) return;
    const missing = await DB.voidSale(b.dataset.id);
    $('#dlg').close(); await changed();
    toast(missing.length ? 'أُلغيت، لكن هذه المنتجات محذوفة ولم يرجع مخزونها: ' + missing.join('، ') : 'أُلغيت الفاتورة', missing.length > 0);
  },
  backup: async () => {
    download(`mora-backup-${stamp()}.json`, await DB.exportBackup());
    await DB.setSetting('lastBackup', new Date().toISOString()); await changed(); toast('تم تنزيل النسخة. تأكد من وجود الملف');
  }
};

document.addEventListener('click', safe(async e => {
  const nav = e.target.closest('[data-view]');
  if (nav) { S.view = nav.dataset.view; S.q = ''; S.cat = ''; return render(); }
  const b = e.target.closest('[data-act]');
  if (!b || busy) return;
  busy = true;
  try { await actions[b.dataset.act](b); } finally { busy = false; }
}));
document.addEventListener('input', e => {
  const { id, value } = e.target;
  if (id === 'q') { S.q = value; renderList(); }
  if (id === 'discount' || id === 'paid') { S[id] = value; renderSum(); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.id === 'q' && S.view === 'pos' && S.q.trim()) {
    e.preventDefault(); byBarcode(S.q); S.q = e.target.value = ''; renderList();
  }
});
document.addEventListener('change', safe(async e => {
  const el = e.target;
  if (el.id === 'cat') { S.cat = el.value; renderList(); }
  if (el.id === 'logoFile' && el.files[0]) { await DB.setSetting('logo', await shrink(el.files[0], 300)); await changed(); }
  if (el.id === 'restore' && el.files[0]) {
    try {
      const text = await el.files[0].text(), f = await DB.readBackup(text);
      if (!confirm(`النسخة بتاريخ ${new Date(f.createdAt).toLocaleString('ar-EG')}\nفيها ${f.data.products.length} منتج و${f.data.sales.length} فاتورة.\nسيتم استبدال كل البيانات الحالية، وستُنزّل نسخة منها أولاً. متابعة؟`)) return;
      download(`mora-before-restore-${stamp()}.json`, await DB.exportBackup());
      await DB.restoreBackup(text);
      Object.assign(S, { cart: [], saleId: null }); await changed(); toast('تمت الاستعادة');
    } finally { el.value = ''; }
  }
}));
document.addEventListener('submit', safe(async e => {
  if (e.target.id !== 'catForm') return;
  e.preventDefault();
  await DB.saveCategory({ name: new FormData(e.target).get('name') }); await changed();
}));
if (channel) channel.onmessage = safe(async () => { await load(); if (!$('#dlg').open) render(); });

safe(async () => {
  await DB.open(); await refresh();
  navigator.storage?.persist?.();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js');
})();
