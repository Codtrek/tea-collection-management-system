import { DEFAULT_DB_POOL_SIZE, dbPoolSize } from './db-pool';

describe('dbPoolSize', () => {
  it('is 5 when DB_POOL_SIZE is unset or blank', () => {
    expect(DEFAULT_DB_POOL_SIZE).toBe(5);
    expect(dbPoolSize({})).toBe(5);
    expect(dbPoolSize({ DB_POOL_SIZE: undefined })).toBe(5);
    expect(dbPoolSize({ DB_POOL_SIZE: '  ' })).toBe(5);
  });

  it('reads a whole number from 1 to 50', () => {
    expect(dbPoolSize({ DB_POOL_SIZE: '1' })).toBe(1);
    expect(dbPoolSize({ DB_POOL_SIZE: ' 8 ' })).toBe(8);
    expect(dbPoolSize({ DB_POOL_SIZE: '50' })).toBe(50);
  });

  it.each(['0', '51', '-3', '2.5', 'abc', '5x', '1e1'])(
    'refuses %p with a clear message',
    (bad) => {
      expect(() => dbPoolSize({ DB_POOL_SIZE: bad })).toThrow(
        /DB_POOL_SIZE must be a whole number from 1 to 50/,
      );
    },
  );
});
