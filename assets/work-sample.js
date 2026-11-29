(() => {
  const folder = document.querySelector('.work-sample-stage');
  const motion = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
  let closeTimer;

  function close() {
    clearTimeout(closeTimer);
    folder.classList.remove('is-open');
  }

  // Open on pointer movement so closing panels cannot reopen as they pass under a stationary cursor.
  folder.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !motion.matches) return;
    clearTimeout(closeTimer);
    folder.classList.add('is-open');
  });

  folder.addEventListener('pointerenter', () => clearTimeout(closeTimer));
  folder.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'mouse' || !folder.classList.contains('is-open')) return;
    clearTimeout(closeTimer);
    // Briefly bridge the projected gap at the hinge while the pointer crosses between panels.
    closeTimer = setTimeout(close, 115);
  });

  folder.addEventListener('click', close);
  motion.addEventListener('change', close);
})();
