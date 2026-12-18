'use client';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { CreateOrderForm } from '@/components/create-order-form';
import { DateRangePicker } from '@/components/date-range-picker';
import { ORDER_KIND_FILTERS } from '@/components/order-kind-badge';
import { type OrderStatusAction } from '@/components/order-status-actions';
import { OrdersTable } from '@/components/orders-table';
import { controlClass, Pagination, selectClass } from '@/components/table-controls';
import { useDeleteOrder, useOrders, useUpdateOrderStatus } from '@/lib/hooks';
import { useListUrlState, useUrlSearchInput } from '@/lib/list-url-state';
import { ORDER_STATUS, type AdminOrderRow } from '@prime-kicks/types';
import { Suspense, useState } from 'react';
import { formatOrderId } from '@prime-kicks/utils';

const PAGE_SIZE = 10;

function OrdersList() {
  // Page + filters live in the URL so Back from an order lands on the same page.
  const list = useListUrlState();
  const { page, setPage, setFilters } = list;
  const [search, setSearch] = useUrlSearchInput(list, 'q');
  const status = list.get('status');
  const kind = list.get('kind');
  const startDate = list.get('from');
  const endDate = list.get('to');
  const [showCreateOrder, setShowCreateOrder] = useState(false);
  const [orderToDelete, setOrderToDelete] = useState<AdminOrderRow | null>(null);
  const [statusChange, setStatusChange] = useState<{
    order: AdminOrderRow;
    action: OrderStatusAction;
  } | null>(null);

  const { data, isLoading, isError, isFetching } = useOrders({
    page,
    pageSize: PAGE_SIZE,
    search: list.get('q') || undefined,
    status: status || undefined,
    kind: kind || undefined,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
  });

  const updateStatus = useUpdateOrderStatus();
  const deleteOrder = useDeleteOrder();

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-bold">Orders</h1>
        <button
          type="button"
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
          onClick={() => setShowCreateOrder(true)}
        >
          Create Order
        </button>
      </div>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <input
          className={`${controlClass} w-full sm:min-w-56 sm:flex-1`}
          placeholder="Search order ID, customer…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className={`${selectClass} w-full sm:w-auto`}
          value={status}
          onChange={(e) => setFilters({ status: e.target.value })}
        >
          <option value="">All statuses</option>
          <option value={ORDER_STATUS.PENDING}>Pending</option>
          <option value={ORDER_STATUS.APPROVED_PAYMENT_RECEIVED}>
            Approved (Payment Received)
          </option>
          <option value={ORDER_STATUS.APPROVED_PAYMENT_PENDING}>Approved (Payment Pending)</option>
          <option value={ORDER_STATUS.REJECTED}>Rejected</option>
        </select>
        <select
          className={`${selectClass} w-full sm:w-auto`}
          value={kind}
          onChange={(e) => setFilters({ kind: e.target.value })}
          aria-label="Filter by order type"
        >
          <option value="">All order types</option>
          {ORDER_KIND_FILTERS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>

        <DateRangePicker
          start={startDate}
          end={endDate}
          onChange={({ start, end }) => setFilters({ from: start, to: end })}
        />
      </div>

      {isLoading && <p className="text-neutral-500">Loading…</p>}
      {isError && (
        <p className="text-red-600">
          Failed to load. This section is restricted to ADMIN accounts.
        </p>
      )}

      {data && (
        <>
          <OrdersTable
            orders={data.data}
            isFetching={isFetching}
            emptyMessage="No orders match your filters."
            indexOffset={(page - 1) * PAGE_SIZE}
            updatePending={updateStatus.isPending}
            onStatusAction={(order, action) => setStatusChange({ order, action })}
            onDelete={(order) => setOrderToDelete(order)}
          />

          <Pagination
            page={data.meta.page}
            totalPages={data.meta.totalPages}
            total={data.meta.total}
            onPage={setPage}
          />
        </>
      )}

      {/* Create Order modal — only mounted while open, so its reseller/product
          queries don't run in the background behind the orders list. */}
      {showCreateOrder && <CreateOrderForm open onClose={() => setShowCreateOrder(false)} />}

      {/* Delete confirmation */}
      <ConfirmDialog
        open={orderToDelete !== null}
        title="Delete order?"
        description={
          orderToDelete
            ? `"${formatOrderId(orderToDelete.orderNumber)}" will be permanently deleted. This cannot be undone.`
            : ''
        }
        error={deleteOrder.error instanceof Error ? deleteOrder.error.message : undefined}
        isConfirming={deleteOrder.isPending}
        confirmLabel="Delete"
        confirmPendingLabel="Deleting…"
        confirmTone="danger"
        onClose={() => {
          setOrderToDelete(null);
          deleteOrder.reset();
        }}
        onConfirm={() => {
          if (orderToDelete) {
            deleteOrder.mutate(orderToDelete.id, { onSuccess: () => setOrderToDelete(null) });
          }
        }}
      />

      {/* Status change confirmation — one dialog for every transition */}
      <ConfirmDialog
        open={statusChange !== null}
        title="Change order status?"
        description={
          statusChange
            ? `"${formatOrderId(statusChange.order.orderNumber)}" — this will ${statusChange.action.effect}.`
            : ''
        }
        error={updateStatus.error instanceof Error ? updateStatus.error.message : undefined}
        isConfirming={updateStatus.isPending}
        confirmLabel="Confirm"
        confirmPendingLabel="Updating…"
        confirmTone={
          statusChange?.action.tone === 'default' ? 'neutral' : statusChange?.action.tone
        }
        onClose={() => {
          setStatusChange(null);
          updateStatus.reset();
        }}
        onConfirm={() => {
          if (statusChange) {
            // On error the dialog stays open and shows the API message
            // (e.g. insufficient stock when un-rejecting an order).
            updateStatus.mutate(
              { id: statusChange.order.id, status: statusChange.action.status },
              { onSuccess: () => setStatusChange(null) },
            );
          }
        }}
      />
    </div>
  );
}

// `useSearchParams` (page + filters live in the URL) needs a boundary to
// suspend against while the client shell hydrates.
export default function OrdersPage() {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <OrdersList />
    </Suspense>
  );
}
