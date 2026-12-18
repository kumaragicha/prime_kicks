'use client';

import { DeleteIcon, IconButton, Toggle } from '@/components/action-controls';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { controlClass, DataTable, Pagination, selectClass } from '@/components/table-controls';
import { useAuth } from '@/lib/auth';
import { useDeleteUser, useSetUserActive, useUsers } from '@/lib/hooks';
import { useListUrlState, useUrlSearchInput } from '@/lib/list-url-state';
import { useToast } from '@/lib/toast';
import type { AdminUserRow } from '@prime-kicks/types';
import { Badge, Button } from '@prime-kicks/ui';
import { createColumnHelper, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import { Suspense, useMemo, useState } from 'react';

const columnHelper = createColumnHelper<AdminUserRow>();
const PAGE_SIZE = 10;

function UsersList() {
  const { user: currentUser } = useAuth();
  const toast = useToast();
  // Page + filters live in the URL so Back / refresh keeps your place.
  const list = useListUrlState();
  const { page, setPage, setFilters } = list;
  const [search, setSearch] = useUrlSearchInput(list, 'q');
  const role = list.get('role');
  const status = list.get('status');
  const [userToDelete, setUserToDelete] = useState<AdminUserRow | null>(null);

  const { data, isLoading, isError, isFetching } = useUsers({
    page,
    pageSize: PAGE_SIZE,
    search: list.get('q') || undefined,
    role: role || undefined,
    status: status || undefined,
  });
  const setActive = useSetUserActive();
  const deleteUser = useDeleteUser();

  const columns = useMemo(
    () => [
      columnHelper.accessor('name', { header: 'Name' }),
      columnHelper.accessor('mobileNo', { header: 'Mobile' }),
      columnHelper.accessor('role', {
        header: 'Role',
        cell: (c) => <Badge>{c.getValue()}</Badge>,
      }),
      columnHelper.accessor('isActive', {
        header: 'Status',
        cell: (c) => (
          <Badge tone={c.getValue() ? 'success' : 'danger'}>
            {c.getValue() ? 'Active' : 'Disabled'}
          </Badge>
        ),
      }),
      columnHelper.display({
        id: 'actions',
        header: () => <div className="text-right">Action</div>,
        cell: (c) => {
          const user = c.row.original;
          const isSelf = currentUser?.id === user.id;
          if (isSelf) {
            return (
              <div className="flex justify-end">
                <Badge tone="neutral">You</Badge>
              </div>
            );
          }
          return (
            <div className="flex justify-end gap-1 items-center">
              <Toggle
                checked={user.isActive}
                label={`${user.isActive ? 'Disable' : 'Enable'} ${user.name}`}
                disabled={setActive.isPending}
                onCheckedChange={(isActive) =>
                  setActive.mutate(
                    { id: user.id, isActive },
                    { onError: (e: Error) => toast.error(e.message) },
                  )
                }
              />
              <IconButton
                label={`Delete ${user.name}`}
                tone="danger"
                onClick={() => setUserToDelete(user)}
              >
                <DeleteIcon />
              </IconButton>
            </div>
          );
        },
      }),
    ],
    [setActive, toast, currentUser?.id],
  );

  const table = useReactTable({
    data: data?.data ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div>
      <h1 className="mb-6 text-2xl font-bold">
        Users
        {data && (
          <span className="ml-2 text-base font-medium text-neutral-500">({data.meta.total})</span>
        )}
      </h1>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <input
          className={`${controlClass} w-full sm:min-w-56 sm:flex-1`}
          placeholder="Search name, email, mobile…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className={`${selectClass} w-full sm:w-auto`}
          value={role}
          onChange={(e) => setFilters({ role: e.target.value })}
        >
          <option value="">All roles</option>
          <option value="ADMIN">Admin</option>
          <option value="RESELLER">Reseller</option>
          <option value="CUSTOMER">Customer</option>
        </select>
        <select
          className={`${selectClass} w-full sm:w-auto`}
          value={status}
          onChange={(e) => setFilters({ status: e.target.value })}
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="disabled">Disabled</option>
        </select>
      </div>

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
            emptyMessage="No users match your filters."
          />

          <Pagination
            page={data.meta.page}
            totalPages={data.meta.totalPages}
            total={data.meta.total}
            onPage={setPage}
          />
        </>
      )}

      <ConfirmDialog
        open={userToDelete !== null}
        title="Delete user?"
        description={
          userToDelete
            ? `“${userToDelete.name}” will be permanently deleted. This cannot be undone.`
            : ''
        }
        error={deleteUser.error instanceof Error ? deleteUser.error.message : undefined}
        isConfirming={deleteUser.isPending}
        onClose={() => {
          setUserToDelete(null);
          deleteUser.reset();
        }}
        onConfirm={() => {
          if (userToDelete) {
            // On error the dialog stays open and surfaces the API message
            // (e.g. "Cannot delete a user that has orders").
            deleteUser.mutate(userToDelete.id, { onSuccess: () => setUserToDelete(null) });
          }
        }}
      />
    </div>
  );
}

// `useSearchParams` (page + filters live in the URL) needs a boundary to
// suspend against while the client shell hydrates.
export default function UsersPage() {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <UsersList />
    </Suspense>
  );
}
