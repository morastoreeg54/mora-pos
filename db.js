'use strict';
const DB = (() => {
  const NAME = 'mora-pos', STORES = ['products', 'categories', 'sales', 'settings'];
  let db;
  const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const uid = () => crypto.randomUUID();
  const fail = m => { throw new Error(m); };

  function open() {
    return new Promise((ok, no) => {
      const r = indexedDB.open(NAME, 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('products', { keyPath: 'id' }).createIndex('barcode', 'barcode', { unique: true });
        d.createObjectStore('categories', { keyPath: 'id' });
        d.createObjectStore('sales', { keyPath: 'id' });
        d.createObjectStore('settings', { keyPath: 'key' });
      };
      r.onsuccess = () => { db = r.result; db.onversionchange = () => db.close(); ok(); };
      r.onerror = () => no(r.error);
    });
  }
  /* كل عملية داخل معاملة واحدة: تنجح كلها أو تُلغى كلها */
  async function tx(names, mode, fn) {
    const t = db.transaction(names, mode, { durability: 'strict' });
    const done = new Promise((ok, no) => { t.oncomplete = ok; t.onabort = () => no(t.error || new Error('أُلغيت العملية')); });
    done.catch(() => {});
    let out;
    try { out = await fn(n => t.objectStore(n)); }
    catch (e) { try { t.abort(); } catch {} throw e; }
    await done;
    return out;
  }
  const all = s => tx([s], 'readonly', st => req(st(s).getAll()));

  function saveProduct(input) {
    const name = String(input.name ?? '').trim(), code = Core.barcode(input.barcode);
    if (!name) return Promise.reject(new Error('اسم المنتج مطلوب'));
    if (!code) return Promise.reject(new Error('الباركود مطلوب'));
    return tx(['products'], 'readwrite', async st => {
      const s = st('products');
      const old = input.id ? await req(s.get(input.id)) : null;
      if (input.id && !old) fail('المنتج لم يعد موجوداً');
      if (old && old.rev !== input.rev) fail('تغيّر المنتج (بيع أو تعديل) بعد فتحه. أغلق النافذة وافتحه من جديد');
      const other = await req(s.index('barcode').get(code));
      if (other && other.id !== input.id) fail(`الباركود مستخدم للمنتج: ${other.name}`);
      const p = { id: old?.id ?? uid(), name, barcode: code, categoryId: input.categoryId || '',
        cost: Core.money(input.cost, 'سعر الشراء'), price: Core.money(input.price, 'سعر البيع'),
        stock: Core.count(input.stock), image: input.image || '', rev: (old?.rev ?? 0) + 1 };
      await req(s.put(p));
      return p;
    });
  }
  const deleteProduct = id => tx(['products'], 'readwrite', st => req(st('products').delete(id)));

  function saveCategory({ id, name }) {
    name = String(name ?? '').trim();
    if (!name) return Promise.reject(new Error('اسم التصنيف مطلوب'));
    return tx(['categories'], 'readwrite', async st => {
      const list = await req(st('categories').getAll());
      if (list.some(c => c.id !== id && c.name === name)) fail('التصنيف موجود بالفعل');
      const c = { id: id || uid(), name };
      await req(st('categories').put(c));
      return c;
    });
  }
  const deleteCategory = id => tx(['categories', 'products'], 'readwrite', async st => {
    for (const p of await req(st('products').getAll()))
      if (p.categoryId === id) await req(st('products').put({ ...p, categoryId: '', rev: p.rev + 1 }));
    await req(st('categories').delete(id));
  });

  /* lines: [{productId, qty, price}] ؛ saleId يمنع تسجيل نفس البيع مرتين */
  const checkout = ({ saleId, lines, discount = 0, paid }) => tx(['products', 'sales', 'settings'], 'readwrite', async st => {
    if (!lines?.length) fail('السلة فارغة');
    if (await req(st('sales').get(saleId))) fail('هذه الفاتورة مسجلة بالفعل');
    const items = [];
    for (const l of lines) {
      const p = await req(st('products').get(l.productId));
      if (!p) fail('منتج في السلة لم يعد موجوداً');
      if (!Number.isInteger(l.qty) || l.qty < 1) fail('كمية غير صحيحة');
      if (l.qty > p.stock) fail(`المخزون لا يكفي: ${p.name} (المتاح ${p.stock})`);
      if (l.price !== p.price) fail(`تغيّر سعر ${p.name}. احذفه من السلة وأضفه من جديد`);
      items.push({ productId: p.id, name: p.name, barcode: p.barcode, price: p.price, cost: p.cost, qty: l.qty });
      await req(st('products').put({ ...p, stock: p.stock - l.qty, rev: p.rev + 1 }));
    }
    const subtotal = items.reduce((a, i) => a + i.price * i.qty, 0);
    if (!Number.isInteger(discount) || discount < 0 || discount > subtotal) fail('الخصم أكبر من الإجمالي أو غير صحيح');
    const total = subtotal - discount;
    if (!Number.isInteger(paid) || paid < total) fail('المبلغ المدفوع أقل من المطلوب');
    const number = ((await req(st('settings').get('invoiceSeq')))?.value ?? 0) + 1;
    const sale = { id: saleId, number, date: new Date().toISOString(), items, subtotal, discount, total, paid, voidedAt: null };
    await req(st('settings').put({ key: 'invoiceSeq', value: number }));
    await req(st('sales').add(sale));
    return sale;
  });

  const voidSale = id => tx(['products', 'sales'], 'readwrite', async st => {
    const sale = await req(st('sales').get(id));
    if (!sale || sale.voidedAt) fail('الفاتورة غير موجودة أو ملغاة بالفعل');
    const missing = [];
    for (const i of sale.items) {
      const p = await req(st('products').get(i.productId));
      if (p) await req(st('products').put({ ...p, stock: p.stock + i.qty, rev: p.rev + 1 }));
      else missing.push(i.name);
    }
    await req(st('sales').put({ ...sale, voidedAt: new Date().toISOString() }));
    return missing;
  });

  const setSetting = (key, value) => tx(['settings'], 'readwrite', st => req(st('settings').put({ key, value })));

  const hash = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))]
    .map(b => b.toString(16).padStart(2, '0')).join('');

  async function exportBackup() {
    const data = await tx(STORES, 'readonly', async st => {
      const o = {};
      for (const n of STORES) o[n] = await req(st(n).getAll());
      return o;
    });
    const body = JSON.stringify(data);
    return JSON.stringify({ app: NAME, version: 1, createdAt: new Date().toISOString(), checksum: await hash(body), data });
  }
  async function readBackup(text) {
    let f;
    try { f = JSON.parse(text); } catch { fail('الملف ليس نسخة احتياطية صالحة'); }
    if (f?.app !== NAME || f.version !== 1) fail('الملف ليس نسخة من MORA POS');
    if (await hash(JSON.stringify(f.data)) !== f.checksum) fail('الملف تالف أو تم تعديله');
    Core.validateData(f.data);
    return f;
  }
  async function restoreBackup(text) {
    const { data } = await readBackup(text);
    await tx(STORES, 'readwrite', async st => {
      for (const n of STORES) {
        await req(st(n).clear());
        for (const row of data[n]) await req(st(n).add(row));
      }
    });
  }
  return { open, all, uid, saveProduct, deleteProduct, saveCategory, deleteCategory, checkout, voidSale, setSetting, exportBackup, readBackup, restoreBackup };
})();
