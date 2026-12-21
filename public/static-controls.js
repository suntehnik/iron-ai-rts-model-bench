const unavailable = new URL(document.currentScript.src).searchParams.get('controls');
if (unavailable) {
  const title = 'Для этой функции нужен локальный голосовой сервер. В браузерной версии доступен текстовый ввод.';
  document.addEventListener('DOMContentLoaded', () => {
    for (const control of document.querySelectorAll(unavailable)) {
      control.setAttribute('aria-disabled', 'true');
      control.title = title;
    }
  });
  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element) || !event.target.closest(unavailable)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}
