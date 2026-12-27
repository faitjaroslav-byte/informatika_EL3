(() => {
  let mermaidLoader;
  let closedDetails = [];

  function preparePanels(root) {
    root.querySelectorAll('.tabbed-set').forEach((tabs) => {
      const labels = Array.from(tabs.querySelectorAll('.tabbed-labels label'));
      tabs.querySelectorAll('.tabbed-content > .tabbed-block').forEach((block, index) => {
        block.dataset.printLabel = labels[index]?.textContent.trim() || '';
      });
    });
  }

  window.addEventListener('beforeprint', () => {
    preparePanels(document);
    closedDetails = Array.from(document.querySelectorAll('article details:not([open])'));
    closedDetails.forEach((details) => { details.open = true; });
  });
  window.addEventListener('afterprint', () => {
    closedDetails.forEach((details) => { details.open = false; });
    closedDetails = [];
  });

  function printButton(label) {
    const button = document.createElement('button');
    button.className = 'print-export-button';
    button.type = 'button';
    button.textContent = label;
    button.title = 'Otevřít tiskový dialog a uložit dokument jako PDF.';
    button.addEventListener('click', () => window.print());
    return button;
  }

  function addPageControl(article) {
    if (article.querySelector('#book-print-export, .chapter-print-controls')) return;
    const controls = document.createElement('div');
    controls.className = 'chapter-print-controls';
    controls.append(printButton('Tisk stránky / PDF'));
    article.prepend(controls);
  }

  function bookPages() {
    const logo = document.querySelector('a[data-md-component="logo"]');
    const home = new URL(logo?.href || './', window.location.href);
    const navigation = document.querySelector('nav.md-nav--primary');
    const pages = new Map();
    navigation?.querySelectorAll('a.md-nav__link[href]').forEach((link) => {
      const url = new URL(link.href, window.location.href);
      if (url.origin !== home.origin || !url.pathname.startsWith(home.pathname)) return;
      if (url.pathname === home.pathname || url.pathname === window.location.pathname) return;
      url.hash = '';
      url.search = '';
      if (!pages.has(url.href)) pages.set(url.href, url);
    });
    return Array.from(pages.values());
  }

  function prepareChapter(article, sourceUrl, index) {
    const section = document.createElement('section');
    section.className = 'book-print-export__chapter md-typeset';
    section.dataset.source = sourceUrl.href;
    section.append(...Array.from(article.children).map((child) => child.cloneNode(true)));
    section.querySelectorAll('script, .chapter-print-controls, .md-content__button').forEach((node) => node.remove());

    const ids = new Map();
    section.querySelectorAll('[id]').forEach((node) => {
      const id = `print-${index}-${node.id}`;
      ids.set(node.id, id);
      node.id = id;
    });
    section.querySelectorAll('[href]').forEach((node) => {
      const href = node.getAttribute('href');
      if (!href) return;
      if (href.startsWith('#') && ids.has(href.slice(1))) {
        node.setAttribute('href', `#${ids.get(href.slice(1))}`);
      } else {
        node.setAttribute('href', new URL(href, sourceUrl).href);
      }
    });
    section.querySelectorAll('[for]').forEach((node) => {
      const id = ids.get(node.getAttribute('for'));
      if (id) node.setAttribute('for', id);
    });
    section.querySelectorAll('[aria-labelledby], [aria-describedby]').forEach((node) => {
      ['aria-labelledby', 'aria-describedby'].forEach((attribute) => {
        const value = node.getAttribute(attribute);
        if (value) node.setAttribute(attribute, value.split(/\s+/).map((id) => ids.get(id) || id).join(' '));
      });
    });
    section.querySelectorAll('img[src]').forEach((image) => {
      image.src = new URL(image.getAttribute('src'), sourceUrl).href;
      image.loading = 'eager';
    });
    preparePanels(section);
    return section;
  }

  async function renderDiagrams(container) {
    const nodes = Array.from(container.querySelectorAll('pre.mermaid:not([data-processed])'));
    if (!nodes.length) return;
    nodes.forEach((node) => {
      const code = node.querySelector('code');
      if (code) node.textContent = code.textContent;
    });
    if (!mermaidLoader) {
      mermaidLoader = window.mermaid?.run
        ? Promise.resolve(window.mermaid)
        : new Promise((resolve, reject) => {
          const script = document.createElement('script');
          const timer = setTimeout(() => failed(), 30000);
          function failed() {
            clearTimeout(timer);
            script.remove();
            reject(new Error('Nepodařilo se načíst knihovnu pro vykreslení schémat.'));
          }
          script.src = 'https://cdn.jsdelivr.net/npm/mermaid@11.17.2/dist/mermaid.min.js';
          script.onload = () => {
            clearTimeout(timer);
            if (window.mermaid?.run) resolve(window.mermaid);
            else failed();
          };
          script.onerror = failed;
          document.head.append(script);
        });
    }
    const mermaid = await mermaidLoader;
    mermaid.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'strict' });
    await mermaid.run({ nodes });
  }

  async function loadBook(container) {
    const button = container.querySelector('.book-print-export__controls button');
    const status = container.querySelector('.book-print-export__status');
    const chapters = container.querySelector('.book-print-export__chapters');
    button.disabled = true;
    button.textContent = 'Načítám materiály...';
    button.onclick = null;
    status.hidden = false;
    status.textContent = 'Připravuji aktuální verzi učebnice pro tisk.';
    chapters.replaceChildren();

    try {
      const pages = bookPages();
      if (!pages.length) throw new Error('V navigaci nejsou žádné kapitoly.');
      const loaded = await Promise.all(pages.map(async (url, index) => {
        const response = await fetch(url, { credentials: 'same-origin', signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw new Error(`Nelze načíst ${url.pathname} (${response.status}).`);
        const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
        const article = parsed.querySelector('article.md-content__inner');
        if (!article || article.querySelector('#book-print-export')) throw new Error(`Chybí obsah ${url.pathname}.`);
        return prepareChapter(article, url, index);
      }));
      if (!container.isConnected) return;
      chapters.append(...loaded);
      await renderDiagrams(chapters);
      await Promise.all(Array.from(chapters.querySelectorAll('img')).map((image) => image.decode().catch(() => undefined)));
      if (document.fonts) await document.fonts.ready;
      if (!container.isConnected) return;
      container.dataset.ready = 'true';
      status.hidden = true;
      button.disabled = false;
      button.textContent = 'Tisk celé učebnice / PDF';
      button.title = 'Otevřít tiskový dialog a uložit učebnici jako PDF.';
      button.onclick = () => window.print();
    } catch (error) {
      if (!container.isConnected) return;
      delete container.dataset.ready;
      status.textContent = `Tiskovou verzi se nepodařilo připravit: ${error.message}`;
      button.disabled = false;
      button.textContent = 'Zkusit znovu';
      button.onclick = () => { mermaidLoader = undefined; loadBook(container); };
    }
  }

  function initialize() {
    const article = document.querySelector('article.md-content__inner');
    if (!article) return;
    addPageControl(article);
    const container = article.querySelector('#book-print-export');
    if (!container || container.dataset.initialized) return;
    container.dataset.initialized = 'true';
    loadBook(container);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
  if (typeof document$ !== 'undefined') document$.subscribe(initialize);
})();
