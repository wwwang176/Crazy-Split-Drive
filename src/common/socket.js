// Reconnecting WebSocket client. onStatus('open') fires on every (re)connect.
export function connect(onMessage, onStatus = () => {}) {
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  let ws;
  let delay = 500;
  let timer = null;

  function open() {
    clearTimeout(timer);
    timer = null;
    ws = new WebSocket(url);
    ws.onopen = () => {
      delay = 500;
      onStatus('open');
    };
    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      onMessage(m);
    };
    ws.onclose = () => {
      onStatus('closed');
      if (!timer) timer = setTimeout(open, delay);
      delay = Math.min(5000, delay * 2);
    };
    ws.onerror = () => ws.close();
  }

  open();
  // Phones suspend sockets when locked; reconnect right away when visible again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ws.readyState > 1) {
      delay = 500;
      open();
    }
  });

  return {
    send(msg) {
      if (ws.readyState === 1) ws.send(JSON.stringify(msg));
    },
  };
}

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function storage(key) {
  return {
    get() {
      try {
        return JSON.parse(localStorage.getItem(key));
      } catch {
        return null;
      }
    },
    set(v) {
      try {
        localStorage.setItem(key, JSON.stringify(v));
      } catch {}
    },
    clear() {
      try {
        localStorage.removeItem(key);
      } catch {}
    },
  };
}

// Countdown helper: call set(remainingMs, paused) on every state; text() returns seconds left.
export function countdown() {
  let deadline = 0;
  let frozen = 0;
  let paused = false;
  return {
    set(remainingMs, isPaused) {
      paused = isPaused;
      frozen = remainingMs;
      deadline = performance.now() + remainingMs;
    },
    seconds() {
      const ms = paused ? frozen : Math.max(0, deadline - performance.now());
      return Math.ceil(ms / 1000);
    },
  };
}

export const fmtTime = (ms) => {
  const s = Math.max(0, Math.floor((ms ?? 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
