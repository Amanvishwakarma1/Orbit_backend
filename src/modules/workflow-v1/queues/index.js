const queues = new Map();

export function getQueue(name) {
  if (!queues.has(name)) {
    queues.set(name, {
      add: async () => ({ id: `noop-${Date.now()}` }),
      close: async () => {},
    });
  }
  return queues.get(name);
}

export async function closeAllQueues() {
  queues.clear();
}
