// Print template model and rendering, shared by the editor (browser) and the printer (main process).
(function (root, factory) {
  const kit = factory();
  if (typeof module === 'object' && module.exports) module.exports = kit;
  else root.TemplateKit = kit;
})(this, function () {
  const FIELDS = [
    { key: 'shopName', label: '店铺名称', isStatic: true, defaultText: '我的店铺' },
    { key: 'seq', label: '序号', sample: '18' },
    { key: 'nickname', label: '昵称', sample: '小红薯A' },
    { key: 'userId', label: '用户ID', sample: '95123456789' },
    { key: 'content', label: '弹幕内容', sample: '扣1 要两件，尺码M，颜色白色' },
    { key: 'matched', label: '匹配内容', sample: '2 M' },
    { key: 'batch', label: '批次号', sample: '3' },
    { key: 'time', label: '弹幕时间', sample: '2026-12-01 15:19:56' },
    { key: 'note', label: '底部备注', isStatic: true, defaultText: '感谢支持，请核对信息' },
    { key: 'custom1', label: '自定义文字1', isStatic: true, defaultText: '自定义文字1' },
    { key: 'custom2', label: '自定义文字2', isStatic: true, defaultText: '自定义文字2' },
  ];
  const FIELD_MAP = Object.fromEntries(FIELDS.map((f) => [f.key, f]));
  const ALIGNS = ['left', 'center', 'right'];
  const OVERFLOWS = ['wrap', 'shrink', 'clip'];
  const PRESETS = [
    { id: '58x0', name: '58mm 小票（连续纸）', width: 58, height: 0 },
    { id: '80x0', name: '80mm 小票（连续纸）', width: 80, height: 0 },
    { id: '40x30', name: '标签纸 40×30mm', width: 40, height: 30 },
    { id: '50x30', name: '标签纸 50×30mm', width: 50, height: 30 },
    { id: '60x40', name: '标签纸 60×40mm', width: 60, height: 40 },
    { id: '70x30', name: '标签纸 70×30mm', width: 70, height: 30 },
    { id: '70x50', name: '标签纸 70×50mm', width: 70, height: 50 },
  ];

  const pad = (n) => String(n).padStart(2, '0');
  function formatTime(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function element(key, enabled, props) {
    return {
      key,
      enabled,
      x: 0,
      y: 0,
      width: 40,
      fontSize: 10,
      bold: false,
      align: 'left',
      overflow: 'wrap',
      prefix: '',
      text: FIELD_MAP[key].defaultText || '',
      divider: false,
      ...props,
    };
  }

  function receiptElements(paperWidth) {
    const w = paperWidth >= 80 ? paperWidth - 8 : paperWidth - 10;
    return [
      element('shopName', true, { width: w, fontSize: 12, bold: true, align: 'center', divider: true }),
      element('seq', true, { y: 7.5, width: w, fontSize: 14, bold: true, prefix: '序号：' }),
      element('nickname', true, { y: 14, width: w, fontSize: 14, bold: true, prefix: '昵称：' }),
      element('userId', true, { y: 20.5, width: w, fontSize: 10, prefix: 'ID：' }),
      element('time', true, { y: 25.5, width: w, fontSize: 10, prefix: '时间：' }),
      element('content', true, { y: 30.5, width: w, fontSize: 12, prefix: '弹幕：', divider: true }),
      element('note', true, { y: 38.5, width: w, fontSize: 9, align: 'center' }),
      element('matched', false, { y: 43, width: w, fontSize: 12, bold: true, prefix: '扣数：' }),
      element('batch', false, { y: 48, width: w, fontSize: 10, prefix: '批次：' }),
      element('custom1', false, { y: 53, width: w }),
      element('custom2', false, { y: 58, width: w }),
    ];
  }

  // Label layouts are designed at a base size and scaled to the actual paper.
  const LABEL_BASES = {
    // 40×30: narrow, one field per row.
    narrow: {
      width: 40,
      height: 30,
      elements: [
        ['shopName', true, { x: 1, y: 1, width: 24, fontSize: 9 }],
        ['seq', true, { x: 26, y: 1, width: 13, fontSize: 9, bold: true, align: 'right', prefix: '#' }],
        ['nickname', true, { x: 1, y: 5.5, width: 38, fontSize: 15, bold: true }],
        ['content', true, { x: 1, y: 13, width: 38, fontSize: 10 }],
        ['userId', true, { x: 1, y: 18.5, width: 38, fontSize: 8, prefix: 'ID:' }],
        ['time', true, { x: 1, y: 23, width: 38, fontSize: 8 }],
        ['note', false, { x: 1, y: 26.5, width: 38, fontSize: 7 }],
        ['matched', false, { x: 1, y: 26.5, width: 38, fontSize: 7, prefix: '扣数:' }],
        ['batch', false, { x: 1, y: 26.5, width: 38, fontSize: 7, prefix: '批次:' }],
        ['custom1', false, { x: 1, y: 26.5, width: 38, fontSize: 7 }],
        ['custom2', false, { x: 1, y: 26.5, width: 38, fontSize: 7 }],
      ],
    },
    // 70×30: wide, so ID and time share a row and a big sequence number fits top right.
    wide: {
      width: 70,
      height: 30,
      elements: [
        ['shopName', true, { x: 1.5, y: 1.5, width: 44, fontSize: 10 }],
        ['seq', true, { x: 47, y: 0.5, width: 21.5, fontSize: 14, bold: true, align: 'right', prefix: '#' }],
        ['nickname', true, { x: 1.5, y: 7, width: 67, fontSize: 16, bold: true }],
        ['content', true, { x: 1.5, y: 14.5, width: 67, fontSize: 11 }],
        ['userId', true, { x: 1.5, y: 20.5, width: 33, fontSize: 8, prefix: 'ID:' }],
        ['time', true, { x: 35.5, y: 20.5, width: 33, fontSize: 8, align: 'right' }],
        ['note', true, { x: 1.5, y: 25, width: 67, fontSize: 8, align: 'center' }],
        ['matched', false, { x: 1.5, y: 25, width: 33, fontSize: 8, prefix: '扣数:' }],
        ['batch', false, { x: 35.5, y: 25, width: 33, fontSize: 8, align: 'right', prefix: '批次:' }],
        ['custom1', false, { x: 1.5, y: 25, width: 67, fontSize: 8 }],
        ['custom2', false, { x: 1.5, y: 25, width: 67, fontSize: 8 }],
      ],
    },
  };

  function labelElements(w, h) {
    const base = w / h >= 2 ? LABEL_BASES.wide : LABEL_BASES.narrow;
    const sx = w / base.width;
    const sy = h / base.height;
    const sf = Math.min(sx, sy);
    const r = (v) => Math.round(v * 10) / 10;
    return base.elements.map(([key, enabled, o]) =>
      element(key, enabled, {
        overflow: 'shrink',
        ...o,
        x: r(o.x * sx),
        y: r(o.y * sy),
        width: r(o.width * sx),
        fontSize: Math.round(o.fontSize * sf * 2) / 2,
      }),
    );
  }

  function defaultElements(paper) {
    return paper.height ? labelElements(paper.width, paper.height) : receiptElements(paper.width);
  }

  function defaultTemplate(id, name, paper) {
    return { id, name, paper: { width: paper.width, height: paper.height }, offsetX: 0, offsetY: 0, elements: defaultElements(paper) };
  }

  function defaultTemplates() {
    return [
      defaultTemplate('tpl-58', '58mm小票', { width: 58, height: 0 }),
      defaultTemplate('tpl-4030', '标签纸40x30', { width: 40, height: 30 }),
      defaultTemplate('tpl-7030', '标签纸70x30', { width: 70, height: 30 }),
    ];
  }

  const lineMm = (e) => e.fontSize * 0.3528 * 1.3 + (e.divider ? 1.5 : 0);

  // mode: 'data' (real comment), 'sample' (example values) or 'label' (field names).
  function buildItems(tpl, data, mode) {
    const items = [];
    const hidden = [];
    for (const e of tpl.elements) {
      const f = FIELD_MAP[e.key];
      if (!e.enabled || !f) continue;
      let text;
      if (f.isStatic) text = e.text;
      else if (mode === 'label') text = f.label;
      else if (mode === 'sample') text = f.sample;
      else if (e.key === 'time') text = data.time ? formatTime(data.time) : '';
      else text = data[e.key] == null ? '' : String(data[e.key]);
      if (text) items.push({ ...e, text });
      else hidden.push(e);
    }
    // On continuous paper, close the gap left by an empty field (e.g. no user ID).
    if (!tpl.paper.height) {
      for (const h of hidden) for (const it of items) if (it.y > h.y + 0.1) it.y -= lineMm(h);
    }
    return items;
  }

  function pageStyle(tpl) {
    return {
      position: 'relative',
      width: `${tpl.paper.width}mm`,
      height: tpl.paper.height ? `${tpl.paper.height}mm` : '10mm',
      overflow: 'hidden',
      background: '#fff',
      color: '#000',
      'font-family': "'Microsoft YaHei', 'PingFang SC', 'SimHei', 'Heiti SC', sans-serif",
    };
  }

  function itemStyle(it, ox, oy) {
    const s = {
      position: 'absolute',
      left: `${it.x + ox}mm`,
      top: `${it.y + oy}mm`,
      width: `${it.width}mm`,
      'font-size': `${it.fontSize}pt`,
      'font-weight': it.bold ? 'bold' : 'normal',
      'text-align': it.align,
      'line-height': '1.3',
      'box-sizing': 'border-box',
    };
    if (it.overflow === 'wrap') {
      s['white-space'] = 'pre-wrap';
      s['word-break'] = 'break-all';
    } else {
      s['white-space'] = 'nowrap';
      s.overflow = 'hidden';
    }
    if (it.divider) {
      s['border-bottom'] = '1px dashed #000';
      s['padding-bottom'] = '1mm';
    }
    return s;
  }

  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const css = (o) => Object.entries(o).map(([k, v]) => `${k}:${v}`).join(';');

  function toHtml(tpl, data, mode = 'data') {
    const items = buildItems(tpl, data, mode)
      .map(
        (it) =>
          `<div class="el" data-key="${esc(it.key)}" data-overflow="${esc(it.overflow)}" style="${esc(css(itemStyle(it, tpl.offsetX, tpl.offsetY)))}">${esc(it.prefix + it.text)}</div>`,
      )
      .join('');
    return `<div class="page" data-auto="${tpl.paper.height ? 0 : 1}" style="${esc(css(pageStyle(tpl)))}">${items}</div>`;
  }

  function toDom(doc, tpl, data, mode) {
    const page = doc.createElement('div');
    page.className = 'page';
    page.dataset.auto = tpl.paper.height ? '0' : '1';
    for (const [k, v] of Object.entries(pageStyle(tpl))) page.style.setProperty(k, v);
    for (const it of buildItems(tpl, data, mode)) {
      const node = doc.createElement('div');
      node.className = 'el';
      node.dataset.key = it.key;
      node.dataset.overflow = it.overflow;
      for (const [k, v] of Object.entries(itemStyle(it, tpl.offsetX, tpl.offsetY))) node.style.setProperty(k, v);
      node.textContent = it.prefix + it.text;
      page.append(node);
    }
    return page;
  }

  // Must stay self-contained: the printer runs it in the print window via Function#toString.
  function layoutPage(page) {
    var pxPerMm = 96 / 25.4;
    var els = Array.prototype.slice.call(page.querySelectorAll('.el'));
    els.forEach(function (el) {
      if (el.dataset.overflow !== 'shrink') return;
      var size = parseFloat(getComputedStyle(el).fontSize);
      while (el.scrollWidth > el.clientWidth + 1 && size > 6) {
        size -= 0.5;
        el.style.fontSize = size + 'px';
      }
    });
    // Wrapped text grows downward; push everything below it down by the extra height.
    els
      .slice()
      .sort(function (a, b) { return a.offsetTop - b.offsetTop; })
      .forEach(function (el) {
        if (el.dataset.overflow !== 'wrap') return;
        var full = el.offsetHeight;
        var ws = el.style.whiteSpace;
        el.style.whiteSpace = 'nowrap';
        var single = el.offsetHeight;
        el.style.whiteSpace = ws;
        var extra = full - single;
        if (extra < 1) return;
        var bottom = el.offsetTop + single;
        els.forEach(function (o) {
          if (o !== el && o.offsetTop >= bottom - 1) o.style.top = o.offsetTop + extra + 'px';
        });
      });
    if (page.dataset.auto === '1') {
      var max = 0;
      els.forEach(function (el) { max = Math.max(max, el.offsetTop + el.offsetHeight); });
      page.style.height = Math.ceil(max + 3 * pxPerMm) + 'px';
    }
    return page.offsetHeight;
  }

  return {
    FIELDS,
    FIELD_MAP,
    ALIGNS,
    OVERFLOWS,
    PRESETS,
    formatTime,
    defaultElements,
    defaultTemplate,
    defaultTemplates,
    buildItems,
    toHtml,
    toDom,
    layoutPage,
  };
});
