export function buildRedisOptions(overrides = {}) {
  return { ...overrides };
}

export function getRedisClient() {
  return null;
}

export async function testRedisConnection() {
  return true;
}

export async function closeRedisClient() {
  return undefined;
}
