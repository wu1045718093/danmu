const { BrowserWindow } = require('electron');
const kit = require('./renderer/template.js');

let chain = Promise.resolve();

function pageHtml(template, data) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>@page { margin: 0; } html, body { margin: 0; padding: 0; background: #fff; }</style></head><body>${kit.toHtml(template, data)}</body></html>`;
}

const pageUrl = (template, data) =>
  'data:text/html;charset=utf-8;base64,' + Buffer.from(pageHtml(template, data), 'utf8').toString('base64');

async function printOne(data, { deviceName, template }) {
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 1200,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  try {
    await win.loadURL(pageUrl(template, data));
    const heightPx = await win.webContents.executeJavaScript(`(${kit.layoutPage.toString()})(document.querySelector('.page'))`);
    const height = template.paper.height
      ? template.paper.height * 1000
      : Math.max(Math.ceil((heightPx * 25.4 * 1000) / 96), 20000);
    await new Promise((resolve, reject) => {
      win.webContents.print(
        {
          silent: true,
          deviceName: deviceName || undefined,
          printBackground: true,
          margins: { marginType: 'none' },
          pageSize: { width: template.paper.width * 1000, height },
        },
        (ok, reason) => (ok ? resolve() : reject(new Error(reason || '打印失败'))),
      );
    });
  } finally {
    win.destroy();
  }
}

// Print jobs run one at a time so tickets come out in order.
function enqueue(data, options) {
  const job = chain.then(() => printOne(data, options));
  chain = job.catch(() => {});
  return job;
}

module.exports = { enqueue, pageUrl };
