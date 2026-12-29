import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { customersApi, invoicesApi, ordersApi, productsApi } from './api';
import type { OrderStatus, PaymentStatus } from './types';

export function useCustomers(search?: string) {
  return useQuery({
    queryKey: ['customers', search ?? ''],
    queryFn: () => customersApi.list(search).then((r) => r.customers),
  });
}

export function useCustomer(id?: string) {
  return useQuery({
    queryKey: ['customer', id],
    queryFn: () => customersApi.get(id as string).then((r) => r.customer),
    enabled: !!id,
  });
}

export function useCreateCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: customersApi.create,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['customers'] }),
  });
}

export function useUpdateCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Parameters<typeof customersApi.update>[1] }) => customersApi.update(id, input),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['customer', vars.id] });
      // Orders and invoices carry the customer's name and phone.
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['invoice'] });
    },
  });
}

export function useProducts(search: string, enabled = true) {
  return useQuery({
    queryKey: ['products', search],
    queryFn: () => productsApi.list(search).then((r) => r.products),
    enabled,
  });
}

export function useCreateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: productsApi.create,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  });
}

export function useBulkCreateProducts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: productsApi.bulkCreate,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  });
}

export function useUpdateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: { name?: string; unitPrice?: number; unit?: string | null } }) =>
      productsApi.update(id, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  });
}

export function useDeleteProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => productsApi.remove(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  });
}

export function useOrders(filters: { status?: OrderStatus; customerId?: string; from?: string; to?: string } = {}) {
  return useQuery({
    queryKey: ['orders', filters],
    queryFn: () => ordersApi.list(filters).then((r) => r.orders),
  });
}

export function useOrder(id?: string) {
  return useQuery({
    queryKey: ['order', id],
    queryFn: () => ordersApi.get(id as string).then((r) => r.order),
    enabled: !!id,
  });
}

export function useCreateOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ordersApi.create,
    onSuccess: ({ order }) => {
      // Seed the detail cache so the order screen we open next renders at once
      // instead of waiting on a second request.
      qc.setQueryData(['order', order.id], order);
      qc.invalidateQueries({ queryKey: ['orders'] });
    },
  });
}

export function useUpdateOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Parameters<typeof ordersApi.update>[1] }) => ordersApi.update(id, input),
    onSuccess: ({ order }) => {
      qc.setQueryData(['order', order.id], order);
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order', order.id] });
      // A billed order's balance and payment status feed the Money tab.
      qc.invalidateQueries({ queryKey: ['invoices'] });
      if (order.invoice) qc.invalidateQueries({ queryKey: ['invoice', order.invoice.id] });
    },
  });
}

export function useUpdateOrderStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, cancellationReason }: { id: string; status: OrderStatus; cancellationReason?: string | null }) =>
      ordersApi.updateStatus(id, status, cancellationReason),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order', vars.id] });
    },
  });
}

export function useGenerateInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) => ordersApi.generateInvoice(orderId),
    onSuccess: (_data, orderId) => {
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order', orderId] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
    },
  });
}

export function useInvoices(paymentStatus?: PaymentStatus) {
  return useQuery({
    queryKey: ['invoices', paymentStatus ?? ''],
    queryFn: () => invoicesApi.list(paymentStatus).then((r) => r.invoices),
  });
}

export function useInvoice(id?: string) {
  return useQuery({
    queryKey: ['invoice', id],
    queryFn: () => invoicesApi.get(id as string).then((r) => r.invoice),
    enabled: !!id,
  });
}

export function useAddPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ invoiceId, amount, method }: { invoiceId: string; amount: number; method?: string }) =>
      invoicesApi.addPayment(invoiceId, { amount, method }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['invoice', vars.invoiceId] });
      qc.invalidateQueries({ queryKey: ['orders'] });
    },
  });
}
