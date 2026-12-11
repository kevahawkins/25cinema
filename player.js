const form = document.querySelector('#form');
const input = document.querySelector('#source');
const statusLine = document.querySelector('#status');
const empty = document.querySelector('#empty');
let video = document.querySelector('video');
let engine;
let frame;
function youtubeSource(url) {
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  if (!['youtu.be', 'youtube.com', 'youtube-nocookie.com'].includes(host)) return null;
  let id;
  if (host === 'youtu.be') id = parts[0];
  else if (parts[0] === 'watch') id = url.searchParams.get('v');
  else if (['shorts', 'live', 'embed'].includes(parts[0])) id = parts[1];
  return /^[a-zA-Z0-9_-]{11}$/.test(id || '') ? id : '';
}
function report(text) {
  statusLine.textContent = text;
}
form.onsubmit = event => {
  event.preventDefault();
  const url = new URL(input.value.trim());
  if (url.protocol !== 'https:') {
    report('Для просмотра нужна ссылка с https://.');
    return;
  }
  const id = youtubeSource(url);
  if (id === '') {
    report('Вставь ссылку на отдельное видео YouTube.');
    return;
  }
  frame?.remove();
  frame = null;
  engine?.destroy();
  engine = null;
  const current = video.cloneNode(false);
  current.removeAttribute('src');
  video.pause();
  video.replaceWith(current);
  video = current;
  empty.hidden = true;
  current.hidden = Boolean(id);
  if (id) {
    frame = document.createElement('iframe');
    frame.title = 'Видеоплеер YouTube';
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.src = 'https://www.youtube.com/embed/' + id;
    current.after(frame);
    report('Нажми ▶ в плеере YouTube. Некоторые ролики доступны только на самом YouTube.');
    return;
  }
  report('Подключаемся к источнику…');
  const ready = () => current === video;
  current.onloadedmetadata = () => {
    if (ready()) report('Поток открыт. Нажми ▶ для просмотра.');
  };
  current.onplaying = () => { if (ready()) report('Видео воспроизводится.'); };
  current.onpause = () => { if (ready() && !current.ended && !current.error) report('На паузе.'); };
  current.onended = () => { if (ready()) report('Просмотр завершён.'); };
  const failed = detail => {
    if (ready()) report('Поток не открылся' + detail + '. Проверь свежую ссылку. Источник также может ограничивать доступ с других сайтов или сетей.');
  };
  current.onerror = () => failed('');
  if (/\.mp4$/i.test(url.pathname) || current.canPlayType('application/vnd.apple.mpegurl')) {
    current.src = url.href;
  } else if (window.Hls?.isSupported()) {
    engine = new Hls();
    engine.on(Hls.Events.ERROR, (_, data) => {
      if (data.fatal) failed(data.response?.code ? ' (HTTP ' + data.response.code + ')' : ' (' + data.details + ')');
    });
    engine.loadSource(url.href);
    engine.attachMedia(current);
  } else {
    report('Этот браузер не поддерживает HLS. Попробуй открыть страницу в Chrome или Safari.');
  }
};
