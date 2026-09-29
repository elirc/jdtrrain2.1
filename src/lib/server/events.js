const globalState = globalThis;

if (!globalState.__eventHub) {
  globalState.__eventHub = {
    channels: new Map(),
  };
}

const eventHub = globalState.__eventHub;

export function subscribe(channel, callback) {
  if (!eventHub.channels.has(channel)) {
    eventHub.channels.set(channel, new Set());
  }

  const listeners = eventHub.channels.get(channel);
  listeners.add(callback);

  return () => {
    listeners.delete(callback);
    if (listeners.size === 0) {
      eventHub.channels.delete(channel);
    }
  };
}

export function publish(channel, payload) {
  const listeners = eventHub.channels.get(channel);
  if (!listeners) {
    return;
  }

  for (const listener of listeners) {
    listener(payload);
  }
}
