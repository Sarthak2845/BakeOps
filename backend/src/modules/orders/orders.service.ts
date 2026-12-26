import { Prisma, type OrderStatus } from "@prisma/client";
import { prisma } from "../../prisma";
import { ApiError } from "../../utils/apiError";
import { moduleLogger } from "../../utils/logger";
import { MAX_MONEY } from "../../utils/validation";
import type {
  CreateOrderInput,
  ListOrdersQuery,
  UpdateOrderInput,
} from "./orders.schema";

const log = moduleLogger("orders");

const STATUS_ORDER = ["INQUIRY", "CONFIRMED", "IN_PROGRESS", "READY", "DELIVERED"] as const;

function assertValidTransition(current: string, next: string) {
  if (current === next) return;

  if (next === "CANCELLED") {
    if (current === "DELIVERED") {
      throw ApiError.badRequest("A delivered order cannot be cancelled");
    }
    return;
  }

  if (current === "CANCELLED" || current === "DELIVERED") {
    throw ApiError.badRequest(`Order is already ${current.toLowerCase()} and cannot move to ${next}`);
  }

  const currentIndex = STATUS_ORDER.indexOf(current as (typeof STATUS_ORDER)[number]);
  const nextIndex = STATUS_ORDER.indexOf(next as (typeof STATUS_ORDER)[number]);

  if (nextIndex !== currentIndex + 1) {
    throw ApiError.badRequest(
      `Cannot move order from ${current} to ${next}; the pipeline only moves forward one step at a time (${STATUS_ORDER.join(" -> ")})`
    );
  }
}

function computeTotals(
  items: { description: string; quantity: number; unitPrice: number }[],
  advancePaid: number
) {
  const lineItems = items.map((item) => ({
    ...item,
    lineTotal: Math.round(item.quantity * item.unitPrice * 100) / 100,
  }));
  const totalAmount = lineItems.reduce((sum, i) => sum + i.lineTotal, 0);
  if (lineItems.some((i) => i.lineTotal > MAX_MONEY) || totalAmount > MAX_MONEY) {
    throw ApiError.badRequest(`Order total must be at most ${MAX_MONEY}`);
  }
  const balanceDue = Math.max(0, Math.round((totalAmount - advancePaid) * 100) / 100);
  return { lineItems, totalAmount, balanceDue };
}

async function assertCustomerBelongsToBusiness(businessId: string, customerId: string) {
  const customer = await prisma.customer.findFirst({ where: { id: customerId, businessId } });
  if (!customer) throw ApiError.badRequest("Customer not found for this business");
}

export async function createOrder(businessId: string, input: CreateOrderInput) {
  await assertCustomerBelongsToBusiness(businessId, input.customerId);

  const { lineItems, totalAmount, balanceDue } = computeTotals(input.items, input.advancePaid);

  const order = await prisma.order.create({
    data: {
      businessId,
      customerId: input.customerId,
      orderDate: input.orderDate ?? new Date(),
      deliveryDate: input.deliveryDate,
      occasionTag: input.occasionTag,
      advancePaid: input.advancePaid,
      notes: input.notes,
      totalAmount,
      balanceDue,
      items: { create: lineItems },
    },
    include: { items: true, customer: true },
  });

  log.info(
    {
      event: "order.created",
      orderId: order.id,
      customerId: order.customerId,
      status: order.status,
      itemCount: lineItems.length,
      totalAmount,
      advancePaid: input.advancePaid,
      balanceDue,
      deliveryDate: order.deliveryDate,
    },
    "order created"
  );

  return order;
}

export async function listOrders(businessId: string, query: ListOrdersQuery) {
  const where: Prisma.OrderWhereInput = { businessId };

  if (query.status) where.status = query.status;
  if (query.customerId) where.customerId = query.customerId;
  if (query.occasionTag) where.occasionTag = query.occasionTag;
  if (query.from || query.to) {
    where.deliveryDate = {
      ...(query.from ? { gte: query.from } : {}),
      ...(query.to ? { lte: query.to } : {}),
    };
  }

  return prisma.order.findMany({
    where,
    include: { items: true, customer: true, invoice: true },
    orderBy: { deliveryDate: "asc" },
  });
}

async function findOrderOrThrow(businessId: string, orderId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, businessId },
    include: { items: true, customer: true, invoice: true },
  });
  if (!order) throw ApiError.notFound("Order not found");
  return order;
}

export async function getOrder(businessId: string, orderId: string) {
  return findOrderOrThrow(businessId, orderId);
}

export async function updateOrder(businessId: string, orderId: string, input: UpdateOrderInput) {
  const order = await findOrderOrThrow(businessId, orderId);

  if (order.status === "DELIVERED" || order.status === "CANCELLED") {
    log.warn({ event: "order.update_blocked", orderId, status: order.status }, "edit blocked on closed order");
    throw ApiError.badRequest(`Cannot edit an order that is already ${order.status.toLowerCase()}`);
  }

  const advancePaid = input.advancePaid ?? Number(order.advancePaid);
  const items = input.items ?? order.items.map((i) => ({
    description: i.description,
    quantity: Number(i.quantity),
    unitPrice: Number(i.unitPrice),
  }));

  const { lineItems, totalAmount, balanceDue: unpaid } = computeTotals(items, advancePaid);
  let balanceDue = unpaid;

  const updated = await prisma.$transaction(async (tx) => {
    if (input.items) {
      await tx.orderItem.deleteMany({ where: { orderId } });
    }

    // A billed order may already have payments: the balance must count them, and
    // the invoice's status follows the new total (the receipt and PDF render live).
    if (order.invoice) {
      const payments = await tx.payment.findMany({ where: { invoiceId: order.invoice.id } });
      const paid = payments.reduce((sum, p) => sum + Number(p.amount), 0);
      balanceDue = Math.max(0, Math.round((unpaid - paid) * 100) / 100);
      const received = advancePaid + paid;
      await tx.invoice.update({
        where: { id: order.invoice.id },
        data: { paymentStatus: received <= 0 ? "UNPAID" : balanceDue <= 0 ? "PAID" : "PARTIAL" },
      });
    }

    return tx.order.update({
      where: { id: orderId },
      data: {
        deliveryDate: input.deliveryDate,
        occasionTag: input.occasionTag,
        notes: input.notes,
        advancePaid,
        totalAmount,
        balanceDue,
        items: input.items ? { create: lineItems } : undefined,
      },
      include: { items: true, customer: true, invoice: true },
    });
  });

  log.info(
    {
      event: "order.updated",
      orderId,
      changedFields: Object.keys(input).filter((k) => input[k as keyof UpdateOrderInput] !== undefined),
      itemsReplaced: Boolean(input.items),
      invoiced: Boolean(order.invoice),
      totalAmount: { from: Number(order.totalAmount), to: totalAmount },
      balanceDue: { from: Number(order.balanceDue), to: balanceDue },
    },
    "order updated"
  );

  return updated;
}

export async function updateOrderStatus(
  businessId: string,
  orderId: string,
  status: string,
  cancellationReason?: string | null
) {
  const order = await findOrderOrThrow(businessId, orderId);

  try {
    assertValidTransition(order.status, status);
  } catch (err) {
    log.warn(
      { event: "order.status_change_rejected", orderId, fromStatus: order.status, toStatus: status },
      "invalid order status transition"
    );
    throw err;
  }

  // The reason belongs to the act of cancelling: other statuses (and repeat
  // cancels) leave it alone, so older clients that send only { status } still work.
  const cancelling = status === "CANCELLED" && order.status !== "CANCELLED";
  const reason = cancelling ? cancellationReason?.trim() || null : undefined;

  const updated = await prisma.order.update({
    where: { id: orderId },
    data: { status: status as OrderStatus, cancellationReason: reason },
    include: { items: true, customer: true, invoice: true },
  });

  if (order.status !== status) {
    log.info(
      {
        event: "order.status_changed",
        orderId,
        fromStatus: order.status,
        toStatus: status,
        ...(cancelling ? { cancellationReason: reason } : {}),
      },
      `order status ${order.status} -> ${status}`
    );
  }

  return updated;
}

/**
 * Public, no-login order tracking for the customer (<website>/track/:slug/:orderId).
 * Returns only what the customer needs: never notes, the phone number, or other customers.
 */
export async function getPublicOrderTracking(slug: string, orderId: string) {
  const business = await prisma.business.findUnique({
    where: { slug },
    select: { id: true, name: true, slug: true, logoUrl: true, phone: true },
  });
  if (!business) {
    log.warn({ event: "tracking.not_found", slug, orderId, reason: "unknown_business" }, "tracking page not found");
    throw ApiError.notFound("Order not found");
  }

  const order = await prisma.order.findFirst({
    where: { id: orderId, businessId: business.id },
    include: {
      items: true,
      customer: { select: { name: true } },
      invoice: { select: { invoiceNumber: true, paymentStatus: true } },
    },
  });
  if (!order) {
    log.warn({ event: "tracking.not_found", businessId: business.id, slug, orderId, reason: "unknown_order" }, "tracking page not found");
    throw ApiError.notFound("Order not found");
  }

  log.info({ event: "tracking.viewed", businessId: business.id, orderId }, "tracking page viewed");

  return {
    business: { name: business.name, slug: business.slug, logoUrl: business.logoUrl, phone: business.phone },
    order: {
      id: order.id,
      status: order.status,
      orderDate: order.orderDate,
      deliveryDate: order.deliveryDate,
      occasionTag: order.occasionTag,
      updatedAt: order.updatedAt,
      customerFirstName: order.customer.name.trim().split(/\s+/)[0] ?? "",
      items: order.items.map((i) => ({ description: i.description, quantity: Number(i.quantity) })),
      totalAmount: Number(order.totalAmount),
      advancePaid: Number(order.advancePaid),
      balanceDue: Number(order.balanceDue),
      // Once invoiced, the customer can open the receipt and its PDF (both already public).
      invoice: order.invoice
        ? {
            invoiceNumber: order.invoice.invoiceNumber,
            paymentStatus: order.invoice.paymentStatus,
            receiptPath: `/r/${encodeURIComponent(business.slug)}/${encodeURIComponent(order.invoice.invoiceNumber)}`,
            pdfPath: `/r/${encodeURIComponent(business.slug)}/${encodeURIComponent(order.invoice.invoiceNumber)}/pdf`,
          }
        : null,
    },
  };
}

export async function deleteOrder(businessId: string, orderId: string) {
  const order = await findOrderOrThrow(businessId, orderId);
  if (order.invoice) {
    log.warn(
      { event: "order.delete_blocked", orderId, invoiceId: order.invoice.id },
      "delete blocked: order has an invoice"
    );
    throw ApiError.badRequest("Cannot delete an order that already has an invoice");
  }
  await prisma.order.delete({ where: { id: orderId } });
  log.info(
    { event: "order.deleted", orderId, status: order.status, totalAmount: Number(order.totalAmount) },
    "order deleted"
  );
}
