'use strict';
/* قواعد العمل: المبالغ كلها أعداد صحيحة بالقروش */
const Core = (() => {
  const digits = s => String(s ?? '').replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660)
    .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x6F0).replace(/٫/g, '.').replace(/[٬\u200e\u200f\u061c]/g, '').trim();
  const fail = m => { throw new Error(m); };
  function money(v, label = 'المبلغ') {
    const s = digits(v);
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) fail(`${label}: أدخل رقماً صحيحاً بحد أقصى خانتين عشريتين`);
    return Math.round(Number(s) * 100);
  }
  function count(v, label = 'الكمية') {
    const s = digits(v);
    if (!/^\d{1,9}$/.test(s)) fail(`${label}: أدخل عدداً صحيحاً (صفر أو أكثر)`);
    return Number(s);
  }
  const fmt = p => (p / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ج.م';
  const barcode = s => digits(s).replace(/\s+/g, '');
  const isInt = n => Number.isSafeInteger(n) && n >= 0;
  const isStr = s => typeof s === 'string';
  const isImg = s => s === '' || (isStr(s) && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s));
  const isDate = s => isStr(s) && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(s) && !isNaN(Date.parse(s));

  /* يرفض أي نسخة احتياطية ناقصة أو تالفة قبل لمس البيانات الحالية */
  function validateData(d) {
    const bad = w => fail('ملف النسخة غير صالح: ' + w);
    for (const k of ['products', 'categories', 'sales', 'settings']) if (!Array.isArray(d?.[k])) bad(k);
    const unique = (list, key, w) => {
      const seen = new Set();
      for (const x of list) { if (!isStr(x?.[key]) || !x[key] || seen.has(x[key])) bad(w); seen.add(x[key]); }
    };
    unique(d.categories, 'id', 'معرّف تصنيف'); unique(d.products, 'id', 'معرّف منتج');
    unique(d.products, 'barcode', 'باركود مكرر أو فارغ'); unique(d.sales, 'id', 'معرّف فاتورة');
    unique(d.settings, 'key', 'إعدادات');
    for (const c of d.categories) if (!isStr(c.name) || !c.name.trim()) bad('اسم تصنيف');
    for (const p of d.products)
      if (!isStr(p.name) || !p.name.trim() || !isStr(p.categoryId) || !isInt(p.cost) || !isInt(p.price) ||
          !isInt(p.stock) || !isImg(p.image) || !isInt(p.rev)) bad('بيانات منتج');
    for (const s of d.sales) {
      if (!isDate(s.date) || !isInt(s.number) || !isInt(s.subtotal) || !isInt(s.discount) || !isInt(s.total) ||
          !isInt(s.paid) || !(s.voidedAt === null || isDate(s.voidedAt)) || !Array.isArray(s.items) || !s.items.length) bad('فاتورة');
      for (const i of s.items)
        if (!isStr(i.productId) || !isStr(i.name) || !isStr(i.barcode) || !isInt(i.price) || !isInt(i.cost) || !isInt(i.qty) || !i.qty) bad('بند فاتورة');
    }
    for (const s of d.settings)
      if (!(s.key === 'logo' && isImg(s.value)) && !(s.key === 'invoiceSeq' && isInt(s.value)) &&
          !(s.key === 'lastBackup' && isDate(s.value))) bad('إعدادات');
    return d;
  }
  return { digits, money, count, fmt, barcode, validateData };
})();
