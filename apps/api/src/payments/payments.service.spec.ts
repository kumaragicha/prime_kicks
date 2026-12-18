import { PaymentsService } from './payments.service';

const MIN = 60 * 1000;

type Session = {
  id: string;
  userId: string;
  razorpayOrderId: string;
  idempotencyKey: string | null;
  itemsJson: unknown;
  addressJson: unknown;
  isPickup: boolean;
  couponCode: string | null;
  paymentMethod: 'ONLINE' | 'COD';
  amount: number;
  currency: string;
  status: string;
  createdAt: Date;
};

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: 's1',
    userId: 'u1',
    razorpayOrderId: 'order_1',
    idempotencyKey: null,
    itemsJson: [{ productId: 'p1', variantId: 'v1', quantity: 1 }],
    addressJson: null,
    isPickup: false,
    couponCode: null,
    paymentMethod: 'ONLINE',
    amount: 30000,
    currency: 'INR',
    status: 'PENDING',
    createdAt: new Date(Date.now() - 60 * MIN),
    ...overrides,
  };
}

function build(opts: { sessions?: Session[]; payment?: unknown; orderPayments?: unknown[] } = {}) {
  const sessions = opts.sessions ?? [session()];
  const byId = (id: string) => sessions.find((s) => s.id === id) ?? null;
  const prisma = {
    razorpayCheckoutSession: {
      findUnique: jest.fn(async ({ where }: { where: Record<string, string> }) => {
        if (where.id) return byId(where.id);
        if (where.razorpayOrderId)
          return sessions.find((s) => s.razorpayOrderId === where.razorpayOrderId) ?? null;
        if (where.idempotencyKey)
          return sessions.find((s) => s.idempotencyKey === where.idempotencyKey) ?? null;
        return null;
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: { where: { id: string } }) => byId(where.id)),
      findMany: jest.fn(async () => sessions),
      updateMany: jest.fn(async () => ({ count: 1 })),
      update: jest.fn(async () => ({})),
      create: jest.fn(async () => ({})),
    },
    order: { update: jest.fn(async () => ({})), findUnique: jest.fn() },
  };
  const razorpay = {
    keyId: 'rzp_test_key',
    verifyPaymentSignature: jest.fn(() => true),
    refundPayment: jest.fn(async () => 'rfnd_1'),
    instance: {
      payments: { fetch: jest.fn(async () => opts.payment) },
      orders: {
        fetchPayments: jest.fn(async () => ({ items: opts.orderPayments ?? [] })),
        create: jest.fn(async () => ({ id: 'order_new' })),
      },
    },
  };
  const orders = {
    create: jest.fn(async () => ({ id: 'o1', orderNumber: '247' })),
    priceCustomerCheckout: jest.fn(async () => ({
      payNow: 300,
      couponCode: null,
      paymentMethod: 'ONLINE',
    })),
  };
  const config = { get: jest.fn(() => 'https://primekicks.in/') };
  const service = new PaymentsService(
    prisma as never,
    razorpay as never,
    orders as never,
    config as never,
  );
  return { service, prisma, razorpay, orders };
}

describe('PaymentsService.cancelCheckout', () => {
  it("only cancels the caller's own still-PENDING session", async () => {
    const { service, prisma } = build();
    await expect(service.cancelCheckout('order_1', 'u1')).resolves.toEqual({ cancelled: true });
    expect(prisma.razorpayCheckoutSession.updateMany).toHaveBeenCalledWith({
      where: { razorpayOrderId: 'order_1', userId: 'u1', status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
  });
});

describe('PaymentsService.handleWebhookEvent', () => {
  const event = {
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1' } } },
  };

  it('creates the order when Razorpay confirms the payment is captured', async () => {
    const { service, orders, razorpay } = build({
      payment: { status: 'captured', order_id: 'order_1', amount: 30000 },
    });
    await service.handleWebhookEvent(event);
    expect(razorpay.instance.payments.fetch).toHaveBeenCalledWith('pay_1');
    expect(orders.create).toHaveBeenCalledTimes(1);
  });

  it('ignores a webhook Razorpay does not back up (forged / wrong order / wrong amount)', async () => {
    for (const payment of [
      { status: 'failed', order_id: 'order_1', amount: 30000 },
      { status: 'captured', order_id: 'order_other', amount: 30000 },
      { status: 'captured', order_id: 'order_1', amount: 100 },
    ]) {
      const { service, orders } = build({ payment });
      await service.handleWebhookEvent(event);
      expect(orders.create).not.toHaveBeenCalled();
    }
  });

  it('does not throw when Razorpay cannot be reached', async () => {
    const { service, orders, razorpay } = build();
    razorpay.instance.payments.fetch.mockRejectedValueOnce(new Error('timeout'));
    await expect(service.handleWebhookEvent(event)).resolves.toBeUndefined();
    expect(orders.create).not.toHaveBeenCalled();
  });

  it('still confirms a session the customer had CANCELLED (paid after closing the window)', async () => {
    const { service, prisma, orders } = build({
      sessions: [session({ status: 'CANCELLED' })],
      payment: { status: 'captured', order_id: 'order_1', amount: 30000 },
    });
    await service.handleWebhookEvent(event);
    expect(prisma.razorpayCheckoutSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 's1', status: { in: ['PENDING', 'CANCELLED'] } },
      }),
    );
    expect(orders.create).toHaveBeenCalledTimes(1);
  });
});

describe('PaymentsService.reconcileOpenSessions', () => {
  it('creates the order for a checkout Razorpay captured but we never recorded', async () => {
    const { service, orders } = build({
      orderPayments: [
        { id: 'pay_failed', status: 'failed', amount: 30000 },
        { id: 'pay_ok', status: 'captured', amount: 30000 },
      ],
    });
    const summary = await service.reconcileOpenSessions('test');
    expect(orders.create).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({ checked: 1, confirmed: 1, cancelled: 0 });
  });

  it('marks an old unpaid PENDING checkout CANCELLED', async () => {
    const { service, prisma, orders } = build({ orderPayments: [] });
    const summary = await service.reconcileOpenSessions('test');
    expect(orders.create).not.toHaveBeenCalled();
    expect(prisma.razorpayCheckoutSession.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    expect(summary.cancelled).toBe(1);
  });

  it('leaves a recent or still-in-flight checkout alone', async () => {
    for (const opts of [
      { sessions: [session({ createdAt: new Date(Date.now() - 10 * MIN) })], orderPayments: [] },
      { orderPayments: [{ id: 'pay_x', status: 'created', amount: 30000 }] },
    ]) {
      const { service, prisma, orders } = build(opts);
      const summary = await service.reconcileOpenSessions('test');
      expect(orders.create).not.toHaveBeenCalled();
      expect(prisma.razorpayCheckoutSession.updateMany).not.toHaveBeenCalled();
      expect(summary.cancelled).toBe(0);
    }
  });

  it('keeps going when one Razorpay lookup fails', async () => {
    const { service, razorpay } = build({
      sessions: [session(), session({ id: 's2', razorpayOrderId: 'order_2' })],
    });
    razorpay.instance.orders.fetchPayments
      .mockRejectedValueOnce(new Error('rate limited'))
      .mockResolvedValueOnce({ items: [] });
    const summary = await service.reconcileOpenSessions('test');
    expect(summary).toMatchObject({ checked: 2, failed: 1, cancelled: 1 });
  });
});

describe('PaymentsService.startWebCheckout', () => {
  const input = {
    items: [{ productId: 'p1', variantId: 'v1', quantity: 1 }],
    paymentMethod: 'ONLINE' as const,
  };

  it('reopens a CANCELLED session on retry with the same key instead of a new Razorpay order', async () => {
    const { service, prisma, razorpay } = build({
      sessions: [session({ status: 'CANCELLED', idempotencyKey: 'key-1' })],
    });
    const result = await service.startWebCheckout('u1', input as never, 'key-1');
    expect(result.razorpayOrderId).toBe('order_1');
    expect(prisma.razorpayCheckoutSession.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', status: 'CANCELLED' },
      data: { status: 'PENDING' },
    });
    expect(razorpay.instance.orders.create).not.toHaveBeenCalled();
  });

  it("never hands out another user's session for a reused key", async () => {
    const { service, prisma } = build({
      sessions: [session({ userId: 'someone-else', idempotencyKey: 'key-1' })],
    });
    const result = await service.startWebCheckout('u1', input as never, 'key-1');
    expect(result.razorpayOrderId).toBe('order_new');
    expect(prisma.razorpayCheckoutSession.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ idempotencyKey: null }) }),
    );
  });
});

describe('PaymentsService.handleRedirectCallback', () => {
  it('does not double the slash when WEB_APP_URL ends with one', async () => {
    const { service } = build();
    await expect(service.handleRedirectCallback({})).resolves.toBe(
      'https://primekicks.in/orders?payment=failed',
    );
  });
});
