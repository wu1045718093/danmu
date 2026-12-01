(function () {
  const kit = window.TemplateKit;
  const $ = (s) => document.querySelector(s);
  const PX_PER_MM = 96 / 25.4;
  const ALIGN_TEXT = { left: '左对齐', center: '居中', right: '右对齐' };
  const OVERFLOW_TEXT = { wrap: '自动换行', shrink: '缩小字号放进一行', clip: '超出部分截掉' };

  let state = null;

  const current = () => state.templates.find((t) => t.id === state.currentId);
  const selected = () => current().elements.find((e) => e.key === state.selectedKey) || null;
  const round = (v) => Math.round(v * 2) / 2;
  const toNum = (v) => (v === '' ? NaN : Number(v));

  function make(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    for (const c of children) node.append(c);
    return node;
  }

  function renderTemplateSelect() {
    const sel = $('#ed-tpl');
    sel.replaceChildren(...state.templates.map((t) => make('option', { value: t.id, textContent: t.name })));
    sel.value = state.currentId;
  }

  // A zero offset has no sign, so remember the direction the user picked.
  function sign(prop) {
    const v = current()[prop];
    return v < 0 ? -1 : v > 0 ? 1 : state.signs[prop] || 1;
  }

  function renderTop() {
    const t = current();
    $('#ed-name').value = t.name;
    $('#ed-w').value = t.paper.width;
    $('#ed-h').value = t.paper.height;
    $('#ed-ox').value = Math.abs(t.offsetX);
    $('#ed-oy').value = Math.abs(t.offsetY);
    $('#ed-ox-l').classList.toggle('active', sign('offsetX') < 0);
    $('#ed-ox-r').classList.toggle('active', sign('offsetX') > 0);
    $('#ed-oy-u').classList.toggle('active', sign('offsetY') < 0);
    $('#ed-oy-d').classList.toggle('active', sign('offsetY') > 0);
    const preset = kit.PRESETS.find((p) => p.width === t.paper.width && p.height === t.paper.height);
    $('#ed-preset').value = preset ? preset.id : 'custom';
  }

  function renderFields() {
    const box = $('#ed-fields');
    box.replaceChildren();
    for (const f of kit.FIELDS) {
      const e = current().elements.find((x) => x.key === f.key);
      const check = make('input', { type: 'checkbox', checked: e.enabled });
      check.onchange = () => {
        e.enabled = check.checked;
        select(f.key);
      };
      const name = make('span', { textContent: f.label });
      const row = make('div', { className: 'ed-field' + (state.selectedKey === f.key ? ' active' : '') }, [check, name]);
      name.onclick = () => select(f.key);
      box.append(row);
    }
  }

  function renderCanvas() {
    const t = current();
    const holder = $('#ed-canvas');
    const page = kit.toDom(document, t, null, state.mode);
    const scaler = make('div', { className: 'ed-scaler' }, [page]);
    const box = make('div', { className: 'ed-box' }, [scaler]);
    holder.replaceChildren(box);
    kit.layoutPage(page);
    scaler.style.transform = `scale(${state.zoom})`;
    box.style.width = page.offsetWidth * state.zoom + 'px';
    box.style.height = page.offsetHeight * state.zoom + 'px';
    page.querySelectorAll('.el').forEach((node) => {
      if (node.dataset.key === state.selectedKey) node.classList.add('sel');
      node.addEventListener('mousedown', startDrag);
    });
    document.querySelectorAll('#editor .zoom').forEach((b) => b.classList.toggle('active', Number(b.dataset.zoom) === state.zoom));
  }

  function field(label, input) {
    return make('label', { className: 'ed-prop' }, [make('span', { textContent: label }), input]);
  }

  function numberInput(e, prop, step) {
    const input = make('input', { type: 'number', step, value: e[prop] });
    input.dataset.prop = prop;
    input.oninput = () => {
      const v = toNum(input.value);
      if (Number.isNaN(v)) return;
      e[prop] = v;
      renderCanvas();
    };
    return input;
  }

  function textInput(e, prop, placeholder) {
    const input = make('input', { type: 'text', value: e[prop], placeholder, maxLength: prop === 'text' ? 200 : 40 });
    input.oninput = () => {
      e[prop] = input.value;
      renderCanvas();
    };
    return input;
  }

  function checkInput(e, prop) {
    const input = make('input', { type: 'checkbox', checked: e[prop] });
    input.onchange = () => {
      e[prop] = input.checked;
      renderCanvas();
      if (prop === 'enabled') renderFields();
    };
    return input;
  }

  function selectInput(e, prop, options) {
    const input = make('select');
    for (const [v, label] of Object.entries(options)) input.append(make('option', { value: v, textContent: label, selected: e[prop] === v }));
    input.onchange = () => {
      e[prop] = input.value;
      renderCanvas();
    };
    return input;
  }

  function renderProps() {
    const box = $('#ed-props');
    const e = selected();
    if (!e) {
      $('#ed-props-title').textContent = '未选中元素';
      box.replaceChildren(make('p', { className: 'hint', textContent: '在左侧列表或预览里点一个元素进行编辑' }));
      return;
    }
    const f = kit.FIELD_MAP[e.key];
    $('#ed-props-title').textContent = f.label;
    const rows = [field('打印此项', checkInput(e, 'enabled'))];
    if (f.isStatic) rows.push(field('文字内容', textInput(e, 'text', '要打印的文字')));
    rows.push(
      field('前缀文字', textInput(e, 'prefix', '例如：昵称：')),
      field('字号 (pt)', numberInput(e, 'fontSize', 0.5)),
      field('加粗', checkInput(e, 'bold')),
      field('对齐', selectInput(e, 'align', ALIGN_TEXT)),
      field('X 位置 (mm)', numberInput(e, 'x', 0.5)),
      field('Y 位置 (mm)', numberInput(e, 'y', 0.5)),
      field('宽度 (mm)', numberInput(e, 'width', 0.5)),
      field('内容过长时', selectInput(e, 'overflow', OVERFLOW_TEXT)),
      field('下方虚线', checkInput(e, 'divider')),
    );
    box.replaceChildren(...rows);
  }

  function syncPosition(e) {
    for (const prop of ['x', 'y']) {
      const input = document.querySelector(`#ed-props input[data-prop="${prop}"]`);
      if (input) input.value = e[prop];
    }
  }

  function select(key) {
    state.selectedKey = key;
    renderFields();
    renderProps();
    renderCanvas();
  }

  function startDrag(ev) {
    ev.preventDefault();
    const key = ev.currentTarget.dataset.key;
    if (key !== state.selectedKey) select(key);
    const e = selected();
    const start = { mx: ev.clientX, my: ev.clientY, x: e.x, y: e.y };
    const k = state.zoom * PX_PER_MM;
    const move = (m) => {
      const x = round(start.x + (m.clientX - start.mx) / k);
      const y = round(start.y + (m.clientY - start.my) / k);
      if (x === e.x && y === e.y) return;
      e.x = x;
      e.y = y;
      renderCanvas();
      syncPosition(e);
    };
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  }

  function renderAll() {
    renderTemplateSelect();
    renderTop();
    renderFields();
    renderProps();
    renderCanvas();
    $('#ed-mode').classList.toggle('primary', state.mode === 'sample');
  }

  function setPaper(width, height) {
    const t = current();
    if (Number.isFinite(width) && width >= 20) t.paper.width = width;
    if (Number.isFinite(height) && height >= 0) t.paper.height = height;
    renderTop();
    renderCanvas();
  }

  function newId() {
    return 'tpl' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function bind() {
    $('#ed-preset').replaceChildren(
      ...kit.PRESETS.map((p) => make('option', { value: p.id, textContent: p.name })),
      make('option', { value: 'custom', textContent: '自定义尺寸' }),
    );
    $('#ed-tpl').onchange = () => {
      state.currentId = $('#ed-tpl').value;
      state.selectedKey = null;
      state.signs = {};
      renderAll();
    };
    $('#ed-name').oninput = () => {
      current().name = $('#ed-name').value;
      const opt = $('#ed-tpl').selectedOptions[0];
      if (opt) opt.textContent = current().name || '未命名模板';
    };
    $('#ed-preset').onchange = () => {
      const p = kit.PRESETS.find((x) => x.id === $('#ed-preset').value);
      if (p) setPaper(p.width, p.height);
    };
    $('#ed-w').oninput = () => setPaper(toNum($('#ed-w').value), NaN);
    $('#ed-h').oninput = () => setPaper(NaN, toNum($('#ed-h').value));
    // Offsets are stored signed; the UI shows a direction plus a distance like the original tool.
    const offsets = [
      ['offsetX', '#ed-ox', '#ed-ox-l', '#ed-ox-r'],
      ['offsetY', '#ed-oy', '#ed-oy-u', '#ed-oy-d'],
    ];
    for (const [prop, input, negBtn, posBtn] of offsets) {
      const apply = (s) => {
        const v = Math.abs(toNum($(input).value));
        if (Number.isNaN(v)) return;
        state.signs[prop] = s;
        current()[prop] = s * v;
        renderTop();
        renderCanvas();
      };
      $(input).oninput = () => apply(sign(prop));
      $(negBtn).onclick = () => apply(-1);
      $(posBtn).onclick = () => apply(1);
    }
    document.querySelectorAll('#editor .zoom').forEach((b) => {
      b.onclick = () => {
        state.zoom = Number(b.dataset.zoom);
        renderCanvas();
      };
    });
    $('#ed-mode').onclick = () => {
      state.mode = state.mode === 'sample' ? 'label' : 'sample';
      renderAll();
    };
    $('#ed-reset').onclick = () => {
      if (!confirm('按当前纸张尺寸恢复默认布局？当前模板的元素位置和样式会被覆盖。')) return;
      current().elements = kit.defaultElements(current().paper);
      renderAll();
    };
    $('#ed-new').onclick = () => {
      const t = kit.defaultTemplate(newId(), '新模板', { width: 40, height: 30 });
      state.templates.push(t);
      state.currentId = t.id;
      state.signs = {};
      state.selectedKey = null;
      renderAll();
    };
    $('#ed-copy').onclick = () => {
      const t = structuredClone(current());
      t.id = newId();
      t.name = (t.name + ' 副本').slice(0, 40);
      state.templates.push(t);
      state.currentId = t.id;
      state.signs = {};
      renderAll();
    };
    $('#ed-del').onclick = () => {
      if (state.templates.length <= 1) return state.toast('至少要保留一个模板');
      if (!confirm(`删除模板“${current().name}”？`)) return;
      state.templates = state.templates.filter((t) => t.id !== state.currentId);
      state.currentId = state.templates[0].id;
      state.signs = {};
      state.selectedKey = null;
      renderAll();
    };
    $('#ed-test').onclick = () => state.onTest(current());
    $('#ed-save').onclick = async () => {
      if (await state.onSave(state.templates)) state.snapshot = JSON.stringify(state.templates);
    };
  }

  // The draft lives for the whole app session, so switching pages never loses unsaved edits.
  window.TemplateEditor = {
    open({ templates, currentId, onSave, onTest, toast }) {
      if (state) {
        renderAll();
        return;
      }
      bind();
      const copy = structuredClone(templates);
      state = {
        templates: copy,
        snapshot: JSON.stringify(copy),
        currentId: copy.some((t) => t.id === currentId) ? currentId : copy[0].id,
        selectedKey: null,
        zoom: 2,
        mode: 'label',
        signs: {},
        onSave,
        onTest,
        toast,
      };
      renderAll();
    },
  };
})();
