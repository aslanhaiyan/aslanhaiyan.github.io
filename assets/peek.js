(() => {
  const dialog = document.getElementById('certificate-peek');
  if (!dialog.showModal) return;

  const root = document.documentElement;
  const title = dialog.querySelector('#peek-title');
  const close = dialog.querySelector('.peek-close');
  const viewport = dialog.querySelector('.peek-document');
  const pages = dialog.querySelector('.peek-pages');
  const status = dialog.querySelector('.peek-status');
  const notice = dialog.querySelector('.peek-notice');
  const tools = dialog.querySelector('.peek-tools');
  const download = dialog.querySelector('.peek-download');
  const passwordForm = dialog.querySelector('.peek-unlock');
  const passwordHeading = passwordForm.querySelector('h3');
  const passwordInput = dialog.querySelector('#peek-password');
  const passwordStatus = dialog.querySelector('#peek-password-status');
  const unlock = passwordForm.querySelector('button');
  const zoomOut = dialog.querySelector('[data-zoom="out"]');
  const zoomIn = dialog.querySelector('[data-zoom="in"]');
  const zoomFit = dialog.querySelector('[data-zoom="fit"]');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const libraryURL = new URL('pdfjs/pdf.min.mjs', document.currentScript.src);
  const maxZoom = 4;
  let active;
  let pointerOnBackdrop = false;
  let resizeFrame;

  function fittedWidth() {
    const { paddingLeft, paddingRight } = getComputedStyle(viewport);
    return Math.max(1, Math.min(880, viewport.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)));
  }

  function updateControls(session) {
    const ready = Boolean(session.document || session.image);
    zoomOut.disabled = zoomFit.disabled = !ready || session.zoom === 1;
    zoomIn.disabled = !ready || session.zoom === maxZoom;
  }

  function cancelRendering(session) {
    for (const task of session.tasks) task.cancel();
    session.tasks.clear();
  }

  function setLocked(locked) {
    dialog.toggleAttribute('data-locked', locked);
    tools.hidden = locked;
    viewport.tabIndex = locked ? -1 : 0;
  }

  function clearPassword() {
    passwordForm.reset();
    passwordInput.removeAttribute('aria-invalid');
    passwordStatus.textContent = '';
    unlock.disabled = false;
    passwordForm.hidden = true;
  }

  function clearProtectedContent(session) {
    clearPassword();
    session.acceptPassword = null;
    cancelRendering(session);
    for (const buffer of [pages, session.output]) {
      if (!buffer) continue;
      for (const canvas of buffer.querySelectorAll('canvas')) canvas.width = canvas.height = 0;
      buffer.replaceChildren();
    }
    session.output = null;
    session.document = null;
    if (session.loading) session.loading.destroy().catch(() => {});
    session.loading = null;
  }

  function requestPassword(session, acceptPassword, reason) {
    if (active !== session || session.closing) return;
    session.acceptPassword = acceptPassword;
    const incorrect = reason === session.library.PasswordResponses.INCORRECT_PASSWORD;
    passwordInput.removeAttribute('aria-invalid');
    if (incorrect) passwordInput.setAttribute('aria-invalid', 'true');
    passwordStatus.textContent = incorrect ? 'That password didn’t unlock the PDF. Try again.' : '';
    passwordInput.value = '';
    unlock.disabled = false;
    status.textContent = '';
    viewport.setAttribute('aria-busy', 'false');
    passwordForm.hidden = false;
    passwordInput.focus({ preventScroll: true });
  }

  function previewError(session, protectedMessage) {
    if (active !== session || session.closing) return;
    if (!session.protectedPdf) return showImage(session, 'Live PDF preview is unavailable. A page image is shown below.');
    clearProtectedContent(session);
    setLocked(true);
    status.textContent = protectedMessage;
    viewport.setAttribute('aria-busy', 'false');
    close.focus({ preventScroll: true });
  }

  async function loadPreview(session) {
    try {
      if (location.protocol === 'file:') {
        if (session.protectedPdf) {
          previewError(session, 'Open the portfolio through its local preview to unlock this PDF in Peek.');
        } else {
          await showImage(session, 'Showing a page image. Download the original PDF below.');
        }
        return;
      }
      session.library = await import(libraryURL.href);
      if (active !== session || session.closing) return;

      session.library.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', libraryURL).href;
      session.loading = session.library.getDocument({ url: session.trigger.href, isEvalSupported: false, useWasm: false });
      if (session.protectedPdf) {
        session.loading.onPassword = (acceptPassword, reason) => requestPassword(session, acceptPassword, reason);
      }
      const pdf = await session.loading.promise;
      if (active !== session || session.closing) return;
      if (session.protectedPdf && !session.passwordSubmitted) {
        previewError(session, 'The document is unavailable because the PDF did not request a password.');
        return;
      }
      session.document = pdf;
      await render(session);
      if (session.protectedPdf && active === session && !session.closing) {
        clearPassword();
        setLocked(false);
        viewport.focus({ preventScroll: true });
      }
    } catch {
      await previewError(session, 'Peek couldn’t open the protected PDF. Close the viewer and try again.');
    }
  }

  async function showImage(session, message) {
    if (active !== session || session.closing) return;
    session.document = null;
    const image = new Image();
    image.src = session.trigger.dataset.fallback;
    image.alt = session.title;
    try {
      await image.decode();
      if (active !== session || session.closing) return;
      session.image = image;
      await render(session);
      if (active !== session || session.closing) return;
      notice.textContent = message;
      notice.hidden = false;
    } catch {
      if (active !== session || session.closing) return;
      status.textContent = 'Preview unavailable. You can download the original PDF below.';
      viewport.setAttribute('aria-busy', 'false');
      updateControls(session);
    }
  }

  async function paintPage(session, number, width, output) {
    const pdfPage = await session.document.getPage(number);
    if (active !== session || session.closing || output !== session.output) return;

    const scale = width / pdfPage.getViewport({ scale: 1 }).width;
    const pageViewport = pdfPage.getViewport({ scale });
    const pixelRatio = Math.min(devicePixelRatio || 1, 2, 4096 / Math.max(pageViewport.width, pageViewport.height));
    const section = document.createElement('section');
    section.className = 'peek-page';
    section.setAttribute('aria-label', `PDF page ${number} of ${session.document.numPages}`);
    section.style.width = `${Math.floor(pageViewport.width)}px`;
    section.style.setProperty('--total-scale-factor', pageViewport.scale * pageViewport.userUnit);

    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(pageViewport.width * pixelRatio);
    canvas.height = Math.ceil(pageViewport.height * pixelRatio);
    canvas.setAttribute('aria-hidden', 'true');

    const text = document.createElement('div');
    text.className = 'textLayer';
    section.append(canvas, text);
    output.append(section);

    const paint = pdfPage.render({
      canvas,
      viewport: pageViewport,
      transform: [pixelRatio, 0, 0, pixelRatio, 0, 0],
    });
    const select = new session.library.TextLayer({ textContentSource: pdfPage.streamTextContent(), container: text, viewport: pageViewport });
    session.tasks.add(paint);
    session.tasks.add(select);
    try {
      await Promise.all([paint.promise, select.render()]);
    } finally {
      session.tasks.delete(paint);
      session.tasks.delete(select);
    }
  }

  async function render(session) {
    if (active !== session || session.closing) return;
    cancelRendering(session);
    const output = document.createDocumentFragment();
    session.output = output;
    const width = fittedWidth() * session.zoom;

    try {
      if (session.document) {
        for (let number = 1; number <= session.document.numPages; number++) {
          await paintPage(session, number, width, output);
          if (active !== session || output !== session.output || session.closing) return;
        }
      } else if (session.image) {
        const page = document.createElement('div');
        page.className = 'peek-page';
        page.style.width = `${Math.floor(width)}px`;
        page.append(session.image);
        output.append(page);
      } else {
        return;
      }
    } catch (error) {
      if (active !== session || output !== session.output || session.closing) return;
      throw error;
    }

    const progressY = viewport.scrollTop / Math.max(viewport.scrollHeight, 1);
    const progressX = (viewport.scrollLeft + viewport.clientWidth / 2) / Math.max(viewport.scrollWidth, 1);
    pages.replaceChildren(output);
    viewport.scrollTop = progressY * viewport.scrollHeight;
    viewport.scrollLeft = progressX * viewport.scrollWidth - viewport.clientWidth / 2;
    status.textContent = '';
    viewport.setAttribute('aria-busy', 'false');
    updateControls(session);
  }

  function refresh(session) {
    if (session.protectedPdf && tools.hidden) return;
    render(session).catch(() => previewError(session, 'Peek couldn’t refresh the protected PDF. Close the viewer and try again.'));
  }

  function openPreview(trigger) {
    if (dialog.open) return;
    const projectTitle = trigger.dataset.documentPreview;
    const kind = projectTitle ? 'document' : 'certificate';
    const heading = projectTitle ? document.getElementById(projectTitle) : trigger.querySelector('h4');
    const label = heading.textContent;
    dialog.dataset.previewKind = kind;
    active = { trigger, title: label, zoom: 1, tasks: new Set(), protectedPdf: trigger.hasAttribute('data-protected-pdf') };
    const session = active;
    clearPassword();
    setLocked(session.protectedPdf);
    if (session.protectedPdf) passwordHeading.textContent = trigger.dataset.unlockTitle || 'Unlock PDF';
    title.textContent = label;
    download.href = trigger.href;
    close.setAttribute('aria-label', `Close ${kind} preview`);
    viewport.setAttribute('aria-label', `Scrollable ${kind} preview`);
    status.textContent = `Loading ${kind}…`;
    notice.hidden = true;
    pointerOnBackdrop = false;
    viewport.setAttribute('aria-busy', 'true');
    updateControls(session);
    root.classList.add('peek-open');
    dialog.showModal();
    close.focus({ preventScroll: true });
    viewport.scrollTo(0, 0);

    // Establish the starting style before transitioning the top layer into view.
    dialog.getBoundingClientRect();
    dialog.classList.add('is-visible');
    loadPreview(session);
  }

  async function dismissPreview() {
    const session = active;
    if (!session || session.closing) return;
    session.closing = true;
    if (session.protectedPdf) clearProtectedContent(session);
    else cancelRendering(session);
    dialog.classList.remove('is-visible');

    if (!reducedMotion.matches) {
      getComputedStyle(dialog).opacity;
      await Promise.allSettled(dialog.getAnimations().map(animation => animation.finished));
    }
    dialog.close();
    root.classList.remove('peek-open');
    session.trigger.focus({ preventScroll: true });
    active = null;
    pages.replaceChildren();
    if (session.loading) session.loading.destroy().catch(() => {});
  }

  document.querySelectorAll('[data-certificate], [data-document-preview]').forEach(trigger => {
    trigger.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      openPreview(trigger);
    });
  });

  passwordForm.addEventListener('submit', event => {
    event.preventDefault();
    const session = active;
    if (!session?.acceptPassword || session.closing || !passwordInput.value) return;
    const acceptPassword = session.acceptPassword;
    session.acceptPassword = null;
    session.passwordSubmitted = true;
    const entered = passwordInput.value;
    passwordInput.value = '';
    passwordInput.removeAttribute('aria-invalid');
    unlock.disabled = true;
    passwordStatus.textContent = 'Checking password…';
    acceptPassword(entered);
  });

  close.addEventListener('click', dismissPreview);
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    dismissPreview();
  });
  dialog.addEventListener('pointerdown', event => { pointerOnBackdrop = event.target === dialog; });
  dialog.addEventListener('click', event => {
    if (event.target === dialog && pointerOnBackdrop) dismissPreview();
  });

  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const first = close;
    let last = download;
    if (tools.hidden) last = passwordForm.hidden ? close : passwordInput;
    if (tools.hidden && !passwordForm.hidden && !unlock.disabled) last = unlock;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  dialog.querySelector('.peek-zoom').addEventListener('click', event => {
    const { zoom } = event.target.dataset;
    if (!zoom || !active || active.closing) return;
    const factor = 1.35;
    active.zoom = zoom === 'fit' ? 1 : Math.max(1, Math.min(maxZoom,
      zoom === 'in' ? active.zoom * factor : active.zoom / factor));
    updateControls(active);
    refresh(active);
  });

  addEventListener('resize', () => {
    if (!active) return;
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => { if (active) refresh(active); });
  });
})();
