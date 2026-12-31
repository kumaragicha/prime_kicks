import type { UserRole } from './user';

/** Order status constants — use these instead of raw string literals everywhere. */
export const ORDER_STATUS = {
  PENDING: 'PENDING',
  APPROVED_PAYMENT_RECEIVED: 'APPROVED_PAYMENT_RECEIVED',
  APPROVED_PAYMENT_PENDING: 'APPROVED_PAYMENT_PENDING',
  REJECTED: 'REJECTED',
} as const;

export type OrderStatus = (typeof ORDER_STATUS)[keyof typeof ORDER_STATUS];

/** Payment status constants — used for both paymentStatus and shippingStatus. */
export const PAYMENT_STATUS = {
  PENDING: 'PENDING',
  RECEIVED: 'RECEIVED',
} as const;

export type PaymentStatus = (typeof PAYMENT_STATUS)[keyof typeof PAYMENT_STATUS];

/** Order type constants. */
export const ORDER_TYPE = {
  BULK: 'BULK',
  SINGLE: 'SINGLE',
} as const;

export type OrderType = (typeof ORDER_TYPE)[keyof typeof ORDER_TYPE];

/** Shipmozo shipment lifecycle — mirrors the API's ShipmentStatus enum. */
export const SHIPMENT_STATUS = {
  NOT_SHIPPED: 'NOT_SHIPPED',
  PUSHED: 'PUSHED',
  ASSIGNED: 'ASSIGNED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
} as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUS)[keyof typeof SHIPMENT_STATUS];

/**
 * An order's Shipmozo shipment. Customers receive only the courier/tracking/
 * status; the Shipmozo ids and last error are admin-only (optional here).
 */
export interface OrderShipment {
  status: ShipmentStatus;
  courierPartner: string | null;
  trackingId: string | null;
  pushedAt: string | null;
  shipmozoOrderId?: string | null;
  shipmozoReferenceId?: string | null;
  error?: string | null;
}

export interface OrderItem {
  id: string;
  productId: string;
  title: string;
  sku: string;
  sizeLabel: string | null;
  quantity: number;
  unitPrice: number;
  product: {
    photoUrls: string[];
  };
}

export interface OrderAddress {
  name: string;
  email: string | null;
  altMobileNo: string | null;
  mobileNo: string;
  line1: string;
  line2: string;
  landmark: string;
  pincode: string;
  city: string;
  state: string;
}

/**
 * What kind of order this is, for the admin:
 * PREPAID  — web customer paid online in full (Razorpay)
 * COD      — ₹300-per-shoe courier fee paid online; shoe amount paid to courier at delivery
 * RESELLER — placed by / for a reseller account (pay-later, reseller pricing)
 * CREDIT   — bulk order billed to a credit customer
 * CUSTOMER — older customer order with no recorded payment method
 */
export type OrderKind = 'PREPAID' | 'COD' | 'RESELLER' | 'CREDIT' | 'CUSTOMER';

export interface Order {
  id: string;
  orderNumber: string;
  userId: string;
  userName: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  orderType: OrderType;
  shippingStatus: PaymentStatus;
  items: OrderItem[];
  subtotal: number;
  shipping: number;
  /** Coupon discount applied (whole rupees; 0 when none). */
  discount: number;
  /** Code of the coupon redeemed on this order, if any. */
  couponCode: string | null;
  /** Web customer orders: ONLINE (paid in full) or COD; null otherwise. */
  paymentMethod: 'ONLINE' | 'COD' | null;
  /** Amount paid online at checkout (the full total for ONLINE; ₹300 per shoe for COD). */
  advancePaid: number;
  /** COD only: balance the courier collects on delivery (0 otherwise). */
  codAmount: number;
  orderKind: OrderKind;
  /** Razorpay payment id for web orders paid online (ONLINE only). */
  razorpayPaymentId: string | null;
  total: number;
  currency: 'INR';
  /** True when the customer will pick the order up in store (no shipment). */
  isPickup: boolean;
  address: OrderAddress | null;
  shipment: OrderShipment;
  createdAt: string;
  updatedAt: string;
}

export interface AdminOrderRow {
  id: string;
  orderNumber: string;
  userName: string;
  /** Mobile number of whoever placed the order (reseller / customer account). */
  userMobile: string | null;
  /** Order owner's account role — shown under the name. 'CREDIT' = a bulk
   *  credit-customer account (not a login user). */
  userRole: UserRole | 'CREDIT';
  /** True when the order is collected in store (no shipment needed). */
  isPickup: boolean;
  /** Delivery/recipient contact name (from the shipping address). Shown under
   *  the orderer's name for reseller orders, where the two often differ. */
  deliveryName: string | null;
  status: OrderStatus;
  shipmentStatus: ShipmentStatus;
  /** AWB / tracking number once a courier is assigned, else null. */
  trackingId: string | null;
  /** Assigned courier name once a courier is assigned, else null. */
  courierPartner: string | null;
  itemsCount: number;
  total: number;
  /** Web customer orders: ONLINE or COD; null for reseller/credit/admin orders. */
  paymentMethod: 'ONLINE' | 'COD' | null;
  /** COD only: balance still to collect on delivery. */
  codAmount: number;
  orderKind: OrderKind;
  currency: string;
  createdAt: string;
}

export type CreateOrderInput = {
  userId: string;
  items: Array<{ productId: string; variantId: string; quantity: number }>;
};

/**
 * Checkout-session lifecycle for the admin-only, read-only Razorpay payments
 * table. Reflects RazorpayCheckoutSession.status — reseller/credit orders
 * never create a session, so they never appear in this table.
 */
export const RAZORPAY_PAYMENT_STATUS = {
  /** Checkout opened, not yet confirmed. */
  PENDING: 'PENDING',
  /** Payment signature verified, Order creation in progress (transient — a
   *  row stuck here means it crashed mid-flight and needs manual follow-up:
   *  payment captured, no order, no refund). */
  CONSUMING: 'CONSUMING',
  /** Payment verified, Order created. */
  CONSUMED: 'CONSUMED',
  /** Payment captured but the order couldn't be fulfilled (e.g. an item sold
   *  out in the meantime) — auto-refunded, no Order exists. */
  REFUNDED: 'REFUNDED',
  /** Payment never completed — informational only. */
  FAILED: 'FAILED',
  /** Customer closed the payment window without paying, or never came back
   *  (auto-marked after a while). Not final: if Razorpay later reports a
   *  captured payment for it, the order is still created. */
  CANCELLED: 'CANCELLED',
} as const;

export type RazorpayPaymentStatus =
  (typeof RAZORPAY_PAYMENT_STATUS)[keyof typeof RAZORPAY_PAYMENT_STATUS];

/** One row of the admin-only, read-only Razorpay payments table — one per
 *  checkout session (not per Order; an abandoned/failed/refunded checkout
 *  has no Order at all, but still shows up here). */
export interface AdminRazorpayPaymentRow {
  id: string;
  /** Null until the session is CONSUMED (payment verified, Order created). */
  orderNumber: string | null;
  razorpayOrderId: string;
  /** Set once captured — kept even if later refunded. */
  razorpayPaymentId: string | null;
  status: RazorpayPaymentStatus;
  /** Why the order couldn't be fulfilled — set only when status is REFUNDED. */
  refundReason: string | null;
  amount: number;
  currency: string;
  createdAt: string;
  /** Who started the checkout — account details, falling back to the delivery
   *  address entered at checkout when the account has no email. */
  customerName: string | null;
  customerEmail: string | null;
  customerMobile: string | null;
  /** Mobile entered on the delivery address, only when it differs from the account's. */
  deliveryMobile: string | null;
}
