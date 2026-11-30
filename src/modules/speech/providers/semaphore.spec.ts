import { Semaphore } from './semaphore';

describe('Semaphore', () => {
  it('grants up to its size at once, then refuses after the wait', async () => {
    const slots = new Semaphore(1);
    expect(await slots.acquire(0)).toBe(true);
    expect(await slots.acquire(0)).toBe(false);
    expect(await slots.acquire(10)).toBe(false);
  });

  it('hands a released slot to the oldest waiter', async () => {
    const slots = new Semaphore(1);
    await slots.acquire(0);
    const waiting = slots.acquire(1_000);
    slots.release();
    expect(await waiting).toBe(true);
    expect(await slots.acquire(0)).toBe(false);
    slots.release();
    expect(await slots.acquire(0)).toBe(true);
  });

  it('forgets a waiter that gave up', async () => {
    const slots = new Semaphore(1);
    await slots.acquire(0);
    expect(await slots.acquire(5)).toBe(false);
    slots.release();
    expect(await slots.acquire(0)).toBe(true);
  });
});
