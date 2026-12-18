'use client';

import { DataTable, Pagination } from '@/components/table-controls';
import { useRazorpayPayments, useReconcileRazorpayPayments } from '@/lib/hooks';
import { useListUrlState } from '@/lib/list-url-state';
import { formatCurrency } from '@prime-kicks/utils';
import { type AdminRazorpayPaymentRow } from '@prime-kicks/types';
import { Badge } from '@prime-kicks/ui';
import { createColumnHelper, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import { Suspense, useMemo } from 'react';

const columnHelper = createColumnHelper<AdminRazorpayPaymentRow>();
const PAGE_SIZE = 20;

const STATUS_COLORS: Record<string, 'neutral' | 'success' | 'warning' | 'danger'> = {
  PENDING: 'warning',
  CONSUMING: 'warning',
  CONSUMED: 'success',
  REFUNDED: 'danger',
  FAILED: 'neutral',
  CANCELLED: 'neutral',
};

const STATUS_LABELS: Record<string, string> = {
  PENDING: 'Awaiting payment',
  CONSUMING: 'Processing…',
  CONSUMED: 'Paid',
  REFUNDED: 'Refunded',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

/** How far back the "Check with Razorpay" button looks. */
const SYNC_DAYS = 7;

/**
 * Read-only ledger of every Razorpay checkout attempt — one row per checkout
 * session, not per Order (web storefront only — reseller/credit orders never
 * go through Razorpay, so they never appear here). An abandoned or failed
 * checkout has no Order ID at all; CANCELLED means the customer closed the
 * payment window (or left and never paid); a REFUNDED row means the payment was
 * captured but the cart could no longer be fulfilled (e.g. an item sold out)
 * and was auto-refunded in full — see the reason shown for those.
 */
function RazorpayPaymentsList() {
  // Page lives in the URL so Back / refresh keeps your place.
  const { page, setPage } = useListUrlState();
  const reconcile = useReconcileRazorpayPayments();

  function syncWithRazorpay() {
    if (
      !confirm(
        `Check the last ${SYNC_DAYS} days of checkouts with Razorpay?\n\n` +
          'Any payment Razorpay captured that has no order here will get its order created now ' +
          '(or be auto-refunded if the item is out of stock). If you already created an order by ' +
          'hand for one of these payments, cancel that order first to avoid a duplicate.',
      )
    ) {
      return;
    }
    reconcile.mutate(SYNC_DAYS);
  }
  const { data, isLoading, isError, isFetching } = useRazorpayPayments({
    page,
    pageSize: PAGE_SIZE,
  });

  const columns = useMemo(
    () => [
      columnHelper.accessor('orderNumber', {
        header: 'Order ID',
        cell: (c) => c.getValue() ?? <span className="text-neutral-400">—</span>,
      }),
      columnHelper.accessor('customerName', {
        header: 'Customer',
        cell: (c) => {
          const row = c.row.original;
          if (!row.customerName && !row.customerEmail && !row.customerMobile) {
            return <span className="text-neutral-400">—</span>;
          }
          return (
            <div className="min-w-[180px] text-sm leading-5">
              {row.customerName && <p className="font-medium">{row.customerName}</p>}
              {row.customerEmail && (
                <p className="break-all text-neutral-600">{row.customerEmail}</p>
              )}
              {row.customerMobile && <p className="text-neutral-600">{row.customerMobile}</p>}
              {row.deliveryMobile && (
                <p className="text-xs text-neutral-500">Delivery: {row.deliveryMobile}</p>
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor('razorpayOrderId', {
        header: 'Razorpay Order ID',
        cell: (c) => <span className="font-mono text-xs">{c.getValue()}</span>,
      }),
      columnHelper.accessor('razorpayPaymentId', {
        header: 'Payment Received',
        cell: (c) =>
          c.getValue() ? (
            <span className="font-mono text-xs">{c.getValue()}</span>
          ) : (
            <span className="text-neutral-400">—</span>
          ),
      }),
      columnHelper.accessor('amount', {
        header: 'Amount',
        cell: (c) => formatCurrency(c.getValue() / 100, c.row.original.currency),
      }),
      columnHelper.accessor('status', {
        header: 'Status',
        cell: (c) => {
          const row = c.row.original;
          return (
            <div>
              <Badge tone={STATUS_COLORS[row.status] ?? 'neutral'}>
                {STATUS_LABELS[row.status] ?? row.status}
              </Badge>
              {row.status === 'REFUNDED' && row.refundReason && (
                <p className="mt-1 max-w-[260px] text-xs text-neutral-500">{row.refundReason}</p>
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor('createdAt', {
        header: 'Date',
        cell: (c) =>
          new Date(c.getValue()).toLocaleDateString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
          }),
      }),
    ],
    [],
  );

  const table = useReactTable({
    data: data?.data ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">
          Razorpay Payments
          {data && (
            <span className="ml-2 text-base font-medium text-neutral-500">({data.meta.total})</span>
          )}
        </h1>
        <button
          type="button"
          onClick={syncWithRazorpay}
          disabled={reconcile.isPending}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
        >
          {reconcile.isPending ? 'Checking…' : 'Check with Razorpay'}
        </button>
      </div>

      {reconcile.isSuccess && (
        <p className="mb-4 rounded-md bg-neutral-50 px-4 py-3 text-sm text-neutral-700">
          Checked {reconcile.data.checked} open checkout(s): {reconcile.data.confirmed} order(s)
          created, {reconcile.data.refunded} refunded, {reconcile.data.cancelled} marked cancelled
          {reconcile.data.failed > 0 && `, ${reconcile.data.failed} failed (see API logs)`}.
        </p>
      )}
      {reconcile.isError && (
        <p className="mb-4 text-sm text-red-600">
          Could not check with Razorpay: {reconcile.error.message}
        </p>
      )}

      {isLoading && <p className="text-neutral-500">Loading…</p>}
      {isError && (
        <p className="text-red-600">
          Failed to load. This section is restricted to ADMIN accounts.
        </p>
      )}

      {data && (
        <>
          <DataTable
            table={table}
            isFetching={isFetching}
            emptyMessage="No Razorpay checkout attempts yet."
          />

          <Pagination
            page={data.meta.page}
            totalPages={data.meta.totalPages}
            total={data.meta.total}
            onPage={setPage}
          />
        </>
      )}
    </div>
  );
}

// `useSearchParams` (page + filters live in the URL) needs a boundary to
// suspend against while the client shell hydrates.
export default function RazorpayPaymentsPage() {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <RazorpayPaymentsList />
    </Suspense>
  );
}
