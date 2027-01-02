import { startLocal } from '../local';

export default async function setup(): Promise<() => void> {
  const { local, stop } = await startLocal();
  process.env.VOSLI_LOCAL = JSON.stringify(local);
  return stop;
}
