// 粉丝档案 page and the fan cards shown when a known buyer enters the live room.
// Uses $, el, toast, errText, fullTime and config from app.js, which loads after this file.
(() => {
  const CARD_MS = 20000;
  const MAX_CARDS = 4;
  const MAX_JOINS = 50;
  const LEVEL_CLASS = { 高: 'lv-hi', 中: 'lv-mid', 低: 'lv-lo' };
  const joins = [];
  let query = '';
  let refreshTimer;

  const money = (n) => '¥' + (Number.isInteger(n) ? n : n.toFixed(2));
  const words = (list) => list.map((x) => x.word).join('、') || '-';
  const rings = (p) => p.ringSizes.join('、') || '-';
  const levelTag = (p) => el('span', { className: 'tag ' + LEVEL_CLASS[p.level], textContent: '消费' + p.level });
  const nameOf = (p) => p.nickname || p.redId || '粉丝';
  const td = (text, className = '') => el('td', { textContent: text, className, title: text });

  function showCard(p) {
    const close = el('a', { className: 'fc-close', textContent: '×', title: '关闭' });
    const rows = [
      ['消费', `${money(p.total)} · ${p.orderCount} 单 · 单均 ${money(p.avg)}`],
      ['颜色', words(p.colors)],
      ['款式', words(p.styles)],
      ['圈口', rings(p)],
      ['最近买过', p.recentItems.join('；') || '-'],
    ];
    const node = el('div', { className: 'fan-card' }, [
      el('div', { className: 'fc-title' }, [el('span', { textContent: p.test ? '老粉丝进场（模拟）' : '老粉丝进场' }), close]),
      el('div', { className: 'fc-head' }, [el('b', { textContent: nameOf(p) }), levelTag(p), el('span', { className: 'muted', textContent: p.redId ? `小红书号 ${p.redId}` : '' })]),
      ...rows.map(([k, v]) => el('div', { className: 'fc-row' }, [el('span', { className: 'muted', textContent: k }), el('span', { textContent: v })])),
    ]);
    const box = $('#fan-cards');
    box.prepend(node);
    while (box.children.length > MAX_CARDS) box.lastChild.remove();
    const timer = setTimeout(() => node.remove(), CARD_MS);
    close.onclick = () => {
      clearTimeout(timer);
      node.remove();
    };
  }

  function renderJoins() {
    $('#join-rows').replaceChildren(
      ...joins.map((p) => {
        const nick = el('td', { className: 'nick' }, [el('span', { textContent: nameOf(p) })]);
        if (p.test) nick.append(el('span', { className: 'tag test', textContent: '模拟' }));
        return el('tr', {}, [
          td(fullTime(p.enteredAt)),
          nick,
          el('td', {}, [levelTag(p)]),
          td(`${money(p.total)} / ${p.orderCount} 单`),
          td(words(p.colors)),
          td(words(p.styles)),
          td(rings(p)),
        ]);
      }),
    );
    $('#join-empty').classList.toggle('hidden', joins.length > 0);
  }

  function onEnter(p) {
    joins.unshift(p);
    joins.length = Math.min(joins.length, MAX_JOINS);
    renderJoins();
    showCard(p);
  }

  async function refresh() {
    let list = [];
    try {
      list = await api.listFans(query);
    } catch (err) {
      toast('读取粉丝档案失败：' + errText(err));
    }
    $('#fan-rows').replaceChildren(
      ...list.map((p) =>
        el('tr', {}, [
          el('td', { className: 'nick' }, [el('div', { textContent: nameOf(p) }), el('div', { className: 'muted', textContent: p.redId || '' })]),
          td(String(p.orderCount)),
          td(`${money(p.total)} / 单均 ${money(p.avg)}`),
          el('td', {}, [levelTag(p)]),
          td(words(p.colors)),
          td(words(p.styles)),
          td(rings(p)),
          td(p.recentItems.join('；') || '-', 'content'),
          td(p.lastOrderAt ? fullTime(p.lastOrderAt) : '-'),
        ]),
      ),
    );
    $('#fan-empty').classList.toggle('hidden', list.length > 0);
    $('#fan-count').textContent = query ? `找到 ${list.length} 位` : '';
  }

  function scheduleRefresh(ms) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, ms);
  }

  function onStatus(s) {
    $('#ord-url').textContent = config.orders.url || '未保存';
    $('#ord-url').title = config.orders.url;
    $('#ord-status').textContent =
      `已记录 ${s.fans} 位粉丝` + (s.lastSyncAt ? `，本次运行读到 ${s.seen} 条订单，最近一次 ${fullTime(s.lastSyncAt)}` : '，本次运行还没有读到订单');
  }

  function init() {
    $('#btn-ord-open').onclick = () => api.openOrderPage().catch((err) => toast(errText(err)));
    $('#btn-ord-save').onclick = async () => {
      try {
        config.orders = await api.saveOrderPage();
        document.querySelector('[data-bind="orders.enabled"]').checked = config.orders.enabled;
        toast('已保存订单页面，开始自动同步订单');
      } catch (err) {
        toast(errText(err));
      }
    };
    $('#btn-ord-sync').onclick = async () => {
      try {
        await api.syncOrders();
        toast('正在刷新订单页面，读到的订单会自动记入粉丝档案');
      } catch (err) {
        toast(errText(err));
      }
    };
    const search = () => {
      query = $('#fan-q').value.trim();
      refresh();
    };
    $('#sim-join').onsubmit = async (e) => {
      e.preventDefault();
      const nickname = $('#sim-join-nick').value.trim();
      if (!nickname) return;
      if (!(await api.simulateJoin({ nickname }))) toast(`粉丝档案里没有“${nickname}”，请先同步订单或换一个有订单的昵称`);
    };
    $('#btn-fan-q').onclick = search;
    $('#fan-q').onkeydown = (e) => e.key === 'Enter' && search();
    // Keyword and level changes are saved first (300 ms debounce in app.js), then the table is recomputed.
    $('#fan-prefs').addEventListener('input', () => scheduleRefresh(800));
    api.onFanEnter(onEnter);
    api.onFansUpdated(() => scheduleRefresh(300));
    renderJoins();
  }

  window.FansPage = { init, refresh, onStatus };
})();
