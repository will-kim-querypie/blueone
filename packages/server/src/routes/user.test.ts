import type { Server } from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import type { FindOptions } from 'sequelize';
import { PaymentType } from 'typings';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest';
import { errorHandler } from '@/middlewares';
import { Work } from '@/models';
import userRouter from './user';

vi.hoisted(() => {
  process.env.NODE_ENV = 'development';
});
vi.mock('@/utils/logger', () => ({ default: {} }));

const NOW = new Date('2026-12-25T07:29:27.000Z');

const directWork = {
  charge: 100,
  adjustment: 20,
  subsidy: 10,
  paymentType: PaymentType.DIRECT,
  checkTime: NOW,
};
const cashWork = { ...directWork, paymentType: PaymentType.CASH };

/**
 * 실제 DB 처럼 쿼리의 attributes 에 명시된 컬럼만 채워서 반환합니다.
 */
const mockWorks = (rows: Record<string, unknown>[]) => {
  vi.spyOn(Work, 'findAll').mockImplementation(
    async (options?: FindOptions) => {
      const columns = options?.attributes as string[];

      return rows.map((row) =>
        Work.build(
          Object.fromEntries(columns.map((column) => [column, row[column]])),
          { raw: true, isNewRecord: false },
        ),
      );
    },
  );
};

describe('GET /user/works/analysis', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });

    const app = express();
    app.use((req, res, next) => {
      Object.assign(req, { isAuthenticated: () => true, user: { id: 1 } });
      next();
    });
    app.use('/user', userRouter);
    app.use(errorHandler);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    vi.useRealTimers();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  });

  // 직불: (100 + 20 + 10) * 0.8 = 104
  // 현불: (100 + 20) - ((100 + 20) * 0.2 - 10 * 0.8) = 104
  test.each([
    { by: 'day', key: '25', length: 31 },
    { by: 'month', key: '12', length: 12 },
  ])(
    'by=$by: 직불/현불 업무의 할인/할증과 지원을 반영해 합산한다',
    async ({ by, key, length }) => {
      mockWorks([directWork, cashWork]);

      const res = await fetch(`${baseUrl}/user/works/analysis?by=${by}`);
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(Object.keys(body)).toHaveLength(length);
      expect(body[key]).toBe(208);
    },
  );

  test('완료된 업무가 없으면 빈 배열을 반환한다', async () => {
    mockWorks([]);

    const res = await fetch(`${baseUrl}/user/works/analysis?by=month`);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });
});
