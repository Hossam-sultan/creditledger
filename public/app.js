/* CreditLedger front end: one page, no reloads. Every action is a fetch and a re-render. */
(() => {
  const app = document.getElementById('app');
  // Human-facing dates read dd/mm/yyyy in both languages. Stored values, the API and the CSV stay ISO so
// accounting software imports them unchanged; only what a person reads is reformatted here.
function fmtDate(value) {
  if (!value) return '';
  const text = String(value).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return iso[3] + '/' + iso[2] + '/' + iso[1];
  const date = new Date(text);
  if (isNaN(date.getTime())) return text;
  function pad(n) { return String(n).padStart(2, '0'); }
  return pad(date.getDate()) + '/' + pad(date.getMonth() + 1) + '/' + date.getFullYear();
}

// A table cell that holds a date is shown as a date, wherever the column came from.
function formatCell(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}([T ].*)?$/.test(value.trim())) return fmtDate(value);
  return value;
}

// The browser's own calendar day. toISOString() is UTC, which in Cairo shows yesterday's date for the
// first two hours of the morning and would prefill a date input with the wrong day.
function localDay(offsetDays) {
  const date = new Date(Date.now() + (offsetDays || 0) * 86400000);
  function pad(n) { return String(n).padStart(2, '0'); }
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

const state = { user: null, lang: localStorage.getItem('cl-lang') || 'ar', currency: 'EGP', cache: {}, demoAccountCap: 50 };

  const t = (k) => (window.I18N[state.lang] && window.I18N[state.lang][k]) || window.I18N.en[k] || k;
  // Isolated left-to-right so a negative amount reads "-447.86 EGP" everywhere, not sometimes
  // "EGP -447.86": the direction of the page must not move a minus sign.
  const money = (n) => `\u2066${Number(n || 0).toLocaleString(state.lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${state.currency}\u2069`;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: { 'content-type': 'application/json', 'x-requested-with': 'fetch' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const err = new Error((data && data.error && data.error.code) || 'error');
      err.payload = data && data.error;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function toast(msg, kind = 'ok') {
    const el = document.getElementById('toast');
    el.textContent = msg === 'demo_read_only' ? t('demoReadOnly') : msg;
    el.dataset.kind = kind;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 3200);
  }

  function applyLang() {
    document.documentElement.lang = state.lang;
    document.documentElement.dir = state.lang === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('cl-lang', state.lang);
  }

  const NAV = [['#/', 'dashboard'], ['#/sales', 'sales'], ['#/customers', 'customers'], ['#/products', 'products'],
    ['#/quotes', 'quotes'], ['#/recurring', 'recurring'], ['#/credits', 'creditNotes'],
    ['#/suppliers', 'suppliers'], ['#/payments', 'payments'], ['#/cashflow', 'cashflow'], ['#/weekly', 'weekly'], ['#/margin', 'margin'], ['#/customers-value', 'customersValue'], ['#/supplier-prices', 'supplierPrices'], ['#/targets', 'targets'], ['#/alerts', 'alerts'], ['#/reports', 'reports'], ['#/reminders', 'reminders'], ['#/books', 'books'], ['#/latefees', 'lateFees'], ['#/library', 'library'],
    ['#/diagram', 'diagram'], ['#/settings', 'settings']];
  const NAV_SHORTCUTS = ['dashboard', 'sales', 'customers', 'products', 'payments'];
  const NAV_GROUPS = [
    { key: 'shopTools', items: ['quotes', 'recurring', 'creditNotes', 'suppliers', 'reminders'] },
    { key: 'reportsAdmin', items: ['cashflow', 'weekly', 'margin', 'customersValue', 'supplierPrices', 'targets', 'alerts', 'reports', 'books', 'lateFees', 'library', 'diagram', 'settings'] },
  ];
  const isCurrentNav = (href) => {
    const current = (location.hash || '#/').split('?')[0];
    return href === '#/' ? current === '#/' : current === href || current.startsWith(`${href}/`);
  };
  const navLink = ([href, key], extraClass = '') => `<a class="nav-link ${extraClass}" href="${href}"${isCurrentNav(href) ? ' aria-current="page"' : ''}>${t(key)}</a>`;

  function shell(content) {
    // A customer or a supplier sees only their own portal, never the shop's navigation.
    const isPortalUser = state.user && (state.user.role === 'customer' || state.user.role === 'vendor');
    const isCustomer = isPortalUser;
    const banner = state.demo ? `<div class="demo-banner">
      <span>${state.lang === 'ar' ? 'نسخة تجريبية للعرض — البيانات عيّنة، والمحاولات للتعديل مرفوضة' : 'Read-only demo — this is sample data and every edit is refused'}</span>
    </div>` : '';
    const nav = isCustomer ? [] : NAV;
    const shortcuts = nav.filter(([, key]) => NAV_SHORTCUTS.includes(key));
    const groupedNav = NAV_GROUPS.map((group) => {
      const items = group.items.map((key) => nav.find(([, itemKey]) => itemKey === key)).filter(Boolean);
      const active = items.some(([href]) => isCurrentNav(href));
      return `<details class="nav-group"${active ? ' open' : ''}><summary class="nav-group-trigger" aria-label="${t(group.key)}">${t(group.key)}<span aria-hidden="true">⌄</span></summary><div class="nav-group-menu">${items.map((item) => navLink(item)).join('')}</div></details>`;
    }).join('');
    const desktopNav = isCustomer ? '' : `<nav class="desktop-nav" aria-label="${state.lang === 'ar' ? 'التنقل الرئيسي' : 'Main navigation'}">
      ${shortcuts.map((item) => navLink(item, 'shortcut')).join('')}${groupedNav}
    </nav>`;
    const drawer = isCustomer ? '' : `<button class="mobile-menu-button" id="nav-open" type="button" aria-expanded="false" aria-controls="mobile-nav">☰ <span>${t('menu')}</span></button>
      <div class="drawer-backdrop" id="nav-backdrop" hidden></div>
      <aside class="mobile-drawer" id="mobile-nav" aria-label="${state.lang === 'ar' ? 'قائمة التنقل' : 'Navigation menu'}" hidden>
        <div class="drawer-head"><strong>${t('menu')}</strong><button class="ghost" id="nav-close" type="button">${t('close')}</button></div>
        <section class="drawer-section"><h2>${t('frequent')}</h2><div class="drawer-shortcuts">${shortcuts.map((item) => navLink(item, 'shortcut')).join('')}</div></section>
        ${NAV_GROUPS.map((group) => {
          const items = group.items.map((key) => nav.find(([, itemKey]) => itemKey === key)).filter(Boolean);
          return `<details class="drawer-group" open><summary>${t(group.key)}</summary><div class="drawer-links">${items.map((item) => navLink(item)).join('')}</div></details>`;
        }).join('')}
      </aside>`;
    return `
      <header class="top"><div class="wrap header-row">
        <a class="logo" href="#/">Credit<span>Ledger</span></a>
        ${desktopNav}
        <div class="me">
          ${drawer}
          <button class="ghost" id="lang">${state.lang === 'ar' ? 'EN' : 'عربي'}</button>
          <span>${esc(state.user ? state.user.name : '')}</span>
          ${state.user ? '<button class="ghost" id="logout">' + t('logout') + '</button>' : ''}
        </div>
      </div></header>
      <main class="wrap">${banner}${content}</main>
      <footer class="wrap">${t('app')} — ${t('tagline')}</footer>`;
  }

  function table(columns, rows) {
    if (!rows.length) return `<p class="empty">${t('empty')}</p>`;
    return `<div class="table-scroll"><table><thead><tr>${columns.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
      ${rows.map((r) => `<tr>${columns.map((c) => `<td>${c.html ? c.html(r) : esc(formatCell(c.get ? c.get(r) : r[c.key]))}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>`;
  }

  // ---------- views ----------
  function loginView(mode) {
    const isReg = mode === 'register';
    const demoNotice = t('demoNotice').replace('{cap}', String(state.demoAccountCap));
    return `<div class="auth">
      <h1>${isReg ? t('register') : t('login')}</h1>
      <form id="auth-form" class="card">
        ${state.demo ? `<div class="demo-entry">
          <p class="note">${demoNotice}</p>
          ${!isReg ? `<button class="primary demo-login" id="demo-login" type="button">${t('demoLogin')}</button>` : ''}
        </div>` : ''}
        ${isReg ? `<label>${t('business')}<input name="business" required></label>
        <label>${t('name')}<input name="name" required></label>` : ''}
        <label>${t('email')} / ${t('phone')}<input name="email" required autocomplete="username"></label>
        <label>${t('password')}<input name="password" type="password" required autocomplete="${isReg ? 'new-password' : 'current-password'}"></label>
        <button class="primary" type="submit">${isReg ? t('register') : t('login')}</button>
        ${state.demo && !isReg ? `<p class="note">${state.lang === 'ar' ? 'دخول بوابة العميل:' : 'Customer portal login:'} 01012345678 / demo12345</p>` : ''}
        <p class="note"><a href="#/${isReg ? 'login' : 'register'}">${isReg ? t('login') : t('register')}</a></p>
      </form></div>`;
  }

  /**
   * The staff library's SQL aliases are English, so the reader never sees them raw: this map turns
   * every column the library can return into Arabic. Anything unknown falls back to the alias with
   * underscores opened up.
   */
  const COL_AR = {
    '1-30 days': '١-٣٠ يوم', '31-60 days': '٣١-٦٠ يوم', '61-90 days': '٦١-٩٠ يوم', 'Over 90 days': 'أكتر من ٩٠ يوم',
    'Already late': 'متأخر بالفعل', 'Arabic name': 'الاسم بالعربي', Balance: 'الرصيد', 'Cash after expenses': 'الخزنة بعد المصاريف',
    'Cash tied up': 'فلوس محبوسة في المخزون', 'Change vs prior month': 'التغير عن الشهر اللي فات', Collected: 'المحصّل',
    'Collection %': 'نسبة التحصيل', Cost: 'التكلفة', 'Cost at sale': 'التكلفة وقت البيع', Credit: 'دائن', 'Credit limit': 'حد الائتمان',
    Customer: 'العميل', 'Customer id': 'رقم العميل', Date: 'التاريخ', Day: 'اليوم', 'Days late': 'أيام التأخير',
    'Days quiet': 'أيام من غير حركة', Debit: 'مدين', Due: 'الاستحقاق', 'Due amount': 'المستحق', Entry: 'القيد',
    Expenses: 'المصاريف', 'In stock': 'في المخزن', Instalment: 'القسط', Invoice: 'الفاتورة', Invoiced: 'المفوتر',
    'Last movement': 'آخر حركة', 'Last sale': 'آخر بيعة', Limit: 'الحد', 'Limit used %': 'نسبة استخدام الحد',
    'Line margin': 'هامش السطر', 'Line total': 'إجمالي السطر', Margin: 'الهامش', 'Margin %': 'نسبة الهامش', Method: 'طريقة الدفع',
    Month: 'الشهر', 'Net cash': 'صافي الخزنة', 'Net cost': 'صافي التكلفة', 'Net margin': 'صافي الهامش', 'Net revenue': 'صافي الإيراد',
    'Not due yet': 'لسه ما استحقش', 'Oldest unpaid due': 'أقدم قسط متأخر', 'On credit': 'آجل', 'Over by': 'زيادة عن الحد',
    Owed: 'المستحق', 'Paid upfront': 'المقدم', Phone: 'الموبايل', Product: 'الصنف', Qty: 'الكمية', 'Qty sold': 'الكمية المبيعة',
    'Re-order at': 'حد الطلب', Receipts: 'المتحصّل', 'Refill cost': 'تكلفة التزويد', Refunded: 'المردود', Remaining: 'المتبقي',
    Returned: 'المرتجع', 'Returned qty': 'الكمية المرتجعة', Revenue: 'الإيراد', 'Risk score': 'درجة الخطورة', SKU: 'كود الصنف',
    'Sale date': 'تاريخ البيعة', 'Sale in month': 'بيعة في الشهر', 'Sales ever': 'إجمالي مبيعاته', 'Short by': 'النقص',
    Sold: 'المبيع', 'Still owed': 'المتبقي عليه', 'Stock moves': 'حركات المخزون', Total: 'الإجمالي',
    'Unapplied credit': 'رصيد غير مخصص', Unit: 'الوحدة', 'Unit cost': 'تكلفة الوحدة', 'Unit price': 'سعر الوحدة',
    'Worst days late': 'أطول تأخير', 'Written by': 'كتبها',
  };
  const colLabel = (k) => {
    if (state.lang === 'ar' && COL_AR[k]) return COL_AR[k];
    const dict = window.I18N[state.lang] || {};
    return dict['col_' + k] || String(k).replace(/_/g, ' ');
  };
  const pct = (n) => `${Math.max(0, Math.min(100, Number(n) || 0))}%`;

  function barChart(rows, valueKey, labelKey, max) {
    if (!rows.length) return `<p class="empty">${t('empty')}</p>`;
    const top = max || Math.max(...rows.map((r) => Number(r[valueKey]) || 0), 1);
    return `<div class="bars">${rows.map((r) => `
      <div class="bar-row"><span class="bar-label">${esc(String(r[labelKey]).slice(-5))}</span>
        <span class="bar"><i style="width:${pct(((Number(r[valueKey]) || 0) / top) * 100)}"></i></span>
        <span class="bar-value">${money(r[valueKey])}</span></div>`).join('')}</div>`;
  }

  async function dashboardView(params) {
    const days = Number(params.get('days') || 30);
    const d = await api('GET', `/api/reports/analytics?days=${days}`);
    const k = d.kpis;
    const kpi = (label, value, href, tone) => `<a class="kpi${tone ? ' ' + tone : ''}" href="${href}"><b>${value}</b><span>${label}</span></a>`;
    const section = (title, body, note) => `<div class="card"><h2>${title}${note ? ` <span class="note-inline">${note}</span>` : ''}</h2>${body}</div>`;

    const money1 = section(state.lang === 'ar' ? 'الفلوس' : 'Money', `<div class="kpis">
        ${kpi(t('outstanding'), money(k.outstanding), '#/customers?filter=owed')}
        ${kpi(t('overdue'), money(k.overdue), '#/reports?tab=overdue', k.overdue > 0 ? 'warn' : '')}
        ${kpi(t('dueWeek'), money(k.dueWeek), '#/reports?tab=due')}
        ${kpi(t('collectedToday'), money(k.collectedToday), '#/payments')}
        ${kpi(state.lang === 'ar' ? 'محصّل الشهر' : 'Collected this month', money(k.collectedMonth), '#/payments')}
        ${kpi(t('marginMonth'), money(k.marginMonth), '#/reports?tab=profit')}
        ${kpi(t('expensesMonth'), money(k.expensesMonth), '#/reports?tab=cash')}
        ${kpi(t('netMonth'), money(k.netMonth), '#/reports?tab=cash', k.netMonth < 0 ? 'warn' : 'good')}
        ${kpi(t('suppliersOwed'), money(k.payables), '#/suppliers')}
        ${kpi(t('stockValue'), money(k.stockValue), '#/products')}
        ${kpi(state.lang === 'ar' ? 'صافي المركز' : 'Net position', money(k.netWorth), '#/reports?tab=cash', k.netWorth < 0 ? 'warn' : 'good')}
        ${kpi(state.lang === 'ar' ? 'متوسط الفاتورة' : 'Average sale', money(k.avgTicket), '#/sales')}
      </div>`);

    const rangeChips = [7, 30, 90].map((n) => `<a class="chip${n === days ? ' on' : ''}" href="#/?days=${n}">${n} ${state.lang === 'ar' ? 'يوم' : 'days'}</a>`).join('');

    const trends = section(state.lang === 'ar' ? 'الحركة اليومية' : 'Daily movement', `
      <div class="grid2">
        <div><h3>${state.lang === 'ar' ? 'مبيعات' : 'Sales'}</h3>${barChart(d.trends.salesByDay, 'total', 'day')}</div>
        <div><h3>${state.lang === 'ar' ? 'تحصيل' : 'Collected'}</h3>${barChart(d.trends.collectedByDay, 'total', 'day')}</div>
      </div>
      <h3>${state.lang === 'ar' ? 'شهر بشهر' : 'Month by month'}</h3>
      ${table([
        { label: state.lang === 'ar' ? 'الشهر' : 'Month', key: 'ym' },
        { label: state.lang === 'ar' ? 'مفوتر' : 'Invoiced', get: (r) => money(r.invoiced) },
        { label: state.lang === 'ar' ? 'محصّل' : 'Collected', get: (r) => money(r.collected) },
        { label: state.lang === 'ar' ? 'مصروف' : 'Expenses', get: (r) => money(r.expenses) },
        { label: state.lang === 'ar' ? 'الصافي' : 'Net', get: (r) => money(r.collected - r.expenses) },
      ], d.trends.months.slice(-6))}`);

    const agingCard = section(t('aging'), table([
      { label: t('current'), get: (r) => money(r.current) }, { label: t('d1_30'), get: (r) => money(r.d1_30) },
      { label: t('d31_60'), get: (r) => money(r.d31_60) }, { label: t('d61_90'), get: (r) => money(r.d61_90) },
      { label: t('d90plus'), get: (r) => money(r.d90plus) }, { label: t('total'), get: (r) => money(r.total) },
    ], [d.aging]));

    const customersCard = section(t('customers'), `
      <div class="kpis small">
        ${kpi(state.lang === 'ar' ? 'عملاء' : 'Customers', d.customers.total, '#/customers')}
        ${kpi(state.lang === 'ar' ? 'عليهم فلوس' : 'Owing', d.customers.withBalance, '#/customers?filter=owed')}
        ${kpi(state.lang === 'ar' ? 'اشتروا في 30 يوم' : 'Bought in 30d', d.customers.active30, '#/customers')}
        ${kpi(state.lang === 'ar' ? 'غايبين 60 يوم' : 'Quiet 60d', d.customers.dormant60, '#/customers', d.customers.dormant60 ? 'warn' : '')}
        ${kpi(state.lang === 'ar' ? 'عدّوا الحد' : 'Over limit', d.customers.overLimit, '#/customers?filter=owed', d.customers.overLimit ? 'warn' : '')}
        ${kpi(state.lang === 'ar' ? 'من غير موبايل' : 'No phone', d.customers.noPhone, '#/customers', d.customers.noPhone ? 'warn' : '')}
      </div>
      <h3>${state.lang === 'ar' ? 'أكبر المدينين بالمخاطرة' : 'Debtors by risk'}</h3>
      ${table([
        { label: t('customer'), html: (r) => `<a href="#/customers/${r.customerId}">${esc(r.name)}</a>` },
        { label: t('balance'), get: (r) => money(r.owed) },
        { label: state.lang === 'ar' ? 'أقصى تأخير' : 'Worst delay', get: (r) => `${r.worst} ${state.lang === 'ar' ? 'يوم' : 'd'}` },
        { label: state.lang === 'ar' ? 'مخاطرة' : 'Risk', html: (r) => `<span class="risk r${Math.floor(r.risk / 34)}">${r.risk}</span>` },
      ], d.customers.topDebtors)}
      <h3>${state.lang === 'ar' ? 'أكبر عملاء بالمبيعات' : 'Top customers by sales'}</h3>
      ${table([
        { label: t('customer'), html: (r) => `<a href="#/customers/${r.id}">${esc(r.name)}</a>` },
        { label: state.lang === 'ar' ? 'عدد البيعات' : 'Sales', get: (r) => r.sales },
        { label: t('total'), get: (r) => money(r.total) },
      ], d.customers.topByRevenue)}`);

    const stockCard = section(t('products'), `
      <div class="kpis small">
        ${kpi(state.lang === 'ar' ? 'أصناف' : 'Products', d.stock.products, '#/products')}
        ${kpi(state.lang === 'ar' ? 'وحدات' : 'Units', d.stock.units, '#/products')}
        ${kpi(state.lang === 'ar' ? 'تحت الحد' : 'Below minimum', d.stock.low, '#/products', d.stock.low ? 'warn' : '')}
        ${kpi(state.lang === 'ar' ? 'بضاعة واقفة' : 'Dead stock', money(d.stock.deadValue), '#/reports?tab=stock', d.stock.deadValue ? 'warn' : '')}
        ${kpi(state.lang === 'ar' ? 'قيمة بسعر البيع' : 'At retail', money(d.stock.retail), '#/products')}
      </div>
      <h3>${t('warehouse')}</h3>
      ${table([{ label: t('warehouse'), get: (r) => (state.lang === 'ar' && r.name_ar ? r.name_ar : r.name) },
        { label: state.lang === 'ar' ? 'وحدات' : 'Units', get: (r) => r.units },
        { label: state.lang === 'ar' ? 'قيمة' : 'Value', get: (r) => money(r.value) }], d.stock.byWarehouse)}
      <h3>${state.lang === 'ar' ? 'أعلى هامش' : 'Best margin'}${d.stock.topProductsAllTime ? ` <span class="note-inline">${state.lang === 'ar' ? '(كل الفترات)' : '(all time)'}</span>` : ''}</h3>
      ${table([{ label: t('product'), get: (r) => (state.lang === 'ar' && r.name_ar ? r.name_ar : r.name) },
        { label: t('qty'), get: (r) => r.qty }, { label: t('margin'), get: (r) => money(r.margin) }], d.stock.topProducts)}
      ${d.stock.lowRows.length ? `<h3>${state.lang === 'ar' ? 'محتاج طلب' : 'Needs re-ordering'}</h3>` + table([
        { label: t('product'), get: (r) => (state.lang === 'ar' && r.name_ar ? r.name_ar : r.name) },
        { label: t('qty'), get: (r) => r.stock }, { label: t('reorder'), get: (r) => r.reorder_level }], d.stock.lowRows) : ''}`);

    const suppliersCard = section(t('suppliers'), `
      <div class="kpis small">
        ${kpi(t('suppliersOwed'), money(d.suppliers.owed), '#/suppliers')}
        ${kpi(state.lang === 'ar' ? 'مشتريات الشهر' : 'Purchases this month', money(d.suppliers.purchasesMonth), '#/suppliers')}
        ${kpi(state.lang === 'ar' ? 'عدد الموردين' : 'Suppliers', d.suppliers.count, '#/suppliers')}
      </div>
      ${table([{ label: t('suppliers'), key: 'name' }, { label: t('suppliersOwed'), get: (r) => money(r.owed) }], d.suppliers.top)}`);

    const opsCard = section(state.lang === 'ar' ? 'التشغيل' : 'Operations', `
      <div class="kpis small">
        ${kpi(state.lang === 'ar' ? 'نسبة التحصيل' : 'Collection rate', `${k.collectionRate}%`, '#/reports?tab=cash', k.collectionRate < 60 ? 'warn' : 'good')}
        ${kpi(state.lang === 'ar' ? 'نسبة المرتجعات' : 'Return rate', `${k.returnRate}%`, '#/reports?tab=profit', k.returnRate > 5 ? 'warn' : '')}
        ${kpi(state.lang === 'ar' ? 'سداد في الميعاد' : 'Paid on time', `${k.onTimeRate}%`, '#/reports?tab=overdue')}
        ${kpi(state.lang === 'ar' ? 'أقساط مفتوحة' : 'Open instalments', d.operations.installmentsOpen, '#/reports?tab=due')}
        ${kpi(state.lang === 'ar' ? 'مستحق 7 أيام' : 'Due in 7 days', d.operations.installmentsDueWeek, '#/reports?tab=due')}
        ${kpi(state.lang === 'ar' ? 'بيعات ملغية' : 'Voided sales', d.operations.voids, '#/sales', d.operations.voids ? 'warn' : '')}
      </div>
      <h3>${state.lang === 'ar' ? 'شغل الموظفين' : 'Staff activity'}</h3>
      ${table([
        { label: t('name'), get: (r) => r.name }, { label: t('role'), get: (r) => t('role_' + r.role) },
        { label: state.lang === 'ar' ? 'بيعات' : 'Sales', get: (r) => r.sales },
        { label: state.lang === 'ar' ? 'قيمة' : 'Value', get: (r) => money(r.amount) },
        { label: state.lang === 'ar' ? 'حصّل' : 'Collected', get: (r) => money(r.collected) },
      ], d.staff)}`);

    return `<h1>${t('dashboard')}</h1>
      <p class="lede">${state.lang === 'ar' ? 'كل رقم في النظام، من الفلوس للمخزون للموردين للموظفين' : 'Every number in the system: money, stock, suppliers and staff'} — ${d.asOf}</p>
      <div class="chips">${rangeChips}</div>
      ${money1}${trends}${agingCard}${customersCard}${stockCard}${suppliersCard}${opsCard}`;
  }

  async function customersView(params) {
    const q = params.get('q') || '';
    const { customers } = await api('GET', `/api/customers?q=${encodeURIComponent(q)}`);
    const onlyOwed = params.get('filter') === 'owed';
    const rows = onlyOwed ? customers.filter((c) => c.balance > 0) : customers;
    return `<h1>${t('customers')}</h1>
      <div class="row"><input id="search" placeholder="${t('search')}" value="${esc(q)}"><button class="primary" id="new-customer">${t('add')}</button></div>
      <div id="form-slot"></div>
      <div class="card">${table([
        { label: t('name'), html: (r) => `<a href="#/customers/${r.id}">${esc(r.name)}</a>` },
        { label: t('phone'), key: 'phone' },
        { label: t('creditLimit'), get: (r) => money(r.credit_limit) },
        { label: t('balance'), get: (r) => money(r.balance) },
        { label: t('available'), get: (r) => money(r.credit_limit - r.balance) },
        { label: '', html: (r) => `<button class="ghost pay" data-id="${r.id}">${t('pay')}</button>` },
      ], rows)}</div>`;
  }

  async function customerView(id) {
    const [data, tl, st] = await Promise.all([
      api('GET', `/api/customers/${id}`),
      api('GET', `/api/customers/${id}/timeline`),
      api('GET', `/api/customers/${id}/statement`),
    ]);
    const c = data.customer;
    const entries = [
      ...tl.sales.map((s) => ({ date: s.biz_date, label: `${t('sales')} ${s.code}`, amount: s.total, kind: 'debit', href: `#/sales/${s.id}` })),
      ...tl.payments.map((p) => ({ date: p.paid_at, label: `${t('payments')} (${p.method})`, amount: -p.amount, kind: 'credit' })),
      ...tl.returns.map((r) => ({ date: r.created_at.slice(0, 10), label: `مرتجع ${r.code}`, amount: -r.amount, kind: 'credit' })),
    ].sort((a, b) => (a.date < b.date ? 1 : -1));
    const printed = `<div class="print-head">
      <div><b>${esc(state.user.businessName || '')}</b><br>${esc(state.user.phone || '')}</div>
      <div class="ph-title">${state.lang === 'ar' ? 'كشف حساب' : 'Statement of account'}</div>
      <div>${esc(c.name)}<br>${esc(c.phone || '')}<br>${state.lang === 'ar' ? 'بتاريخ' : 'as of'} ${fmtDate(localDay())}</div>
    </div>`;
    return `${printed}<h1>${esc(c.name)}</h1>
      <div class="kpis">
        <div class="kpi"><b>${money(data.balance)}</b><span>${t('balance')}</span></div>
        <div class="kpi"><b>${money(c.credit_limit)}</b><span>${t('creditLimit')}</span></div>
        <div class="kpi"><b>${money(data.available)}</b><span>${t('available')}</span></div>
        <div class="kpi"><b>${data.aging.d90plus ? money(data.aging.d90plus) : money(0)}</b><span>${t('d90plus')}</span></div>
      </div>
      <div class="row no-print">
        <button class="primary" id="pay-customer">${t('pay')}</button>
        <button class="ghost" id="print-statement">${state.lang === 'ar' ? 'طباعة' : 'Print'}</button>
        <a class="ghost" href="https://wa.me/${esc((c.phone || '').replace(/[^0-9]/g, ''))}?text=${encodeURIComponent(`${c.name}: ${money(data.balance)}`)}" target="_blank" rel="noopener">${t('remind')}</a>
      </div>
      <div class="card"><h2>${t('statement')}</h2>
        ${table([{ label: t('date'), key: 'date' },
          { label: state.lang === 'ar' ? 'البيان' : 'Entry', get: (r) => (r.type === 'sale' ? `${t('sales')} ${r.ref}` : r.type === 'payment' ? `${t('payments')} (${r.ref === 'deposit' ? (state.lang === 'ar' ? 'مقدم' : 'deposit') : r.ref})` : `${t('returns')} ${r.ref}`) },
          { label: state.lang === 'ar' ? 'مدين' : 'Debit', get: (r) => (r.debit ? money(r.debit) : '') },
          { label: state.lang === 'ar' ? 'دائن' : 'Credit', get: (r) => (r.credit ? money(r.credit) : '') },
          { label: t('balance'), get: (r) => money(r.balance) }], st.statement)}
      </div>
      <div class="card"><h2>${t('timeline')}</h2>
        ${table([{ label: t('sales'), get: (r) => r.code }, { label: t('date'), get: (r) => r.biz_date }, { label: t('total'), get: (r) => money(r.total) },
          { label: t('status'), get: (r) => t(r.status) }], tl.sales)}
      </div>
      <div class="card"><h2>${t('due')}</h2>
        ${table([{ label: t('sales'), get: (r) => r.saleCode }, { label: '#', get: (r) => r.no }, { label: t('due'), get: (r) => r.dueDate },
          { label: t('amount'), get: (r) => money(r.amount) }, { label: t('remaining'), get: (r) => money(r.remaining) }], tl.installments)}
      </div>`;
  }

  async function productsView() {
    const [{ products }, wh] = await Promise.all([api('GET', '/api/products'), api('GET', '/api/warehouses')]);
    return `<h1>${t('products')}</h1>
      <div class="row"><button class="primary" id="new-product">${t('add')}</button>
        <span class="note">${wh.warehouses.map((w) => `${esc(w.name)}: ${w.units}`).join(' · ')}</span></div>
      <div id="form-slot"></div>
      <div class="card">${table([
        { label: t('sku'), key: 'sku' }, { label: t('product'), get: (r) => state.lang === 'ar' && r.name_ar ? r.name_ar : r.name },
        { label: t('cost'), get: (r) => money(r.cost_price) }, { label: t('price'), get: (r) => money(r.sale_price) },
        { label: t('qty'), get: (r) => r.stock }, { label: t('reorder'), get: (r) => r.reorder_level },
        { label: '', html: (r) => `<button class="ghost adj" data-id="${r.id}">±</button>` },
      ], products)}</div>`;
  }

  async function salesView() {
    const { sales } = await api('GET', '/api/sales');
    return `<h1>${t('sales')}</h1>
      <div class="row"><button class="primary" id="new-sale">${t('newSale')}</button></div>
      <div id="form-slot"></div>
      <div class="card">${table([
        { label: '#', html: (r) => `<a href="#/sales/${r.id}">${esc(r.code)}</a>` },
        { label: t('customer'), get: (r) => r.customer_name }, { label: t('date'), get: (r) => r.biz_date },
        { label: t('total'), get: (r) => money(r.total) }, { label: t('upfront'), get: (r) => money(r.paid_upfront) },
        { label: t('remaining'), get: (r) => money(r.owed) }, { label: t('status'), get: (r) => t(r.status) },
      ], sales)}</div>`;
  }

  async function saleView(id) {
    const d = await api('GET', `/api/sales/${id}`);
    const s = d.sale;
    return `<h1>${esc(s.code)} — ${money(s.total)}</h1>
      <p class="lede">${t('customer')}: ${esc(s.customer_name || '')} · ${fmtDate(s.biz_date)} · ${esc(s.status)}${s.note ? ' · ' + esc(s.note) : ''}</p>
      <div class="kpis">
        <div class="kpi"><b>${money(d.totals.collected + d.totals.paidUpfront)}</b><span>${t('collected')}</span></div>
        <div class="kpi"><b>${money(d.totals.owed)}</b><span>${t('remaining')}</span></div>
        <div class="kpi"><b>${money(d.totals.margin)}</b><span>${t('margin')} (${d.totals.marginPct}%)</span></div>
        <div class="kpi"><b>${money(d.totals.returned)}</b><span>${t('returns')}</span></div>
      </div>
      <div class="card"><h2>${t('product')}</h2>
        ${table([{ label: t('product'), get: (r) => (state.lang === 'ar' && r.name_ar ? r.name_ar : r.name) }, { label: t('qty'), get: (r) => r.qty },
          { label: t('price'), get: (r) => money(r.unit_price) }, { label: t('lineTotal'), get: (r) => money(r.qty * r.unit_price) }], d.items)}
      </div>
      <div class="card"><h2>${t('due')}</h2>
        ${table([{ label: '#', get: (r) => r.no }, { label: t('due'), get: (r) => r.dueDate }, { label: t('amount'), get: (r) => money(r.amount) },
          { label: t('remaining'), get: (r) => money(r.remaining) }], d.installments)}
      </div>
      <div class="row no-print"><a class="ghost" href="#/sales/${s.id}/invoice">${state.lang === 'ar' ? 'فاتورة للطباعة' : 'Printable invoice'}</a></div>
      <div class="card"><h2>${t('payments')}</h2>
        ${table([{ label: t('date'), get: (r) => r.paid_at }, { label: t('amount'), get: (r) => money(r.amount) }, { label: t('method'), get: (r) => t(r.method) }], d.payments)}
      </div>`;
  }

  async function invoiceView(id) {
    const d = await api('GET', `/api/sales/${id}`);
    const s = d.sale;
    const b = state.user || {};
    return `<div class="print-head">
        <div><b>${esc(b.businessName || '')}</b><br>${esc(b.phone || '')}</div>
        <div class="ph-title">${state.lang === 'ar' ? 'فاتورة' : 'Invoice'} ${esc(s.code)}</div>
        <div>${esc(s.customer_name || '')}<br>${esc(s.customer_phone || '')}<br>${fmtDate(s.biz_date)}</div>
      </div>
      <h1 class="no-print">${state.lang === 'ar' ? 'فاتورة' : 'Invoice'} ${esc(s.code)}</h1>
      <p class="lede no-print">${esc(s.customer_name || '')} · ${fmtDate(s.biz_date)} · ${esc(s.status)}</p>
      <div class="card">
        ${table([
          { label: t('product'), get: (r) => (state.lang === 'ar' && r.name_ar ? r.name_ar : r.name) },
          { label: t('qty'), get: (r) => r.qty },
          { label: t('price'), get: (r) => money(r.unit_price) },
          { label: t('lineTotal'), get: (r) => money(r.qty * r.unit_price) },
        ], d.items)}
        <table class="totals"><tbody>
          <tr><td>${state.lang === 'ar' ? 'الإجمالي قبل الضريبة' : 'Subtotal'}</td><td>${money(d.totals.subtotal)}</td></tr>
          <tr><td>${state.lang === 'ar' ? 'ضريبة القيمة المضافة' : 'VAT'}</td><td>${money(d.totals.vat)}</td></tr>
          <tr><td><b>${t('total')}</b></td><td><b>${money(s.total)}</b></td></tr>
          <tr><td>${t('upfront')}</td><td>${money(s.paid_upfront)}</td></tr>
          <tr><td>${t('remaining')}</td><td>${money(d.totals.owed)}</td></tr>
        </tbody></table>
      </div>
      ${d.installments.length ? `<div class="card"><h2>${t('due')}</h2>${table([
        { label: '#', get: (r) => r.no }, { label: t('due'), get: (r) => r.dueDate },
        { label: t('amount'), get: (r) => money(r.amount) }, { label: t('remaining'), get: (r) => money(r.remaining) },
      ], d.installments)}</div>` : ''}
      <div class="row no-print"><button class="primary" id="print-invoice">${state.lang === 'ar' ? 'طباعة' : 'Print'}</button>
        <a class="ghost" href="#/sales/${s.id}">${state.lang === 'ar' ? 'رجوع' : 'Back'}</a></div>`;
  }

  async function paymentsView() {
    const { payments } = await api('GET', '/api/payments');
    return `<h1>${t('payments')}</h1>
      <div class="card">${table([{ label: t('date'), get: (r) => r.paid_at }, { label: t('customer'), get: (r) => r.customer_name },
        { label: t('amount'), get: (r) => money(r.amount) }, { label: t('method'), get: (r) => t(r.method) }], payments)}</div>`;
  }

  async function suppliersView() {
    const [{ suppliers }, { purchases }] = await Promise.all([api('GET', '/api/suppliers'), api('GET', '/api/purchases')]);
    return `<h1>${t('suppliers')}</h1>
      <div class="row"><button class="primary" id="new-supplier">${t('add')} ${t('suppliers')}</button>
        <button class="primary" id="new-purchase">${t('add')} ${t('purchases')}</button></div>
      <div id="form-slot"></div>
      <div class="card">${table([{ label: t('name'), key: 'name' }, { label: t('phone'), key: 'phone' },
        { label: t('suppliersOwed'), get: (r) => money(r.owed) },
        { label: '', html: (r) => `<button class="ghost pay-sup" data-id="${r.id}">${t('pay')}</button>
          <button class="ghost sup-portal" data-id="${r.id}">${t('createVendorLogin')}</button>` }], suppliers)}</div>
      <div class="card"><h2>${t('purchases')}</h2>
        ${table([{ label: '#', get: (r) => r.code }, { label: t('suppliers'), get: (r) => r.supplier_name }, { label: t('date'), get: (r) => r.biz_date },
          { label: t('total'), get: (r) => money(r.total) }, { label: t('remaining'), get: (r) => money(r.owed) }], purchases)}
      </div>`;
  }

  async function reportsView(params) {
    const tab = params.get('tab') || 'aging';
    const tabs = [['aging', t('aging')], ['overdue', t('overdue')], ['due', state.lang === 'ar' ? 'مستحق قريب' : 'Due soon'],
      ['profit', state.lang === 'ar' ? 'الربح' : 'Profit'], ['stock', t('products')], ['cash', state.lang === 'ar' ? 'الخزنة' : 'Cash']]
      .map(([k, label]) => `<a class="chip${k === tab ? ' on' : ''}" href="#/reports?tab=${k}">${label}</a>`).join('');
    let body = '';
    if (tab === 'overdue' || tab === 'due') {
      const res = await api('GET', `/api/reports/${tab === 'due' ? 'aging' : 'overdue'}`);
      if (tab === 'overdue') {
        body = table([{ label: t('customer'), get: (r) => r.customerName }, { label: t('due'), get: (r) => r.dueDate },
          { label: t('remaining'), get: (r) => money(r.remaining) },
          { label: state.lang === 'ar' ? 'أيام التأخير' : 'Days late', get: (r) => r.daysLate },
          { label: '', html: (r) => `<a class="ghost" href="#/customers/${r.customerId}">${t('statement')}</a>` }], res.rows);
      } else {
        const a = await api('GET', '/api/reports/aging');
        body = table([{ label: t('customer'), get: (r) => r.customerName }, { label: t('current'), get: (r) => money(r.current) },
          { label: t('d1_30'), get: (r) => money(r.d1_30) }, { label: t('total'), get: (r) => money(r.total) }], a.rows);
      }
    } else if (tab === 'profit') {
      const p = await api('GET', '/api/reports/profit');
      body = table([{ label: t('product'), get: (r) => (state.lang === 'ar' && r.name_ar ? r.name_ar : r.name) },
        { label: t('qty'), get: (r) => r.qty }, { label: state.lang === 'ar' ? 'مرتجع' : 'Returned', get: (r) => r.returnedQty },
        { label: state.lang === 'ar' ? 'إيراد' : 'Revenue', get: (r) => money(r.revenue) },
        { label: state.lang === 'ar' ? 'تكلفة' : 'Cost', get: (r) => money(r.cost) },
        { label: t('margin'), get: (r) => `${money(r.margin)} (${r.marginPct}%)` }], p.rows);
    } else if (tab === 'stock') {
      const s = await api('GET', '/api/reports/stock');
      body = table([{ label: t('sku'), get: (r) => r.sku }, { label: t('product'), get: (r) => (state.lang === 'ar' && r.name_ar ? r.name_ar : r.name) },
        { label: t('qty'), get: (r) => r.stock }, { label: state.lang === 'ar' ? 'قيمة' : 'Value', get: (r) => money(r.value) },
        { label: state.lang === 'ar' ? 'آخر حركة' : 'Last movement', get: (r) => (r.lastMoveAt || '').slice(0, 10) || '—' },
        { label: '', html: (r) => (r.dead ? `<span class="risk r2">${state.lang === 'ar' ? 'واقف' : 'dead'}</span>` : '') }], s.rows);
    } else if (tab === 'cash') {
      const cash = await api('GET', '/api/reports/cash');
      const rows = [
        ['invoiced', cash.invoiced], ['collected', cash.collected], ['returned', cash.returned], ['refunded', cash.refunded],
        ['expenses', cash.expenses], ['net', cash.net], ['stillOwed', cash.stillOwed],
      ].map(([k, v]) => ({ k, v }));
      body = table([{ label: '', get: (r) => (state.lang === 'ar' ? { invoiced: 'مفوتر', collected: 'محصّل', returned: 'مرتجع', refunded: 'مردود للعميل', expenses: 'مصروف', net: 'صافي الخزنة', stillOwed: 'متبقي على العملاء' }[r.k] : r.k) },
        { label: t('amount'), get: (r) => money(r.v) }], rows);
    } else {
      const a = await api('GET', '/api/reports/aging');
      body = table([{ label: t('customer'), get: (r) => r.customerName }, { label: t('current'), get: (r) => money(r.current) },
        { label: t('d1_30'), get: (r) => money(r.d1_30) }, { label: t('d31_60'), get: (r) => money(r.d31_60) },
        { label: t('d61_90'), get: (r) => money(r.d61_90) }, { label: t('d90plus'), get: (r) => money(r.d90plus) },
        { label: t('total'), get: (r) => money(r.total) }], a.rows);
    }
    return `<h1>${t('reports')}</h1><div class="chips">${tabs}</div><div class="card">${body}</div>`;
  }

  async function libraryView() {
    const { entries } = await api('GET', '/api/library');
    return `<h1>${t('library')}</h1>
      <p class="lede">${t('readOnly')}</p>
      <div class="grid">${entries.map((e) => `<div class="card entry">
        <h2>${esc(e.title[state.lang] || e.title.en)}</h2>
        <p class="note">${esc(e.description[state.lang] || e.description.en)}</p>
        <p class="roles">${e.roles.map((r) => t('role_' + r)).join(' · ')}</p>
        ${e.params.length ? `<div class="params">${e.params.map((p) => `<label>${esc(p.label[state.lang] || p.label.en)}<input data-entry="${e.id}" data-param="${p.name}" ${p.required ? 'required' : ''}></label>`).join('')}</div>` : ''}
        <div class="row"><button class="primary run" data-id="${e.id}">${t('run')}</button>
          <a class="ghost csv" data-id="${e.id}" href="#">${t('csv')}</a></div>
        <details><summary>${t('sql')}</summary><pre dir="ltr">${esc(e.sql)}</pre>
          <details><summary>SQL Server (T-SQL)</summary><pre dir="ltr">${esc(e.sqlServer)}</pre></details></details>
        <div class="result" id="res-${e.id}"></div>
      </div>`).join('')}</div>`;
  }

  async function settingsView() {
    const [{ business }, { license }, { users }] = await Promise.all([api('GET', '/api/settings'), api('GET', '/api/license'), api('GET', '/api/users')]);
    return `<h1>${t('settings')}</h1>
      <div class="card"><h2>${t('business')}</h2>
        <form id="settings-form">
          <label>${t('business')}<input name="name" value="${esc(business.name)}"></label>
          <label>${t('currency')}<input name="currency" value="${esc(business.currency)}"></label>
          <label>${t('timezone')}<input name="tz" value="${esc(business.tz)}"></label>
          <label>${t('vatRate')}<input name="vatRate" type="number" min="0" max="100" step="0.01" value="${business.vat_rate || 0}"></label>
          <label>${t('feeType')}<select name="lateFeeType">
            <option value="none"${business.late_fee_type === 'none' ? ' selected' : ''}>${state.lang === 'ar' ? 'بدون' : 'None'}</option>
            <option value="flat"${business.late_fee_type === 'flat' ? ' selected' : ''}>${state.lang === 'ar' ? 'مبلغ ثابت' : 'Flat amount'}</option>
            <option value="percent"${business.late_fee_type === 'percent' ? ' selected' : ''}>${state.lang === 'ar' ? 'نسبة من القسط' : 'Percent of instalment'}</option>
          </select></label>
          <label>${t('feeValue')}<input name="lateFeeValue" type="number" min="0" step="0.01" value="${business.late_fee_value || 0}"></label>
          <label>${t('graceDays')}<input name="lateFeeGraceDays" type="number" min="0" step="1" value="${business.late_fee_grace_days || 0}"></label>
          <button class="primary" type="submit">${t('save')}</button>
        </form>
        <p class="lede">${state.lang === 'ar'
          ? 'الغرامة بتتحسب على القسط اللي عدّى أيام السماح، ومبتتسجلش غير لما تفتح شاشة غرامات التأخير وتضغط تطبيق — فمفيش حاجة بتتغير في رصيد العميل من غير ما تشوفها.'
          : 'A fee applies to an instalment only after the grace days have passed, and nothing is written to the customer balance until you open Late fees and press Apply.'}</p>
        <a class="ghost" href="#/latefees">${t('lateFees')}</a></div>
      <div class="card"><h2>${t('language')}</h2>
        <button class="ghost" id="lang2">${state.lang === 'ar' ? 'English' : 'العربية'}</button></div>
      <div class="card"><h2>${t('users')}</h2>
        ${table([{ label: t('name'), key: 'name' }, { label: t('email'), get: (r) => r.email || r.phone }, { label: t('role'), get: (r) => t('role_' + r.role) }], users)}
        <form id="user-form">
          <label>${t('name')}<input name="name" required></label>
          <label>${t('email')}<input name="email" type="email"></label>
          <label>${t('phone')}<input name="phone"></label>
          <label>${t('password')}<input name="password" type="password" minlength="8" required></label>
          <label>${t('role')}<select name="role"><option value="cashier">${t('role_cashier')}</option><option value="manager">${t('role_manager')}</option><option value="owner">${t('role_owner')}</option></select></label>
          <button class="primary" type="submit">${t('add')}</button>
        </form></div>
      <div class="card"><h2>${t('license')}</h2><p>${t('plan_' + license.plan) || license.plan} — ${t('customers')} ${license.limits.customers === null ? '∞' : license.limits.customers}, ${t('users')} ${license.limits.users === null ? '∞' : license.limits.users}</p></div>
      <div class="card"><h2>${t('importData')}</h2>
        <p class="lede">${t('importNote')}</p>
        <div class="row"><label class="ghost" for="import-file">${t('chooseFile')}</label>
          <span class="note" id="import-file-name">${t('noFile')}</span>
          <input type="file" id="import-file" accept=".csv,text/csv" class="sr-only"></div>
        <label>${t('csvPaste')}<textarea name="csv" id="import-csv" rows="4" dir="ltr"></textarea></label>
        <label>${t('importKind')}<select id="import-kind"><option value="customers">${t('customersFile')}</option><option value="products">${t('productsFile')}</option></select></label>
        <div class="row"><button class="ghost" id="import-preview">${t('preview')}</button>
          <button class="primary" id="import-apply" disabled>${t('applyImport')}</button></div>
        <div id="import-result"></div></div>
      ${state.demo ? `<div class="card"><h2>${t('demoData')}</h2>
        <p class="lede">${state.lang === 'ar'
          ? 'النسخة دي للعرض بس. الزرار ده بيرجّع البيانات التجريبية زي ما كانت وبيخرج كل المستخدمين — مفيش حاجة بتتمسح من غير ما ترجع.'
          : 'This instance is a read-only demo. This puts the sample data back exactly as it started and signs everyone out; nothing is lost that does not come back.'}</p>
        <button class="ghost" id="demo-reset">${t('resetDemo')}</button></div>` : ''}
      <div class="card"><h2>${t('backup')}</h2><a class="ghost" href="/api/admin/backup">${t('downloadDb')}</a></div>`;
  }

  async function vendorPortalView() {
    const d = await api('GET', '/api/vendor/me');
    return `<h1>${esc(d.business.name)} — ${t('vendorPortal')}</h1>
      <p class="lede">${t('vendorNote')}</p>
      <p class="note">${esc(d.supplier.name)}${d.supplier.phone ? ' · ' + esc(d.supplier.phone) : ''}</p>
      <div class="kpis">
        <div class="kpi"><b>${money(d.summary.owed)}</b><span>${t('owedToMe')}</span></div>
        <div class="kpi"><b>${money(d.summary.bought)}</b><span>${t('boughtFromMe')}</span></div>
        <div class="kpi"><b>${money(d.summary.paid)}</b><span>${t('paidToMe')}</span></div>
      </div>
      <div class="card"><h2>${t('purchasesList')}</h2>
        ${table([
          { label: t('sales'), get: (r) => r.code },
          { label: t('date'), get: (r) => r.biz_date },
          { label: t('total'), get: (r) => money(r.total) },
          { label: t('paid'), get: (r) => money(r.paid_amount) },
          { label: t('remaining'), get: (r) => money(r.due) },
        ], d.purchases)}
      </div>
      <div class="card"><h2>${t('payments')}</h2>
        ${table([
          { label: t('date'), get: (r) => r.paid_at },
          { label: t('amount'), get: (r) => money(r.amount) },
          { label: t('method'), get: (r) => t(r.method) },
        ], d.payments)}
      </div>`;
  }

  async function portalView() {
    const d = await api('GET', '/api/portal/me');
    return `<h1>${esc(d.business.name)} — ${t('portal')}</h1>
      <p class="lede">${esc(d.customer.name)}${d.customer.phone ? ' · ' + esc(d.customer.phone) : ''}</p>
      <div class="kpis"><div class="kpi"><b>${money(d.summary.balance)}</b><span>${t('balance')}</span></div>
        <div class="kpi"><b>${money(d.summary.aging.d1_30 + d.summary.aging.d31_60 + d.summary.aging.d61_90 + d.summary.aging.d90plus)}</b><span>${t('overdue')}</span></div></div>
      <div class="card"><h2>${t('due')}</h2>
        ${table([{ label: t('sales'), get: (r) => r.saleCode }, { label: t('due'), get: (r) => r.dueDate },
          { label: t('amount'), get: (r) => money(r.amount) }, { label: t('remaining'), get: (r) => money(r.remaining) }], d.installments)}</div>
      <div class="card"><h2>${t('payments')}</h2>
        ${table([{ label: t('date'), get: (r) => r.paid_at }, { label: t('amount'), get: (r) => money(r.amount) }], d.payments)}</div>`;
  }

  function diagramView() {
    return `<h1>${t('diagram')}</h1>
      <p class="lede">${state.lang === 'ar' ? 'إزاي الأجزاء مربوطة ببعض، من العميل لحد التقرير.' : 'How the pieces connect, from the customer to the report.'}</p>
      <div class="card diagram"><img src="/diagram.svg" alt="CreditLedger data flow" class="w-full h-auto"></div>`;
  }

  /** Turn a local number into an international one WhatsApp will open: 01012345678 -> 201012345678. */
  const waNumber = (phone) => {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('00')) return digits.slice(2);
    if (digits.startsWith('0')) return `20${digits.slice(1)}`;
    return digits;
  };

  async function remindersView() {
    const d = await api('GET', '/api/reminders/queue');
    const rows = d.queue.map((r) => ({ ...r, wa: `https://wa.me/${waNumber(r.phone)}?text=${encodeURIComponent(r.body)}` }));
    return `<h1>${t('reminders')}</h1>
      <p class="lede">${t('reminderNote')}</p>
      <div class="card"><h2>${t('reminderQueue')}</h2>
        ${table([
          { label: t('customer'), get: (r) => r.customerName },
          { label: t('phone'), get: (r) => r.phone },
          { label: t('sales'), get: (r) => r.saleCode },
          { label: t('due'), get: (r) => r.dueDate },
          { label: t('daysLate'), get: (r) => (r.daysLate > 0 ? r.daysLate : '—') },
          { label: t('remaining'), get: (r) => money(r.remaining) },
          { label: t('status'), get: (r) => t('kind_' + r.kind) },
          { label: '', html: (r) => `<a class="ghost" href="${esc(r.wa)}" target="_blank" rel="noopener" data-log='${esc(JSON.stringify({ customerId: r.customerId, body: r.body, amount: r.remaining, dueDate: r.dueDate, kind: r.kind }))}'>${t('sendWhatsapp')}</a>` },
        ], rows)}
      </div>
      <div class="card"><h2>${t('sentLog')}</h2>
        ${table([
          { label: t('customer'), get: (r) => r.customer_name },
          { label: t('amount'), get: (r) => money(r.amount) },
          { label: t('due'), get: (r) => r.due_date },
          { label: t('date'), get: (r) => (r.created_at || '').slice(0, 10) },
        ], d.sent)}
      </div>`;
  }

  async function booksView(params) {
    const tab = params.get('tab') || 'tb';
    const tabs = [['tb', t('trialBalance')], ['pnl', t('pnl')], ['bs', t('balanceSheet')], ['journal', t('journal')]]
      .map(([k, label]) => `<a class="chip${k === tab ? ' on' : ''}" href="#/books?tab=${k}">${label}</a>`).join('');
    const nameOf = (r) => (state.lang === 'ar' && r.nameAr ? r.nameAr : r.name);
    let body = '';
    if (tab === 'pnl') {
      const p = await api('GET', '/api/books/pnl');
      body = `<h3>${t('income')}</h3>${table([
        { label: t('account'), get: nameOf }, { label: t('amount'), get: (r) => money(r.amount) }], p.income)}
        <p class="note">${t('income')}: ${money(p.incomeTotal)}</p>
        <h3>${t('expensesTotal')}</h3>${table([
        { label: t('account'), get: nameOf }, { label: t('amount'), get: (r) => money(r.amount) }], p.expense)}
        <p class="note">${t('expensesTotal')}: ${money(p.expenseTotal)}</p>
        <table class="totals"><tr><td>${t('profit')}</td><td>${money(p.net)}</td></tr></table>
        <p class="note">${esc(p.from)} → ${esc(p.to)}</p>`;
    } else if (tab === 'bs') {
      const b = await api('GET', '/api/books/balance-sheet');
      const block = (label, rows, total) => `<h3>${label}</h3>${table([
        { label: t('account'), get: nameOf }, { label: t('amount'), get: (r) => money(r.amount) }], rows)}
        <p class="note">${label}: ${money(total)}</p>`;
      body = block(t('assets'), b.assets, b.assetTotal) + block(t('liabilities'), b.liabilities, b.liabilityTotal)
        + block(t('equity'), [...b.equity, { code: '—', name: 'Profit to date', nameAr: 'ربح الفترة', amount: b.profit }], b.equityTotal)
        + `<p class="note">${t('difference')}: ${money(b.difference)} · ${esc(b.asOf)}</p>`;
    } else if (tab === 'journal') {
      const j = await api('GET', '/api/books/journal');
      body = table([
        { label: t('date'), get: (r) => r.biz_date },
        { label: t('journalEntry'), get: (r) => `${r.memo || r.ref_type} #${r.ref_id}` },
        { label: t('refType'), get: (r) => t('ref_' + r.ref_type) || r.ref_type },
        { label: t('lines'), html: (r) => `<span class="note">${r.lines.map((l) => `${state.lang === 'ar' && l.name_ar ? l.name_ar : l.name} ${money(l.debit || -l.credit)}`).join(' · ')}</span>` },
      ], j.entries);
    } else {
      const tb = await api('GET', '/api/books/trial-balance');
      body = table([
        { label: t('account'), get: (r) => `${r.code} — ${nameOf(r)}` },
        { label: state.lang === 'ar' ? 'مدين' : 'Debit', get: (r) => (r.debit ? money(r.debit) : '') },
        { label: state.lang === 'ar' ? 'دائن' : 'Credit', get: (r) => (r.credit ? money(r.credit) : '') },
        { label: t('net'), get: (r) => money(r.net) },
      ], tb.lines)
        + `<table class="totals"><tr><td>${t('debitTotal')}</td><td>${money(tb.totalDebit)}</td></tr>
           <tr><td>${t('creditTotal')}</td><td>${money(tb.totalCredit)}</td></tr></table>
           <p class="note">${esc(tb.asOf || '')}</p>`;
    }
    const opening = await api('GET', '/api/books/opening');
    const canSet = state.user && ['owner', 'manager'].includes(state.user.role);
    const openingCard = opening.posted
      ? `<div class="card"><h2>${t('openingBalances')}</h2>
          <p class="note">${t('openingPosted')} · ${esc(fmtDate(opening.date))}</p>
          <table class="totals">
            <tr><td>${t('openingCash')}</td><td>${money(opening.cash)}</td></tr>
            <tr><td>${t('openingStock')}</td><td>${money(opening.stock)}</td></tr>
            <tr><td>${t('openingCapital')}</td><td>${money(opening.capital)}</td></tr>
          </table></div>`
      : canSet
        ? `<div class="card"><h2>${t('openingBalances')}</h2>
            <p class="lede">${t('openingNote')}</p>
            <form id="opening-form">
              <label>${t('openingCash')}<input name="cash" type="number" min="0" step="0.01" value="0"></label>
              <label>${t('openingStock')}<input name="stock" type="number" min="0" step="0.01" value="0"></label>
              <label>${t('date')}<input name="date" type="date" value="${localDay()}"></label>
              <button class="primary" type="submit">${t('save')}</button>
            </form></div>`
        : '';
    return `<h1>${t('books')}</h1><p class="lede">${t('booksNote')}</p>
      <div class="chips">${tabs}</div>${openingCard}<div class="card">${body}</div>`;
  }

  async function lateFeesView() {
    const d = await api('GET', '/api/late-fees/preview');
    const canApply = state.user && ['owner', 'manager'].includes(state.user.role);
    const policyLine = d.policy.late_fee_type === 'none'
      ? `<p class="lede">${t('noFeePolicy')}</p>`
      : `<p class="lede">${esc(state.lang === 'ar' ? 'السياسة' : 'Policy')}: ${d.policy.late_fee_type === 'flat'
          ? money(d.policy.late_fee_value) : d.policy.late_fee_value + '%'} · ${t('graceDays')}: ${d.policy.late_fee_grace_days}</p>`;
    const rows = table([
      { label: t('customer'), get: (r) => r.customerName },
      { label: t('sales'), get: (r) => r.saleCode },
      { label: t('due'), get: (r) => r.dueDate },
      { label: t('daysLate'), get: (r) => r.daysLate },
      { label: t('amount'), get: (r) => money(r.amount) },
      { label: t('remaining'), get: (r) => money(r.remaining) },
      { label: t('feeValue'), get: (r) => money(r.fee) },
    ], d.rows);
    return `<h1>${t('lateFees')}</h1>
      <div class="card">
        <h2>${esc(d.today)}</h2>
        ${policyLine}
        ${d.rows.length ? `<p class="lede">${t('feePreview')} — ${money(d.total)}</p>` : ''}
        ${rows}
        ${d.rows.length && canApply ? `<button class="primary" id="apply-fees">${t('applyFees')} — ${money(d.total)}</button>` : ''}
      </div>`;
  }

  // ---------- quotes, credit notes, recurring ----------
  /** The customer picker and product lines that a quote and a recurring template both need. */
  async function lineForm({ id, title, extraFields = '', submitKey }) {
    const [cs, ps] = await Promise.all([api('GET', '/api/customers'), api('GET', '/api/products')]);
    const customers = cs.customers.filter((c) => !c.archived);
    const products = ps.products.filter((x) => !x.archived);
    formSlot(`<form class="card" id="${id}">
      <h2>${title}</h2>
      <label>${t('customer')}<select name="customerId" required>${customers.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
      <div class="lines">
        ${[0, 1, 2].map((i) => `<div class="line">
          <select name="product${i}"><option value="">—</option>${products.map((x) => `<option value="${x.id}" data-price="${x.sale_price}">${esc(x.name)} (${x.stock})</option>`).join('')}</select>
          <input name="qty${i}" type="number" min="0" step="0.01" value="0" placeholder="${t('qty')}">
          <input name="price${i}" type="number" min="0" step="0.01" placeholder="${t('price')}">
        </div>`).join('')}
      </div>
      ${extraFields}
      <p class="note" id="${id}-total"></p>
      <button class="primary" type="submit">${t(submitKey)}</button></form>`);
    const f = document.getElementById(id);
    const totalLine = document.getElementById(`${id}-total`);
    const lines = () => [0, 1, 2]
      .map((i) => ({ productId: f.querySelector(`[name="product${i}"]`).value, qty: f.querySelector(`[name="qty${i}"]`).value, unitPrice: f.querySelector(`[name="price${i}"]`).value }))
      .filter((l) => l.productId && Number(l.qty) > 0);
    const recalc = () => {
      const sum = lines().reduce((s, l) => s + Number(l.qty) * Number(l.unitPrice || 0), 0);
      totalLine.textContent = `${t('total')} ${money(sum)}`;
    };
    f.addEventListener('input', recalc);
    f.querySelectorAll('select[name^="product"]').forEach((sel) => {
      sel.onchange = () => {
        const opt = sel.selectedOptions[0];
        const priceInput = sel.parentElement.querySelector('input[name^="price"]');
        if (opt && opt.dataset.price && priceInput && !priceInput.value) priceInput.value = opt.dataset.price;
        recalc();
      };
    });
    recalc();
    return { form: f, lines };
  }

  async function quotesView() {
    const d = await api('GET', '/api/quotes');
    const kpi = (label, value, href, tone) => `<a class="kpi${tone ? ' ' + tone : ''}" href="${href}"><b>${value}</b><span>${label}</span></a>`;
    return `<h1>${t('quotes')}</h1>
      <p class="lede">${t('quotesNote')}</p>
      <div class="kpis small">
        ${kpi(t('quoteOpen'), money(d.summary.open), '#/quotes')}
        ${kpi(t('accepted'), money(d.summary.accepted), '#/quotes')}
        ${kpi(t('invoiced'), money(d.summary.invoiced), '#/sales')}
        ${kpi(t('expired'), money(d.summary.expired), '#/quotes', d.summary.expired ? 'warn' : '')}
      </div>
      <div class="row no-print"><button class="primary" id="new-quote">${t('newQuote')}</button></div>
      <div id="form-slot"></div>
      <div class="card"><h2>${t('quotes')}</h2>
        ${table([
          { label: t('col_code'), html: (r) => `<a href="#/quotes/${r.id}">${esc(r.code)}</a>` },
          { label: t('customer'), get: (r) => r.customer_name },
          { label: t('date'), get: (r) => r.biz_date },
          { label: t('validUntil'), get: (r) => r.valid_until },
          { label: t('total'), get: (r) => money(r.total) },
          { label: t('status'), get: (r) => t('qst_' + r.status) },
          { label: '', html: (r) => `<a class="ghost" href="#/quotes/${r.id}">${t('open')}</a>` },
        ], d.quotes)}
      </div>`;
  }

  async function quoteView(id) {
    const q = await api('GET', `/api/quotes/${id}`);
    const canConvert = ['draft', 'sent', 'accepted'].includes(q.status);
    return `<h1>${esc(q.code)} · ${esc(q.customer_name)}</h1>
      <p class="lede">${t('validUntil')} ${esc(fmtDate(q.valid_until))} · ${t('status')} ${t('qst_' + q.status)}</p>
      <div class="card"><h2>${t('lines')}</h2>
        ${table([
          { label: t('product'), get: (r) => r.name_ar || r.name },
          { label: t('qty'), get: (r) => r.qty },
          { label: t('price'), get: (r) => money(r.unit_price) },
          { label: t('lineTotal'), get: (r) => money(r.qty * r.unit_price) },
        ], q.items)}
        <table class="totals"><tr><td>${t('total')}</td><td>${money(q.total)}</td></tr></table>
      </div>
      <div class="row no-print">
        ${q.status === 'draft' ? `<button class="ghost quote-status" data-id="${q.id}" data-status="sent">${t('sendQuote')}</button>` : ''}
        ${['draft', 'sent'].includes(q.status) ? `<button class="ghost quote-status" data-id="${q.id}" data-status="accepted">${t('acceptQuote')}</button>
          <button class="ghost quote-status" data-id="${q.id}" data-status="rejected">${t('rejectQuote')}</button>` : ''}
        ${q.sale_id ? `<a class="ghost" href="#/sales/${q.sale_id}">${t('sales')}</a>` : ''}
        <a class="ghost" href="#/quotes">${t('back')}</a>
      </div>
      ${canConvert ? `<div class="card no-print"><h2>${t('convertToSale')}</h2>
        <div class="row">
          <label>${t('upfront')}<input id="q-upfront" type="number" min="0" step="0.01" value="0"></label>
          <label>${t('months')}<input id="q-months" type="number" min="1" max="60" value="1"></label>
          <button class="primary" id="q-convert" data-id="${q.id}">${t('convertToSale')}</button>
        </div>
        <p class="note">${t('convertNote')}</p></div>` : ''}`;
  }

  async function creditNotesView() {
    const d = await api('GET', '/api/credit-notes');
    const kpi = (label, value, tone) => `<div class="kpi${tone ? ' ' + tone : ''}"><b>${value}</b><span>${label}</span></div>`;
    return `<h1>${t('creditNotes')}</h1>
      <p class="lede">${t('creditNoteNote')}</p>
      <div class="kpis small">
        ${kpi(t('total'), money(d.summary.total))}
        ${kpi(t('appliedToDebts'), money(d.summary.applied))}
        ${kpi(t('creditLeft'), money(d.summary.left), d.summary.left > 0 ? 'warn' : '')}
        ${kpi(t('refunded'), money(d.summary.refunded))}
      </div>
      <div class="row no-print"><button class="primary" id="new-credit">${t('newCreditNote')}</button></div>
      <div id="form-slot"></div>
      <div class="card"><h2>${t('creditNotes')}</h2>
        ${table([
          { label: t('col_code'), get: (r) => r.code },
          { label: t('customer'), get: (r) => r.customer_name },
          { label: t('date'), get: (r) => r.biz_date },
          { label: t('reason'), get: (r) => r.reason || '—' },
          { label: t('total'), get: (r) => money(r.total) },
          { label: t('appliedToDebts'), get: (r) => money(r.applied) },
          { label: t('creditLeft'), get: (r) => money(r.left) },
          { label: t('status'), get: (r) => t('cn_' + r.status) },
          { label: '', html: (r) => (r.left > 0 ? `<button class="ghost credit-refund" data-id="${r.id}">${t('refund')}</button>` : '') },
        ], d.creditNotes)}
      </div>`;
  }

  async function recurringView() {
    const d = await api('GET', '/api/recurring');
    const kpi = (label, value, tone) => `<div class="kpi${tone ? ' ' + tone : ''}"><b>${value}</b><span>${label}</span></div>`;
    return `<h1>${t('recurring')}</h1>
      <p class="lede">${t('recurringNote')}</p>
      <div class="kpis small">
        ${kpi(t('activeTemplates'), d.activeCount)}
        ${kpi(t('dueNow'), d.dueCount, d.dueCount ? 'warn' : '')}
        ${kpi(t('today'), d.today)}
      </div>
      <div class="row no-print">
        <button class="primary" id="new-recurring">${t('newRecurring')}</button>
        <button class="ghost" id="run-recurring">${t('runDue')}</button>
      </div>
      <div id="form-slot"></div>
      <div class="card"><h2>${t('recurring')}</h2>
        ${table([
          { label: t('name'), get: (r) => r.name },
          { label: t('customer'), get: (r) => r.customer_name },
          { label: t('freq'), get: (r) => t('fq_' + r.freq) },
          { label: t('nextRun'), get: (r) => r.next_run },
          { label: t('lineTotal'), get: (r) => money(r.subtotal) },
          { label: t('runsDone'), get: (r) => r.runs },
          { label: t('status'), html: (r) => `<span class="risk ${r.active ? 'r0' : 'r2'}">${r.active ? t('active') : t('paused')}</span>` },
          { label: '', html: (r) => `<button class="ghost rec-toggle" data-id="${r.id}" data-active="${r.active}">${r.active ? t('pause') : t('resume')}</button>` },
        ], d.recurring)}
      </div>`;
  }

  async function cashflowView(params) {
    const weeks = [4, 8, 12].includes(Number(params.get('weeks'))) ? Number(params.get('weeks')) : 4;
    const d = await api('GET', `/api/reports/cashflow?weeks=${weeks}`);
    const kpi = (label, value, tone) => `<div class="kpi${tone ? ' ' + tone : ''}"><b>${value}</b><span>${label}</span></div>`;
    const reason = (r) => (r.code === 'long_overdue'
      ? `${t('lateDays')} ${r.params.days}`
      : `${t('onTimePct')} ${r.params.onTime}% (${r.params.settled})`);
    return `<h1>${t('cashflow')}</h1>
      <p class="lede">${t('cashflowNote')}</p>
      <div class="chips no-print">${[4, 8, 12].map((w) => `<a class="chip${w === weeks ? ' on' : ''}" href="#/cashflow?weeks=${w}">${w} ${t('weeks')}</a>`).join('')}</div>
      <div class="kpis small">
        ${kpi(t('openingCash'), money(d.openingCash))}
        ${kpi(t('expectedIn'), money(d.totals.expectedIn), 'good')}
        ${kpi(t('unlikelyIn'), money(d.totals.unlikelyIn), d.totals.unlikelyIn > 0 ? 'warn' : '')}
        ${kpi(t('suppliersOwed'), money(d.totals.payables), d.totals.payables > 0 ? 'warn' : '')}
        ${kpi(t('projectedClosing'), money(d.totals.closing), d.totals.closing < 0 ? 'warn' : 'good')}
      </div>
      <div class="card"><h2>${t('weekByWeek')}</h2>
        ${table([
          { label: t('week'), get: (w) => `${w.from} → ${w.to}` },
          { label: t('expectedIn'), get: (w) => money(w.inflow) },
          { label: t('suppliersOwed'), get: (w) => money(w.payables) },
          { label: t('projectedClosing'), get: (w) => money(w.closing) },
        ], d.weeks)}
      </div>
      <div class="card"><h2>${t('whereFrom')}</h2>
        <p class="note">${t('openingCash')} ${money(d.openingCash)} + ${t('expectedIn')} ${money(d.totals.expectedIn)} - ${t('suppliersOwed')} ${money(d.totals.payables)} = ${t('projectedClosing')} <b>${money(d.totals.closing)}</b></p>
        <p class="note">${t('reconcileNote')} ${money(d.totals.expectedIn)} + ${money(d.totals.unlikelyIn)} + ${money(d.totals.beyondHorizon)} = ${money(d.totals.expectedIn + d.totals.unlikelyIn + d.totals.beyondHorizon)}</p>
        <h3>${t('countedInstalments')}</h3>
        ${table([
          { label: t('sales'), get: (r) => r.saleCode },
          { label: t('customer'), get: (r) => r.customerName },
          { label: t('due'), get: (r) => r.dueDate },
          { label: t('amount'), get: (r) => money(r.amount) },
        ], d.weeks.flatMap((w) => w.counted))}
        <h3>${t('excludedInstalments')}</h3>
        ${d.arithmetic.excluded.length
          ? table([
            { label: t('sales'), get: (r) => r.saleCode },
            { label: t('customer'), get: (r) => r.customerName },
            { label: t('due'), get: (r) => r.dueDate },
            { label: t('amount'), get: (r) => money(r.amount) },
            { label: t('why'), get: (r) => reason(r.reason) },
          ], d.arithmetic.excluded)
          : `<p class="empty">${t('nothingExcluded')}</p>`}
        <p class="note">${t('lastInstalmentDate')} ${d.arithmetic.lastInstalmentDate || '—'} · ${t('lateLimit')} ${d.arithmetic.lateLimitDays} · ${t('onTimeFloor')} ${d.arithmetic.onTimeFloorPct}%</p>
      </div>`;
  }

  async function weeklyView() {
    const d = await api('GET', '/api/reports/weekly');
    // Isolate the sign and the digits so a right-to-left page does not render "-48%" as "48%-".
    const pct = (v) => (v === null ? '—' : `\u2066${v > 0 ? '+' : ''}${v}%\u2069`);
    const kpi = (label, value, note, tone) => `<div class="kpi${tone ? ' ' + tone : ''}"><b>${value}</b><span>${label}${note ? ` · ${note}` : ''}</span></div>`;
    return `<h1>${t('weekly')}</h1>
      <p class="lede">${t('weeklyNote')} ${d.period.from} → ${d.period.to} · ${t('previousWeek')} ${d.period.previous.from} → ${d.period.previous.to}</p>
      <div class="row no-print"><button class="ghost" onclick="window.print()">${t('print')}</button></div>
      <div class="kpis small">
        ${kpi(t('invoicedThisWeek'), money(d.money.invoiced), pct(d.comparison.invoiced))}
        ${kpi(t('collected'), money(d.money.collected), pct(d.comparison.collected), d.money.collected > 0 ? 'good' : '')}
        ${kpi(t('expensesMonth'), money(d.money.expenses), pct(d.comparison.expenses))}
        ${kpi(t('netCash'), money(d.money.netCash), pct(d.comparison.netCash), d.money.netCash < 0 ? 'warn' : 'good')}
        ${kpi(t('outstanding'), money(d.receivables.outstanding))}
        ${kpi(t('overdue'), money(d.receivables.overdue), '', d.receivables.overdue > 0 ? 'warn' : '')}
      </div>
      <div class="grid2">
        <div class="card"><h2>${t('customers')}</h2>
          <p class="note">${t('newCustomers')} ${d.customers.new} · ${t('activeCustomers')} ${d.customers.active} · ${t('averageInvoice')} ${money(d.customers.averageInvoice)}</p>
          <h3>${t('topCustomers')}</h3>
          ${table([
            { label: t('customer'), get: (r) => r.name },
            { label: t('sales'), get: (r) => r.invoices },
            { label: t('total'), get: (r) => money(r.total) },
          ], d.customers.top)}
          <h3>${t('lateCustomers')}</h3>
          ${table([
            { label: t('customer'), get: (r) => r.name },
            { label: t('overdue'), get: (r) => money(r.overdue) },
            { label: t('daysLate'), get: (r) => r.daysLate },
          ], d.customers.late)}
        </div>
        <div class="card"><h2>${t('receivablesTitle')}</h2>
          <p class="note">${t('newlyOverdue')} ${money(d.receivables.newlyOverdue)} (${d.receivables.newlyOverdueCount}) · ${t('dueNextWeek')} ${money(d.receivables.dueNextWeek)} (${d.receivables.dueNextWeekCount})</p>
          <h2>${t('stockTitle')}</h2>
          <p class="note">${t('stockValue')} ${money(d.stock.value)} · ${t('soldQty')} ${d.stock.soldQty} · ${t('boughtQty')} ${d.stock.boughtQty}</p>
          <h3>${t('lowStock')}</h3>
          ${table([
            { label: t('product'), get: (r) => r.name_ar || r.name },
            { label: t('col_stock'), get: (r) => r.stock },
            { label: t('reorder'), get: (r) => r.reorder_level },
          ], d.stock.lowStock)}
          <h2>${t('attention')}</h2>
          <p class="note">${t('recurringDue')} ${d.attention.recurringDue} · ${t('overLimitCount')} ${d.attention.overLimitCount} · ${t('lowStockCount')} ${d.attention.lowStockCount}</p>
          ${d.customers.overLimit.length ? table([
            { label: t('customer'), get: (r) => r.name },
            { label: t('creditLimit'), get: (r) => money(r.credit_limit) },
            { label: t('over'), get: (r) => money(r.over) },
          ], d.customers.overLimit) : `<p class="empty">${t('nothingOverLimit')}</p>`}
        </div>
      </div>`;
  }

  async function marginView(params) {
    const days = [30, 90, 365].includes(Number(params.get('days'))) ? Number(params.get('days')) : 90;
    const d = await api('GET', `/api/reports/margin?days=${days}`);
    const kpi = (label, value, tone) => `<div class="kpi${tone ? ' ' + tone : ''}"><b>${value}</b><span>${label}</span></div>`;
    return `<h1>${t('margin')}</h1>
      <p class="lede">${t('marginNote')} ${d.from} → ${d.to}</p>
      <div class="chips no-print">${[30, 90, 365].map((n) => `<a class="chip${n === days ? ' on' : ''}" href="#/margin?days=${n}">${n} ${t('days')}</a>`).join('')}</div>
      <div class="kpis small">
        ${kpi(t('revenue'), money(d.totals.revenue))}
        ${kpi(t('cost'), money(d.totals.cost))}
        ${kpi(t('margin'), money(d.totals.margin), 'good')}
        ${kpi(t('marginPct'), `\u2066${d.totals.marginPct}%\u2069`)}
        ${kpi(t('discountsGiven'), money(d.totals.discount), d.totals.discount > 0 ? 'warn' : '')}
      </div>
      <div class="card"><h2>${t('byProduct')}</h2>
        ${table([
          { label: t('product'), get: (r) => r.nameAr || r.name },
          { label: t('col_qty'), get: (r) => r.qty },
          { label: t('revenue'), get: (r) => money(r.revenue) },
          { label: t('cost'), get: (r) => money(r.cost) },
          { label: t('margin'), get: (r) => money(r.margin) },
          { label: t('marginPct'), get: (r) => `\u2066${r.marginPct}%\u2069` },
          { label: t('marginShare'), get: (r) => `\u2066${r.marginSharePct}%\u2069` },
          { label: t('discountsGiven'), get: (r) => money(r.discount) },
        ], d.products)}
      </div>
      <div class="card"><h2>${t('byCustomer')}</h2>
        ${table([
          { label: t('customer'), html: (r) => `<a href="#/customers/${r.id}">${esc(r.name)}</a>` },
          { label: t('sales'), get: (r) => r.invoices },
          { label: t('revenue'), get: (r) => money(r.revenue) },
          { label: t('margin'), get: (r) => money(r.margin) },
          { label: t('marginPct'), get: (r) => `\u2066${r.marginPct}%\u2069` },
          { label: t('discountsGiven'), get: (r) => money(r.discount) },
          { label: t('balance'), get: (r) => money(r.balance) },
        ], d.customers)}
      </div>`;
  }

  async function customersValueView(params) {
    const days = [90, 365, 3650].includes(Number(params.get('days'))) ? Number(params.get('days')) : 365;
    const d = await api('GET', `/api/reports/customers-value?days=${days}`);
    const kpi = (label, value, tone) => `<div class="kpi${tone ? ' ' + tone : ''}"><b>${value}</b><span>${label}</span></div>`;
    const badge = (v) => `<span class="risk ${v === 'loss' ? 'r2' : v === 'thin' ? 'r1' : 'r0'}">${t('cv_' + v)}</span>`;
    return `<h1>${t('customersValue')}</h1>
      <p class="lede">${t('customersValueNote')} ${d.from} → ${d.to} · ${t('costOfMoney')} ${d.costOfMoneyRate}%</p>
      <div class="chips no-print">${[90, 365, 3650].map((n) => `<a class="chip${n === days ? ' on' : ''}" href="#/customers-value?days=${n}">${n} ${t('days')}</a>`).join('')}</div>
      <div class="kpis small">
        ${kpi(t('revenue'), money(d.totals.revenue))}
        ${kpi(t('contribution'), money(d.totals.contribution), 'good')}
        ${kpi(t('discountsGiven'), money(d.totals.discount), d.totals.discount > 0 ? 'warn' : '')}
        ${kpi(t('creditCost'), money(d.totals.creditCost), d.totals.creditCost > 0 ? 'warn' : '')}
        ${kpi(t('lossCustomers'), d.totals.loss, d.totals.loss > 0 ? 'warn' : '')}
      </div>
      <div class="card"><h2>${t('byCustomer')}</h2>
        ${table([
          { label: t('customer'), html: (r) => `<a href="#/customers/${r.id}">${esc(r.name)}</a>` },
          { label: t('revenue'), get: (r) => money(r.revenue) },
          { label: t('grossMargin'), get: (r) => money(r.gross) },
          { label: t('discountsGiven'), get: (r) => money(r.discount) },
          { label: t('returnedValue'), get: (r) => money(r.returned) },
          { label: t('avgDaysLate'), get: (r) => r.avgDaysLate },
          { label: t('creditCost'), get: (r) => money(r.creditCost) },
          { label: t('contribution'), get: (r) => money(r.contribution) },
          { label: t('contributionPct'), get: (r) => `\u2066${r.contributionPct}%\u2069` },
          { label: t('status'), html: (r) => badge(r.verdict) },
        ], d.customers)}
        <p class="note">${t('contributionNote')}</p>
      </div>`;
  }

  async function supplierPricesView() {
    const d = await api('GET', '/api/reports/supplier-prices');
    const kpi = (label, value, tone) => `<div class="kpi${tone ? ' ' + tone : ''}"><b>${value}</b><span>${label}</span></div>`;
    const arrow = (v) => (v === null ? '—' : `<span class="risk ${v > 0 ? 'r2' : v < 0 ? 'r0' : 'r1'}">${v > 0 ? '+' : ''}${v}%</span>`);
    return `<h1>${t('supplierPrices')}</h1>
      <p class="lede">${t('supplierPricesNote')}</p>
      <div class="kpis small">
        ${kpi(t('productsTracked'), d.totals.products)}
        ${kpi(t('severalSuppliers'), d.totals.withSeveralSuppliers)}
        ${kpi(t('pricesRising'), d.totals.rising, d.totals.rising ? 'warn' : '')}
        ${kpi(t('pricesFalling'), d.totals.falling, d.totals.falling ? 'good' : '')}
      </div>
      ${d.products.map((p) => `<div class="card"><h2>${esc(p.nameAr || p.name)} <span class="note-inline">${esc(p.sku)}</span></h2>
        <p class="note">${t('lastPaid')} ${money(p.lastPaid || 0)} ${p.lastSupplier ? '· ' + esc(p.lastSupplier) : ''} · ${t('changeVsBefore')} ${arrow(p.changePct)}${p.spread > 0 ? ` · ${t('spread')} ${money(p.spread)}` : ''}</p>
        ${table([
          { label: t('col_supplier'), get: (r) => r.name },
          { label: t('lastPrice'), get: (r) => money(r.lastPrice) },
          { label: t('previousPrice'), get: (r) => (r.previousPrice === null ? '—' : money(r.previousPrice)) },
          { label: t('change'), html: (r) => arrow(r.changePct) },
          { label: t('lastBought'), get: (r) => r.lastDate },
          { label: t('purchasesCount'), get: (r) => r.times },
          { label: t('lowest'), get: (r) => money(r.minPrice) },
          { label: t('highest'), get: (r) => money(r.maxPrice) },
        ], p.suppliers)}
      </div>`).join('')}`;
  }

  async function targetsView() {
    const d = await api('GET', '/api/targets?months=6');
    const m = d.month;
    const kpi = (label, value, tone) => `<div class="kpi${tone ? ' ' + tone : ''}"><b>${value}</b><span>${label}</span></div>`;
    const progress = (done, goal) => {
      const pct = goal > 0 ? Math.min(100, Math.round((done / goal) * 100)) : 0;
      return `<p class="note">\u2066${money(done)} / ${money(goal)} — ${pct}%\u2069</p>`;
    };
    return `<h1>${t('targets')}</h1>
      <p class="lede">${t('targetsNote')} ${m.period} · ${t('daysLeft')} ${m.daysLeft}</p>
      <div class="kpis small">
        ${kpi(t('salesTarget'), money(m.salesTarget))}
        ${kpi(t('achieved'), money(m.invoiced), m.onTrack === false ? 'warn' : 'good')}
        ${kpi(t('ofTarget'), m.salesPct === null ? '—' : `${m.salesPct}%`)}
        ${kpi(t('projected'), money(m.salesProjection), m.salesProjection < m.salesTarget && m.salesTarget > 0 ? 'warn' : '')}
        ${kpi(t('perDayNeeded'), money(m.salesPerDayNeeded))}
      </div>
      <div class="card"><h2>${t('salesTarget')}</h2>
        ${progress(m.invoiced, m.salesTarget)}
        <p class="note">${t('shouldBeByToday')} ${money(m.expectedToDate)} · ${t('perDayNeeded')} ${money(m.salesPerDayNeeded)}</p>
        <h2>${t('collectionTarget')}</h2>
        ${progress(m.collected, m.collectionTarget)}
        <p class="note">${t('perDayNeeded')} ${money(m.collectionPerDayNeeded)}</p>
      </div>
      <div class="row no-print"><button class="primary" id="set-target">${t('setTarget')}</button></div>
      <div id="form-slot"></div>
      <div class="card"><h2>${t('targetHistory')}</h2>
        ${table([
          { label: t('month'), get: (r) => r.period },
          { label: t('salesTarget'), get: (r) => (r.salesTarget ? money(r.salesTarget) : '—') },
          { label: t('invoicedThisWeek'), get: (r) => money(r.invoiced) },
          { label: t('ofTarget'), get: (r) => (r.salesPct === null ? '—' : `\u2066${r.salesPct}%\u2069`) },
          { label: t('collected'), get: (r) => money(r.collected) },
          { label: t('collectionTarget'), get: (r) => (r.collectionTarget ? money(r.collectionTarget) : '—') },
        ], d.history)}
      </div>`;
  }

  async function alertsView() {
    const d = await api('GET', '/api/alerts');
    const kpi = (label, value, tone) => `<div class="kpi${tone ? ' ' + tone : ''}"><b>${value}</b><span>${label}</span></div>`;
    // Each alert says what happened and what it costs, in the reader's language, from its code.
    const sentence = (a) => {
      const m = (v) => money(v);
      switch (a.code) {
        case 'over_limit': return `${a.subject} — ${t('al_over_limit')} ${m(a.amount)} (${m(a.balance)} / ${m(a.limit)})`;
        case 'near_limit': return `${a.subject} — ${t('al_near_limit')} ${m(a.amount)}`;
        case 'overdue_30': return `${a.subject} — ${m(a.amount)} ${t('al_overdue')} ${a.days} ${t('days')}`;
        case 'overdue_7': return `${a.subject} — ${m(a.amount)} ${t('al_overdue')} ${a.days} ${t('days')}`;
        case 'out_of_stock': return `${a.subject} — ${t('al_out_of_stock')}`;
        case 'low_stock': return `${a.subject} — ${t('al_low_stock')} ${a.amount} / ${a.limit}`;
        case 'recurring_due': return `${a.subject} — ${t('al_recurring_due')} (${a.count})`;
        case 'supplier_due': return `${a.subject} — ${m(a.amount)} ${t('al_supplier_due')} ${a.days} ${t('days')}`;
        case 'target_behind': return `${a.subject} — ${t('al_target_behind')} ${m(a.amount)}`;
        default: return `${a.subject} — ${a.code}`;
      }
    };
    const section = (severity, title) => {
      const rows = d.alerts.filter((a) => a.severity === severity);
      return `<div class="card"><h2>${title} <span class="note-inline">${rows.length}</span></h2>
        ${rows.length ? table([
          { label: t('alert'), get: (a) => sentence(a) },
          { label: '', html: (a) => `<a class="ghost" href="${esc(a.href)}">${t('open')}</a>` },
        ], rows) : `<p class="empty">${t('nothingHere')}</p>`}
      </div>`;
    };
    return `<h1>${t('alerts')}</h1>
      <p class="lede">${t('alertsNote')} ${d.today}</p>
      <div class="kpis small">
        ${kpi(t('severityHigh'), d.counts.high, d.counts.high ? 'warn' : 'good')}
        ${kpi(t('severityMedium'), d.counts.medium)}
        ${kpi(t('severityLow'), d.counts.low)}
      </div>
      ${section('high', t('severityHigh'))}
      ${section('medium', t('severityMedium'))}
      ${section('low', t('severityLow'))}`;
  }

  // ---------- router ----------
  async function render() {
    applyLang();
    const hash = location.hash || '#/';
    const [pathPart, query] = hash.slice(1).split('?');
    const params = new URLSearchParams(query || '');
    const parts = pathPart.split('/').filter(Boolean);

    if (!state.user) {
      app.innerHTML = loginView(parts[0] === 'register' ? 'register' : 'login');
      wireAuth();
      return;
    }
    let content = '';
    try {
      if (state.user.role === 'customer') content = await portalView();
      else if (state.user.role === 'vendor') content = await vendorPortalView();
      else if (!parts.length) content = await dashboardView(params);
      else if (parts[0] === 'customers' && parts[1]) content = await customerView(parts[1]);
      else if (parts[0] === 'customers') content = await customersView(params);
      else if (parts[0] === 'products') content = await productsView();
      else if (parts[0] === 'sales' && parts[2] === 'invoice') content = await invoiceView(parts[1]);
      else if (parts[0] === 'sales' && parts[1]) content = await saleView(parts[1]);
      else if (parts[0] === 'sales') content = await salesView();
      else if (parts[0] === 'payments') content = await paymentsView();
      else if (parts[0] === 'quotes' && parts[1]) content = await quoteView(parts[1]);
      else if (parts[0] === 'quotes') content = await quotesView();
      else if (parts[0] === 'credits') content = await creditNotesView();
      else if (parts[0] === 'recurring') content = await recurringView();
      else if (parts[0] === 'suppliers') content = await suppliersView();
      else if (parts[0] === 'reports') content = await reportsView(params);
      else if (parts[0] === 'cashflow') content = await cashflowView(params);
      else if (parts[0] === 'weekly') content = await weeklyView();
      else if (parts[0] === 'margin') content = await marginView(params);
      else if (parts[0] === 'customers-value') content = await customersValueView(params);
      else if (parts[0] === 'reminders') content = await remindersView();
      else if (parts[0] === 'books') content = await booksView(params);
      else if (parts[0] === 'latefees') content = await lateFeesView();
      else if (parts[0] === 'library') content = await libraryView();
      else if (parts[0] === 'supplier-prices') content = await supplierPricesView();
      else if (parts[0] === 'targets') content = await targetsView();
      else if (parts[0] === 'alerts') content = await alertsView();
      else if (parts[0] === 'settings') content = await settingsView();
      else if (parts[0] === 'diagram') content = diagramView();
      else content = await dashboardView();
    } catch (e) {
      content = `<div class="card"><h2>${esc(e.message)}</h2><p class="note">${esc(JSON.stringify(e.payload || {}))}</p></div>`;
    }
    app.innerHTML = shell(content);
    wire();
  }

  function wireAuth() {
    const form = document.getElementById('auth-form');
    const demoButton = document.getElementById('demo-login');
    if (demoButton) demoButton.addEventListener('click', async () => {
      demoButton.disabled = true;
      try {
        const res = await api('POST', '/api/auth/demo-login', {});
        if (!res.demo || res.user?.email?.toLowerCase() !== 'demo@creditledger.local' || res.user?.role !== 'owner') {
          throw new Error('demo_account_mismatch');
        }
        state.user = res.user;
        state.demo = true;
        state.currency = res.user.currency || 'EGP';
        state.lang = res.user.lang || state.lang;
        toast(`${res.user.name}`);
        location.hash = '#/';
        render();
      } catch (e) { toast(e.payload ? e.payload.code : e.message, 'err'); }
      finally { demoButton.disabled = false; }
    });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      try {
        const isReg = location.hash.includes('register');
        const res = await api('POST', isReg ? '/api/auth/register' : '/api/auth/login', data);
        state.user = res.user;
        state.demo = !!res.demo;
        state.currency = res.user.currency || 'EGP';
        state.lang = res.user.lang || state.lang;
        toast(`${res.user.name}`);
        location.hash = '#/';
        render();
      } catch (e) { toast(e.payload ? e.payload.code : e.message, 'err'); }
    });
  }

  function formSlot(html) { document.getElementById('form-slot').innerHTML = html; }

  function wire() {
    const navOpen = document.getElementById('nav-open');
    const mobileNav = document.getElementById('mobile-nav');
    const navBackdrop = document.getElementById('nav-backdrop');
    const navClose = document.getElementById('nav-close');
    if (navOpen && mobileNav && navBackdrop) {
      const setNavOpen = (open) => {
        mobileNav.hidden = !open;
        navBackdrop.hidden = !open;
        navOpen.setAttribute('aria-expanded', String(open));
        if (open) navClose?.focus();
        else navOpen.focus();
      };
      navOpen.onclick = () => setNavOpen(true);
      navClose.onclick = () => setNavOpen(false);
      navBackdrop.onclick = () => setNavOpen(false);
      mobileNav.querySelectorAll('a').forEach((link) => { link.onclick = () => setNavOpen(false); });
      document.onkeydown = (ev) => { if (ev.key === 'Escape' && !mobileNav.hidden) setNavOpen(false); };
    } else {
      document.onkeydown = null;
    }
    const langBtn = document.getElementById('lang');
    if (langBtn) langBtn.onclick = async () => { state.lang = state.lang === 'ar' ? 'en' : 'ar'; if (state.user) await api('PATCH', '/api/auth/me', { lang: state.lang }).catch(() => {}); render(); };
    const lang2 = document.getElementById('lang2');
    if (lang2) lang2.onclick = async () => { state.lang = state.lang === 'ar' ? 'en' : 'ar'; await api('PATCH', '/api/auth/me', { lang: state.lang }).catch(() => {}); render(); };
    const dr = document.getElementById('demo-reset');
    if (dr) dr.onclick = async () => {
      try { await api('POST', '/api/demo/reset', {}); toast(state.lang === 'ar' ? 'رجعت البيانات' : 'Data reset'); state.user = null; render(); }
      catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
    };
    const out = document.getElementById('logout');
    if (out) out.onclick = async () => { await api('POST', '/api/auth/logout', {}); state.user = null; render(); };

    const search = document.getElementById('search');
    if (search) search.oninput = () => { clearTimeout(search._t); search._t = setTimeout(() => { location.hash = `#/customers?q=${encodeURIComponent(search.value)}`; }, 250); };

    const st = document.getElementById('set-target');
    if (st) st.onclick = async () => {
      const cur = await api('GET', '/api/targets');
      const m = cur.month;
      formSlot(`<form class="card" id="target-form"><h2>${t('setTarget')} ${m.period}</h2>
        <label>${t('salesTarget')}<input name="salesTarget" type="number" min="0" step="100" value="${m.salesTarget}"></label>
        <label>${t('collectionTarget')}<input name="collectionTarget" type="number" min="0" step="100" value="${m.collectionTarget}"></label>
        <button class="primary" type="submit">${t('save')}</button></form>`);
      const f = document.getElementById('target-form');
      f.onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(f);
        try {
          await api('POST', '/api/targets', { period: m.period, salesTarget: Number(fd.get('salesTarget') || 0), collectionTarget: Number(fd.get('collectionTarget') || 0) });
          toast(t('save')); render();
        } catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
      };
    };
    const nq = document.getElementById('new-quote');
    if (nq) nq.onclick = async () => {
      const { form, lines } = await lineForm({
        id: 'quote-form', title: t('newQuote'), submitKey: 'save',
        extraFields: `<label>${t('validUntil')}<input name="validUntil" type="date" value="${localDay(14)}"></label>
          <label>${t('note')}<input name="note"></label>`,
      });
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(form);
        try {
          const res = await api('POST', '/api/quotes', { customerId: Number(fd.get('customerId')), items: lines(), validUntil: fd.get('validUntil'), note: fd.get('note') });
          toast(t('save'));
          location.hash = `#/quotes/${res.id}`;
        } catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
      };
    };
    document.querySelectorAll('.quote-status').forEach((b) => {
      b.onclick = async () => {
        try { await api('POST', `/api/quotes/${b.dataset.id}/status`, { status: b.dataset.status }); toast(t('save')); render(); }
        catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
      };
    });
    const qc = document.getElementById('q-convert');
    if (qc) qc.onclick = async () => {
      try {
        const res = await api('POST', `/api/quotes/${qc.dataset.id}/convert`, {
          paidUpfront: Number(document.getElementById('q-upfront').value || 0),
          months: Number(document.getElementById('q-months').value || 1),
        });
        toast(t('save'));
        location.hash = `#/sales/${res.sale.sale.id}`;
      } catch (e) {
        const p = e.payload || {};
        toast(p.code === 'credit_limit_exceeded' ? `${p.code}: ${money(p.params.available)}` : (p.code || e.message), 'err');
      }
    };
    const ncn = document.getElementById('new-credit');
    if (ncn) ncn.onclick = async () => {
      const cs = await api('GET', '/api/customers');
      formSlot(`<form class="card" id="credit-form"><h2>${t('newCreditNote')}</h2>
        <label>${t('customer')}<select name="customerId" required>${cs.customers.map((c) => `<option value="${c.id}">${esc(c.name)} — ${money(c.balance)}</option>`).join('')}</select></label>
        <label>${t('amountBeforeVat')}<input name="net" type="number" min="0.01" step="0.01" required></label>
        <label>${t('reason')}<input name="reason"></label>
        <button class="primary" type="submit">${t('save')}</button></form>`);
      const f = document.getElementById('credit-form');
      f.onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(f);
        try { await api('POST', '/api/credit-notes', { customerId: Number(fd.get('customerId')), net: Number(fd.get('net')), reason: fd.get('reason') }); toast(t('save')); render(); }
        catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
      };
    };
    document.querySelectorAll('.credit-refund').forEach((b) => {
      b.onclick = async () => {
        try { const res = await api('POST', `/api/credit-notes/${b.dataset.id}/refund`, { method: 'cash' }); toast(`${t('refund')} ${money(res.refunded)}`); render(); }
        catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
      };
    });
    const nr = document.getElementById('new-recurring');
    if (nr) nr.onclick = async () => {
      const { form, lines } = await lineForm({
        id: 'recurring-form', title: t('newRecurring'), submitKey: 'save',
        extraFields: `<label>${t('name')}<input name="name" placeholder="${t('name')}"></label>
          <label>${t('freq')}<select name="freq"><option value="monthly">${t('fq_monthly')}</option><option value="weekly">${t('fq_weekly')}</option></select></label>
          <label>${t('nextRun')}<input name="nextRun" type="date" value="${localDay()}"></label>
          <label>${t('months')}<input name="months" type="number" min="1" max="60" value="1"></label>`,
      });
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(form);
        try {
          await api('POST', '/api/recurring', {
            customerId: Number(fd.get('customerId')), name: fd.get('name'), freq: fd.get('freq'),
            nextRun: fd.get('nextRun'), months: Number(fd.get('months') || 1), items: lines(),
          });
          toast(t('save')); render();
        } catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
      };
    };
    document.querySelectorAll('.rec-toggle').forEach((b) => {
      b.onclick = async () => {
        try { await api('PATCH', `/api/recurring/${b.dataset.id}`, { active: b.dataset.active !== '1' }); toast(t('save')); render(); }
        catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
      };
    });
    const rr = document.getElementById('run-recurring');
    if (rr) rr.onclick = async () => {
      try {
        const res = await api('POST', '/api/recurring/run', {});
        if (res.failed.length) toast(`${res.failed[0].error.code} - ${res.failed[0].name}`, 'err');
        else toast(`${t('createdInvoices')} ${res.created.length}`);
        render();
      } catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
    };

    const nc = document.getElementById('new-customer');
    if (nc) nc.onclick = () => { formSlot(`<form class="card" id="customer-form">
      <label>${t('name')}<input name="name" required></label>
      <label>${t('phone')}<input name="phone"></label>
      <label>${t('creditLimit')}<input name="creditLimit" type="number" min="0" step="0.01" value="0"></label>
      <button class="primary" type="submit">${t('save')}</button></form>`); wireCustomerForm(); };

    document.querySelectorAll('.pay').forEach((b) => { b.onclick = () => payPrompt({ customerId: Number(b.dataset.id) }); });
    const pi = document.getElementById('print-invoice');
    if (pi) pi.onclick = () => window.print();
    const pr = document.getElementById('print-statement');
    if (pr) pr.onclick = () => window.print();
    const pc = document.getElementById('pay-customer');
    if (pc) pc.onclick = () => payPrompt({ customerId: Number(location.hash.split('/')[2]) });

    const np = document.getElementById('new-product');
    if (np) np.onclick = () => { formSlot(`<form class="card" id="product-form">
      <label>${t('sku')}<input name="sku" required></label>
      <label>${t('barcode')}<input name="barcode" inputmode="numeric"></label>
      <label>${t('product')}<input name="name" required></label>
      <label>${t('nameAr')}<input name="nameAr"></label>
      <label>${t('cost')}<input name="costPrice" type="number" min="0" step="0.01" required></label>
      <label>${t('price')}<input name="salePrice" type="number" min="0" step="0.01" required></label>
      <label>${t('qty')}<input name="stock" type="number" min="0" step="0.01" value="0"></label>
      <label>${t('reorder')}<input name="reorderLevel" type="number" min="0" step="0.01" value="0"></label>
      <button class="primary" type="submit">${t('save')}</button></form>`); wireProductForm(); };

    document.querySelectorAll('.adj').forEach((b) => { b.onclick = () => {
      const qty = prompt(state.lang === 'ar' ? 'الكمية (بالسالب للخصم)' : 'Quantity (negative to remove)');
      if (!qty) return;
      api('POST', `/api/products/${b.dataset.id}/adjust`, { qty: Number(qty), reason: 'adjustment' })
        .then(() => { toast(t('save')); render(); }).catch((e) => toast(e.payload ? e.payload.code : e.message, 'err'));
    }; });

    const ns = document.getElementById('new-sale');
    if (ns) ns.onclick = () => newSaleForm();
    const nsup = document.getElementById('new-supplier');
    if (nsup) nsup.onclick = () => { formSlot(`<form class="card" id="supplier-form">
      <label>${t('name')}<input name="name" required></label><label>${t('phone')}<input name="phone"></label>
      <button class="primary" type="submit">${t('save')}</button></form>`); wireSupplierForm(); };

    document.querySelectorAll('.pay-sup').forEach((b) => { b.onclick = () => paySupplier(Number(b.dataset.id)); });
    document.querySelectorAll('.sup-portal').forEach((b) => { b.onclick = () => supplierPortalForm(Number(b.dataset.id)); });
    const npur = document.getElementById('new-purchase');
    if (npur) npur.onclick = () => newPurchaseForm();

    document.querySelectorAll('.run').forEach((b) => { b.onclick = () => runEntry(b.dataset.id); });
    document.querySelectorAll('.csv').forEach((a) => { a.onclick = (ev) => {
      ev.preventDefault();
      const qs = new URLSearchParams();
      document.querySelectorAll(`[data-entry="${a.dataset.id}"][data-param]`).forEach((i) => { if (i.value) qs.set(i.dataset.param, i.value); });
      location.href = `/api/library/${a.dataset.id}.csv?${qs}`;
    }; });

    document.querySelectorAll('[data-log]').forEach((a) => { a.onclick = () => {
      try { api('POST', '/api/reminders/log', JSON.parse(a.dataset.log)).then(() => toast(t('markSent'))).catch(() => {}); } catch { /* ignore */ }
    }; });
    const impFile = document.getElementById('import-file');
    const impCsv = document.getElementById('import-csv');
    const impKind = document.getElementById('import-kind');
    if (impFile && impCsv) {
      impFile.onchange = async () => {
        const f = impFile.files && impFile.files[0];
        const label = document.getElementById('import-file-name');
        if (f) { impCsv.value = await f.text(); if (label) label.textContent = f.name; }
        else if (label) label.textContent = t('noFile');
      };
    }
    const impPreview = document.getElementById('import-preview');
    if (impPreview) impPreview.onclick = async () => {
      const box = document.getElementById('import-result');
      const apply = document.getElementById('import-apply');
      try {
        const p = await api('POST', '/api/import/preview', { kind: impKind.value, csv: impCsv.value });
        const reasons = {};
        p.skipped.forEach((s) => { reasons[s.reason] = (reasons[s.reason] || 0) + 1; });
        box.innerHTML = `<p class="note">${t('willCreate')}: ${p.willCreate} · ${t('willSkip')}: ${p.willSkip}${p.skipped.length ? ` (${Object.entries(reasons).map(([k, n]) => `${k} ${n}`).join(' · ')})` : ''}</p>`
          + table([{ label: t('name'), get: (r) => r.name }, { label: t('phone'), get: (r) => r.phone || r.sku }, { label: t('amount'), get: (r) => money(r.creditLimit || r.salePrice) }], p.toCreate.slice(0, 20));
        apply.disabled = !p.willCreate;
      } catch (e) { box.innerHTML = `<p class="err">${esc((e.payload && e.payload.code) || e.message)}</p>`; apply.disabled = true; }
    };
    const impApply = document.getElementById('import-apply');
    if (impApply) impApply.onclick = async () => {
      try {
        const r = await api('POST', '/api/import/apply', { kind: impKind.value, csv: impCsv.value });
        toast(`${t('importDone')}: ${r.created}`);
        render();
      } catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
    };
    const of = document.getElementById('opening-form');
    if (of) of.onsubmit = async (ev) => {
      ev.preventDefault();
      try { await api('POST', '/api/books/opening', Object.fromEntries(new FormData(of))); toast(t('save')); render(); }
      catch (e) { toast(e.payload ? e.payload.code : e.message, 'err'); }
    };
    const af = document.getElementById('apply-fees');
    if (af) af.onclick = async () => {
      af.disabled = true;
      try { const r = await api('POST', '/api/late-fees/apply', {}); toast(`${t('feesApplied')}: ${money(r.total)}`); render(); }
      catch (e) { af.disabled = false; toast(e.payload ? e.payload.code : e.message, 'err'); }
    };
    const sf = document.getElementById('settings-form');
    if (sf) sf.onsubmit = async (ev) => {
      ev.preventDefault();
      try { await api('PATCH', '/api/settings', Object.fromEntries(new FormData(sf))); toast(t('save')); render(); }
      catch (e) { toast(e.payload ? e.payload.code : e.message, 'err'); }
    };
    const uf = document.getElementById('user-form');
    if (uf) uf.onsubmit = async (ev) => {
      ev.preventDefault();
      try { await api('POST', '/api/users', Object.fromEntries(new FormData(uf))); toast(t('save')); render(); }
      catch (e) { toast(e.payload ? e.payload.code : e.message, 'err'); }
    };
  }

  function wireCustomerForm() {
    const f = document.getElementById('customer-form');
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      try { await api('POST', '/api/customers', Object.fromEntries(new FormData(f))); toast(t('save')); render(); }
      catch (e) { toast(e.payload ? e.payload.code : e.message, 'err'); }
    };
  }
  function wireProductForm() {
    const f = document.getElementById('product-form');
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      try { await api('POST', '/api/products', Object.fromEntries(new FormData(f))); toast(t('save')); render(); }
      catch (e) { toast(e.payload ? e.payload.code : e.message, 'err'); }
    };
  }
  function wireSupplierForm() {
    const f = document.getElementById('supplier-form');
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      try { await api('POST', '/api/suppliers', Object.fromEntries(new FormData(f))); toast(t('save')); render(); }
      catch (e) { toast(e.payload ? e.payload.code : e.message, 'err'); }
    };
  }

  function payPrompt({ customerId }) {
    formSlot(`<form class="card" id="pay-form">
      <label>${t('amount')}<input name="amount" type="number" min="0.01" step="0.01" required></label>
      <label>${t('date')}<input name="paidAt" type="date" value="${localDay()}"></label>
      <label>${t('method')}<select name="method"><option value="cash">${t('cash')}</option><option value="bank">${t('bank')}</option><option value="wallet">${t('wallet')}</option><option value="cheque">${t('cheque')}</option></select></label>
      <button class="primary" type="submit">${t('save')}</button></form>`);
    const f = document.getElementById('pay-form');
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        await api('POST', '/api/payments', { customerId, ...Object.fromEntries(new FormData(f)) });
        toast(t('save')); render();
      } catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
    };
  }

  async function newSaleForm() {
    const [{ customers }, { products }, { business }] = await Promise.all([
      api('GET', '/api/customers'), api('GET', '/api/products'), api('GET', '/api/settings'),
    ]);
    const vatRate = Number(business.vat_rate || 0);
    formSlot(`<form class="card" id="sale-form">
      <label>${t('customer')}<select name="customerId" required>${customers.map((c) => `<option value="${c.id}">${esc(c.name)} — ${money(c.credit_limit - c.balance)}</option>`).join('')}</select></label>
      <div class="lines">
        ${[0, 1, 2].map((i) => `<div class="line">
          <select name="product${i}"><option value="">—</option>${products.map((p) => `<option value="${p.id}" data-price="${p.sale_price}">${esc(p.name)} (${p.stock})</option>`).join('')}</select>
          <input name="qty${i}" type="number" min="0" step="0.01" value="0" placeholder="${t('qty')}">
          <input name="price${i}" type="number" min="0" step="0.01" placeholder="${t('price')}">
        </div>`).join('')}
      </div>
      <label>${t('upfront')}<input name="paidUpfront" type="number" min="0" step="0.01" value="0"></label>
      <label>${t('months')}<input name="months" type="number" min="1" max="60" value="3"></label>
      <p class="note" id="sale-preview"></p>
      <button class="primary" type="submit">${t('save')}</button></form>`);
    const f = document.getElementById('sale-form');
    const preview = document.getElementById('sale-preview');
    const recalc = () => {
      let subtotal = 0;
      for (const i of [0, 1, 2]) {
        const qty = Number(f.querySelector(`[name="qty${i}"]`).value || 0);
        const price = Number(f.querySelector(`[name="price${i}"]`).value || 0);
        subtotal += qty * price;
      }
      const vat = Math.round(subtotal * (vatRate / 100) * 100) / 100;
      preview.textContent = `${state.lang === 'ar' ? 'قبل الضريبة' : 'Subtotal'} ${money(subtotal)}`
        + (vatRate ? ` · ${state.lang === 'ar' ? 'ضريبة' : 'VAT'} ${vatRate}% ${money(vat)}` : '')
        + ` · ${t('total')} ${money(subtotal + vat)}`;
    };
    f.addEventListener('input', recalc);
    f.querySelectorAll('select').forEach((sel) => {
      sel.onchange = () => {
        const opt = sel.selectedOptions[0];
        const priceInput = sel.parentElement.querySelector('input[name^="price"]');
        if (opt && opt.dataset.price && priceInput && !priceInput.value) priceInput.value = opt.dataset.price;
        recalc();
      };
    });
    recalc();
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(f);
      const items = [0, 1, 2].map((i) => ({ productId: fd.get(`product${i}`), qty: fd.get(`qty${i}`), unitPrice: fd.get(`price${i}`) }))
        .filter((l) => l.productId && Number(l.qty) > 0);
      try {
        const res = await api('POST', '/api/sales', {
          customerId: Number(fd.get('customerId')), items,
          paidUpfront: Number(fd.get('paidUpfront') || 0), months: Number(fd.get('months') || 1),
        });
        toast(t('save'));
        location.hash = `#/sales/${res.sale.id}`;
      } catch (e) {
        const p = e.payload || {};
        toast(p.code === 'credit_limit_exceeded' ? `${p.code}: ${money(p.params.available)} ${t('available')}` : (p.code || e.message), 'err');
      }
    };
  }

  function supplierPortalForm(supplierId) {
    formSlot(`<form class="card" id="sup-portal-form">
      <label>${t('phone')}<input name="phone" required></label>
      <label>${t('password')}<input name="password" type="password" minlength="8" required></label>
      <button class="primary" type="submit">${t('save')}</button></form>`);
    const f = document.getElementById('sup-portal-form');
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      try { await api('POST', `/api/suppliers/${supplierId}/portal`, Object.fromEntries(new FormData(f))); toast(t('save')); render(); }
      catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
    };
  }

  async function paySupplier(supplierId) {
    formSlot(`<form class="card" id="sup-pay-form">
      <label>${t('amount')}<input name="amount" type="number" min="0.01" step="0.01" required></label>
      <label>${t('date')}<input name="paidAt" type="date" value="${localDay()}"></label>
      <label>${t('method')}<select name="method"><option value="cash">${t('cash')}</option><option value="bank">${t('bank')}</option><option value="wallet">${t('wallet')}</option><option value="cheque">${t('cheque')}</option></select></label>
      <button class="primary" type="submit">${t('save')}</button></form>`);
    const f = document.getElementById('sup-pay-form');
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      try { await api('POST', `/api/suppliers/${supplierId}/payments`, Object.fromEntries(new FormData(f))); toast(t('save')); render(); }
      catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
    };
  }

  async function newPurchaseForm() {
    const [{ suppliers }, { products }] = await Promise.all([api('GET', '/api/suppliers'), api('GET', '/api/products')]);
    formSlot(`<form class="card" id="purchase-form">
      <label>${t('suppliers')}<select name="supplierId" required>${suppliers.map((s) => `<option value="${s.id}">${esc(s.name)} — ${money(s.owed)}</option>`).join('')}</select></label>
      <div class="lines">${[0, 1, 2].map((i) => `<div class="line">
        <select name="product${i}"><option value="">—</option>${products.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
        <input name="qty${i}" type="number" min="0" step="0.01" value="0" placeholder="${t('qty')}">
        <input name="price${i}" type="number" min="0" step="0.01" placeholder="${t('cost')}">
      </div>`).join('')}</div>
      <label>${t('upfront')}<input name="paid" type="number" min="0" step="0.01" value="0"></label>
      <label>${t('date')}<input name="date" type="date" value="${localDay()}"></label>
      <button class="primary" type="submit">${t('save')}</button></form>`);
    const f = document.getElementById('purchase-form');
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(f);
      const items = [0, 1, 2].map((i) => ({ productId: fd.get(`product${i}`), qty: fd.get(`qty${i}`), unitPrice: fd.get(`price${i}`) }))
        .filter((l) => l.productId && Number(l.qty) > 0);
      try {
        await api('POST', '/api/purchases', { supplierId: Number(fd.get('supplierId')), items, paid: Number(fd.get('paid') || 0), date: fd.get('date') });
        toast(t('save')); render();
      } catch (e) { toast((e.payload && e.payload.code) || e.message, 'err'); }
    };
  }

  async function runEntry(id) {
    const params = {};
    document.querySelectorAll(`[data-entry="${id}"][data-param]`).forEach((i) => { if (i.value) params[i.dataset.param] = i.value; });
    const box = document.getElementById(`res-${id}`);
    box.innerHTML = '…';
    try {
      const res = await api('POST', `/api/library/${id}/run`, { params });
      box.innerHTML = table(res.columns.map((c) => ({ label: colLabel(c), key: c })), res.rows) + (res.truncated ? '<p class="note">500 rows</p>' : '');
    } catch (e) {
      box.innerHTML = `<p class="err">${esc((e.payload && e.payload.code) || e.message)}</p>`;
    }
  }

  async function boot() {
    try {
      const demoInfo = await api('GET', '/api/demo');
      state.demo = !!demoInfo.demo;
      if (Number.isInteger(demoInfo.accountCap) && demoInfo.accountCap > 0) state.demoAccountCap = demoInfo.accountCap;
    } catch { state.demo = false; }
    try {
      const me = await api('GET', '/api/auth/me');
      state.user = me.user;
      state.demo = state.demo || !!me.demo;
      state.currency = me.user.currency || 'EGP';
      state.lang = me.user.lang || state.lang;
    } catch { state.user = null; }
    render();
  }

  window.addEventListener('hashchange', render);
  boot();
})();
