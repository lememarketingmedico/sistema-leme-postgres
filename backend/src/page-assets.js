import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Cada arquivo da tela leva no endereço uma marca do próprio conteúdo. O navegador guarda o arquivo
// e só baixa de novo quando ele muda, sem risco de misturar versão antiga com nova.
export function createPageAssets(rootDir, { reuse = true } = {}) {
  const marks = new Map();
  let page = '';

  function fileFor(pathname) {
    const build = pathname.match(/^\/leme-build-11270\/([\w-]+\.(?:js|css))$/);
    const relative = build ? (build[1] === 'carousel-calendar.js' ? 'v110/carousel-calendar.js' : build[1]) : pathname.replace(/^\/+/, '');
    const file = path.resolve(rootDir, relative);
    return file.startsWith(path.resolve(rootDir) + path.sep) ? file : '';
  }

  function mark(pathname) {
    if (reuse && marks.has(pathname)) return marks.get(pathname);
    let value = '';
    try { value = crypto.createHash('sha1').update(fs.readFileSync(fileFor(pathname))).digest('hex').slice(0, 12); } catch {}
    marks.set(pathname, value);
    return value;
  }

  return {
    html() {
      if (reuse && page) return page;
      page = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8')
        .replace(/(\s(?:src|href)=")(?!https?:|\/\/)([^"?]+\.(?:js|css|png|ico))(\?[^"]*)?"/g, (whole, start, file, search = '') => {
          const value = mark(file.startsWith('/') ? file : `/${file}`);
          return value ? `${start}${file}${search ? `${search}&` : '?'}h=${value}"` : whole;
        });
      return page;
    },
    cacheControl(pathname, received) {
      return received && received === mark(pathname) ? 'public, max-age=31536000, immutable' : 'no-cache';
    }
  };
}
