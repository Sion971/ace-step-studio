// services/presence.ts
//
// Tells the server "a Studio page is open", by holding one Server-Sent Events connection to /api/presence for as long as the
// page lives. When the last page is closed the server (started with run.sh --quit-on-close, which the desktop launcher does)
// stops itself and the engine; see server/src/services/presence.ts. The browser reconnects by itself after a network blip.
//
// The server also says which library it has. Another one after a restart (a backup restored): the page still shows the songs, and holds the
// account, of the former one, so it reads itself again.

export function startPresence(reload: () => void = () => window.location.reload()): EventSource | null {
  if (typeof EventSource === 'undefined') return null;
  try {
    const stream = new EventSource('/api/presence');
    let library: string | null = null;
    stream.addEventListener('library', ({ data }) => {
      if (library !== null && library !== data) reload();
      library = data;
    });
    return stream;
  } catch {
    return null; // a missing server-side stop is never worth a broken page
  }
}
