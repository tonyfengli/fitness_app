/** Something that may take too long: past `ms` it counts as failed, and whoever asked goes on without it */
export async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooSlow = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`not done after ${ms / 1000} seconds`)), ms)));
  return Promise.race([work, tooSlow]).finally(() => clearTimeout(timer));
}
