import type { AuthResponse, CouponPreview, Order, Paginated, Product } from '@prime-kicks/types';

export type FilterOption = { id: string; name: string };
export type StoreFilters = {
  brands: FilterOption[];
  categories: FilterOption[];
  tags: FilterOption[];
};

export type HeroSlide = {
  id: string;
  imageUrl: string;
  mobileImageUrl: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  ctaHref: string;
};

export type StoreCart = { id: string; items: StoreCartItem[] };
/** Checkout address fields (same as the checkout form). */
export type SavedAddressInput = {
  name: string;
  email: string;
  mobileNo: string;
  altMobileNo: string;
  line1: string;
  line2: string;
  landmark: string;
  pincode: string;
  city: string;
  state: string;
};
/** A customer's saved checkout address. */
export type SavedAddress = SavedAddressInput & { id: string };
export type StoreCartItem = {
  id: string;
  quantity: number;
  product: Pick<Product, 'id' | 'name' | 'brand' | 'photoUrls' | 'price' | 'currency'>;
  variant: { id: string; size: { label: string } };
};

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api';

/** Error carrying the API's HTTP status and its human-readable message. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Set when the server asks the caller to wait (e.g. OTP resend cooldown). */
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Zod's `flatten()` shape, as returned by the API's validation pipe. */
type ValidationErrors = { formErrors?: string[]; fieldErrors?: Record<string, string[]> };

/** Join specific Zod field/form messages into one readable string (or null). */
function collectValidationMessages(errors?: ValidationErrors): string | null {
  if (!errors) return null;
  const parts: string[] = [];
  if (errors.formErrors?.length) parts.push(...errors.formErrors);
  for (const msgs of Object.values(errors.fieldErrors ?? {})) {
    if (msgs?.length) parts.push(...msgs);
  }
  return parts.length ? parts.join(', ') : null;
}

/**
 * Pull a human-readable message out of a NestJS error body
 * (`{ message, error, statusCode, errors? }`). Validation failures carry the
 * useful text inside `errors` (Zod field errors) while `message` is just the
 * generic "Validation failed" — so those specific messages take priority.
 */
async function toApiError(res: Response): Promise<ApiError> {
  const text = await res.text();
  try {
    const body = JSON.parse(text) as {
      message?: string | string[];
      errors?: ValidationErrors;
      retryAfterSeconds?: number;
    };
    const fieldMessages = collectValidationMessages(body.errors);
    if (fieldMessages) return new ApiError(res.status, fieldMessages);
    const message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    if (message) return new ApiError(res.status, message, body.retryAfterSeconds);
  } catch {
    // non-JSON body — fall through to raw text
  }
  return new ApiError(res.status, text || `Request failed (${res.status})`);
}

const ACCESS_TOKEN_KEY = 'prime-kicks-access-token';
const REFRESH_TOKEN_KEY = 'prime-kicks-refresh-token';

function readStored(key: string): string | null {
  return typeof window === 'undefined' ? null : window.localStorage.getItem(key);
}

// Single choke point for every API call.
//
// This layer knows nothing about storefronts or pricing. The reseller app points
// NEXT_PUBLIC_API_URL at its own `/api`, whose route handler proxies to the real
// API and injects the `x-storefront` secret server-side — so the key is never
// present in this bundle. The public storefront calls the API directly and sends
// no such header at all.
function rawFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${API_URL}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await rawFetch(path, init);
  if (!res.ok) {
    throw await toApiError(res);
  }
  return res.json() as Promise<T>;
}

// Like `request`, but attaches the stored access token when the visitor is
// signed in. The API's optional-auth guard reads the token to decide which
// price to return, falling back to the `x-storefront` header (and then to
// customer pricing) for anonymous visitors — so no token is required, but one
// is used if present.
async function optionalAuthRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const token = readStored(ACCESS_TOKEN_KEY);
  const res = await rawFetch(path, {
    ...init,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init?.headers },
  });
  if (!res.ok) {
    throw await toApiError(res);
  }
  return res.json() as Promise<T>;
}

// Access tokens expire after ~15m. When one lapses, transparently exchange the
// stored refresh token for a fresh pair and retry — instead of bouncing the user
// to the login screen. Concurrent 401s share a single in-flight refresh.
let refreshInFlight: Promise<string | null> | null = null;

function clearTokens() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  window.localStorage.removeItem(REFRESH_TOKEN_KEY);
}

async function refreshAccessToken(): Promise<string | null> {
  const refreshToken = readStored(REFRESH_TOKEN_KEY);
  if (!refreshToken) return null;
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await rawFetch('/auth/refresh', {
          method: 'POST',
          body: JSON.stringify({ refreshToken }),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as AuthResponse;
        window.localStorage.setItem(ACCESS_TOKEN_KEY, data.accessToken);
        window.localStorage.setItem(REFRESH_TOKEN_KEY, data.refreshToken);
        return data.accessToken;
      } catch {
        return null;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

async function authenticatedRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let token = readStored(ACCESS_TOKEN_KEY);
  if (!token) throw new Error('AUTH_REQUIRED');

  let res = await rawFetch(path, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...init?.headers },
  });

  if (res.status === 401) {
    token = await refreshAccessToken();
    if (!token) {
      clearTokens();
      throw new Error('AUTH_REQUIRED');
    }
    res = await rawFetch(path, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...init?.headers },
    });
  }

  if (!res.ok) {
    throw await toApiError(res);
  }
  return res.json() as Promise<T>;
}

export const api = {
  /** `identifier` may be an email address or a mobile number. */
  login: (identifier: string, password: string) =>
    request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    }),
  me: () => authenticatedRequest<AuthResponse['user']>('/auth/me'),
  /**
   * Step 1 of the storefront auth flow: ask for a WhatsApp code.
   *
   * Serves both sign-up and sign-in. `isNewUser` tells the UI whether to collect
   * a name before verifying — an existing number just signs in.
   */
  otpStart: (mobileNo: string) =>
    request<{ mobileNo: string; isNewUser: boolean; expiresInMinutes: number }>('/auth/otp/start', {
      method: 'POST',
      body: JSON.stringify({ mobileNo }),
    }),
  /**
   * Step 2: confirm the code and receive tokens. `name` is required only when
   * step 1 reported `isNewUser` — it creates the account.
   */
  otpVerify: (mobileNo: string, code: string, name?: string) =>
    request<AuthResponse>('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify(name ? { mobileNo, code, name } : { mobileNo, code }),
    }),
  /** Ask for a fresh code, subject to a 60s cooldown. */
  otpResend: (mobileNo: string) =>
    request<{ mobileNo: string; expiresInMinutes: number }>('/auth/otp/resend', {
      method: 'POST',
      body: JSON.stringify({ mobileNo }),
    }),
  /** Request a password-reset link. Always resolves (never reveals if the email exists). */
  forgotPassword: (email: string) =>
    request<{ message: string }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  /** Set a new password using the token from the emailed reset link. */
  resetPassword: (token: string, password: string) =>
    request<{ success: boolean }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, password }),
    }),
  listProducts: (params?: Record<string, string>) => {
    const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
    return optionalAuthRequest<Paginated<Product>>(`/products${qs}`);
  },
  getProduct: (id: string) => optionalAuthRequest<Product>(`/products/${id}`),
  getSimilarProducts: (id: string) => optionalAuthRequest<Product[]>(`/products/${id}/similar`),
  getFilters: () => request<StoreFilters>('/filters'),
  getHeroSlides: () => request<HeroSlide[]>('/hero'),
  addToCart: (productId: string, variantId: string) =>
    authenticatedRequest('/cart/items', {
      method: 'POST',
      body: JSON.stringify({ productId, variantId, quantity: 1 }),
    }),
  getCart: () => authenticatedRequest<StoreCart>('/cart'),
  /** Global pricing settings — used to preview the reseller pickup/label discount. */
  getPricingSetting: () =>
    authenticatedRequest<{ resellerShippingDeduction: number }>('/settings/pricing'),
  updateCartItem: (itemId: string, quantity: number) =>
    authenticatedRequest<StoreCart>(`/cart/items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),
  removeCartItem: (itemId: string) =>
    authenticatedRequest<StoreCart>(`/cart/items/${itemId}`, { method: 'DELETE' }),
  createOrder: (
    body: {
      items: Array<{ productId: string; variantId: string; quantity: number }>;
      /** Pickup orders are collected in store — no shipping address needed. */
      isPickup?: boolean;
      /** Reseller one-click checkout: no address collected, full reseller price. */
      skipAddress?: boolean;
      /** Customer COD orders are collected entirely by the courier at delivery. */
      paymentMethod?: 'COD';
      /** Coupon code, if eligible for the selected payment method. */
      couponCode?: string;
      address?: {
        name: string;
        email?: string;
        altMobileNo?: string;
        mobileNo: string;
        line1: string;
        line2?: string;
        landmark?: string;
        pincode: string;
        city: string;
        state: string;
      };
    },
    // Idempotency key: a retried/double-submitted checkout with the same key
    // returns the original order instead of creating a duplicate.
    idempotencyKey?: string,
  ) =>
    authenticatedRequest<{ id: string; orderNumber: string }>('/orders', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
    }),
  /**
   * Start a Razorpay checkout session for the caller's cart. No order exists
   * yet — one is created only once payment is confirmed (verifyRazorpayPayment).
   */
  startRazorpayCheckout: (
    body: {
      items: Array<{ productId: string; variantId: string; quantity: number }>;
      isPickup?: boolean;
      address?: {
        name: string;
        email?: string;
        altMobileNo?: string;
        mobileNo: string;
        line1: string;
        line2?: string;
        landmark?: string;
        pincode: string;
        city: string;
        state: string;
      };
      /** Coupon code applied at checkout (customer, prepaid only). */
      couponCode?: string;
      /** ONLINE = pay the full total now; COD = ₹300 per shoe now, rest at delivery. */
      paymentMethod?: 'ONLINE' | 'COD';
    },
    // Idempotency key: a retried/double-submitted checkout with the same key
    // reuses the existing session instead of opening a duplicate.
    idempotencyKey?: string,
  ) =>
    authenticatedRequest<{
      keyId: string;
      razorpayOrderId: string;
      amount: number;
      currency: string;
    }>('/payments/razorpay/order', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
    }),
  /**
   * Confirm a Razorpay Checkout success callback. Every outcome here reflects
   * an already-verified payment, including `refunded` (the cart could no
   * longer be fulfilled — e.g. an item sold out — so it was auto-refunded in
   * full and no order was created).
   */
  verifyRazorpayPayment: (body: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  }) =>
    authenticatedRequest<
      | { outcome: 'confirmed' | 'already_confirmed'; orderNumber: string }
      | { outcome: 'refunded' | 'invalid' }
    >('/payments/razorpay/verify', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  /**
   * The customer closed the Razorpay window without paying — marks the
   * checkout Cancelled in admin (still completes if a payment arrives later).
   */
  cancelRazorpayCheckout: (razorpayOrderId: string) =>
    authenticatedRequest<{ cancelled: boolean }>('/payments/razorpay/cancel', {
      method: 'POST',
      body: JSON.stringify({ razorpay_order_id: razorpayOrderId }),
    }),
  /**
   * Validate/preview a coupon against the current cart before paying. Requires a
   * signed-in customer; the API rejects reseller accounts and ineligible codes
   * with a readable message. Returns the discount and discounted total.
   */
  validateCoupon: (body: {
    code: string;
    items: Array<{ productId: string; variantId: string; quantity: number }>;
  }) =>
    authenticatedRequest<CouponPreview>('/coupons/validate', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  /** Get the current user's order history (for the profile page). */
  getMyOrders: () => authenticatedRequest<Order[]>('/orders/my'),
  /** The signed-in customer's saved checkout addresses (most recent first). */
  listSavedAddresses: () => authenticatedRequest<SavedAddress[]>('/address/saved'),
  /** Save a new address for future orders (the API de-duplicates). */
  createSavedAddress: (address: SavedAddressInput) =>
    authenticatedRequest<SavedAddress>('/address/saved', {
      method: 'POST',
      body: JSON.stringify(address),
    }),
  updateSavedAddress: (id: string, address: SavedAddressInput) =>
    authenticatedRequest<SavedAddress>(`/address/saved/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(address),
    }),
  deleteSavedAddress: (id: string) =>
    authenticatedRequest<{ id: string; deleted: boolean }>(`/address/saved/${id}`, {
      method: 'DELETE',
    }),
  parseAddress: (addressBlock: string) =>
    authenticatedRequest<{
      parsed: {
        name: string;
        email: string;
        altMobileNo: string;
        mobileNo: string;
        line1: string;
        line2: string;
        landmark: string;
        pincode: string;
        city: string;
        state: string;
      };
    }>('/address/parse', {
      method: 'POST',
      body: JSON.stringify({ addressBlock }),
    }),
};
