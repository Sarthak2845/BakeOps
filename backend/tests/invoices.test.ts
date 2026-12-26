import { readFileSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import { prisma } from "../src/prisma";
import { app, cleanupBusiness, disconnectPrisma, registerBusiness } from "./testHelpers";

describe("invoices (core loop)", () => {
  let token: string;
  let businessId: string;
  let businessSlug: string;
  let customerId: string;

  beforeAll(async () => {
    const { res } = await registerBusiness({ businessName: `Mom's Cakes ${Date.now()}` });
    token = res.body.token;
    businessId = res.body.business.id;
    businessSlug = res.body.business.slug;

    const customer = await request(app)
      .post("/api/customers")
      .set({ Authorization: `Bearer ${token}` })
      .send({ name: "Invoice Customer", phone: "9999922222" });
    customerId = customer.body.customer.id;
  });

  afterAll(async () => {
    await cleanupBusiness(businessId);
    await disconnectPrisma();
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  it("runs the full core loop: order -> invoice -> public receipt -> payment", async () => {
    const order = await request(app)
      .post("/api/orders")
      .set(auth())
      .send({
        customerId,
        advancePaid: 100,
        items: [{ description: "2kg vanilla cake", quantity: 1, unitPrice: 1500 }],
      });
    const orderId = order.body.order.id;

    const invoiceRes = await request(app).post(`/api/orders/${orderId}/invoice`).set(auth());
    expect(invoiceRes.status).toBe(201);
    expect(invoiceRes.body.invoice.invoiceNumber).toMatch(/^[A-Z]+-\d{4}-\d{4}$/);
    expect(invoiceRes.body.invoice.pdfUrl).toMatch(/^\/r\/[^/]+\/[^/]+\/pdf$/);

    const invoiceId = invoiceRes.body.invoice.id;
    const invoiceNumber = invoiceRes.body.invoice.invoiceNumber;

    const duplicate = await request(app).post(`/api/orders/${orderId}/invoice`).set(auth());
    expect(duplicate.status).toBe(409);

    const publicView = await request(app).get(`/r/${businessSlug}/${invoiceNumber}`);
    expect(publicView.status).toBe(200);
    expect(publicView.text).toContain("Invoice Customer");
    expect(publicView.text).toContain(invoiceNumber);

    const pdf = await request(app).get(invoiceRes.body.invoice.pdfUrl);
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toMatch(/^application\/pdf/);
    expect(Buffer.from(pdf.body).subarray(0, 5).toString()).toBe("%PDF-");

    const partialPayment = await request(app)
      .post(`/api/invoices/${invoiceId}/payments`)
      .set(auth())
      .send({ amount: 500, method: "cash" });
    expect(partialPayment.status).toBe(201);
    expect(partialPayment.body.invoice.paymentStatus).toBe("PARTIAL");

    // ₹100 advance + ₹500 + ₹900 = ₹1,500, the full total.
    const finalPayment = await request(app)
      .post(`/api/invoices/${invoiceId}/payments`)
      .set(auth())
      .send({ amount: 900, method: "upi" });
    expect(finalPayment.status).toBe(201);
    expect(finalPayment.body.invoice.paymentStatus).toBe("PAID");
    expect(Number(finalPayment.body.invoice.order.balanceDue)).toBe(0);
  });

  async function invoicedOrder(total: number, advancePaid: number) {
    const order = await request(app)
      .post("/api/orders")
      .set(auth())
      .send({ customerId, advancePaid, items: [{ description: "Cake", quantity: 1, unitPrice: total }] });
    const invoice = await request(app).post(`/api/orders/${order.body.order.id}/invoice`).set(auth());
    return { orderId: order.body.order.id as string, invoiceId: invoice.body.invoice.id as string };
  }

  const pay = (invoiceId: string, amount: number) =>
    request(app).post(`/api/invoices/${invoiceId}/payments`).set(auth()).send({ amount, method: "cash" });

  it("settles an order with an advance when the balance is paid in one go (#45)", async () => {
    const { invoiceId } = await invoicedOrder(620, 200);

    const res = await pay(invoiceId, 420);
    expect(res.status).toBe(201);
    expect(res.body.invoice.paymentStatus).toBe("PAID");
    expect(Number(res.body.invoice.order.balanceDue)).toBe(0);
  });

  it("counts the advance across several payments (#45)", async () => {
    const { invoiceId } = await invoicedOrder(620, 200);

    const first = await pay(invoiceId, 200);
    expect(first.body.invoice.paymentStatus).toBe("PARTIAL");
    expect(Number(first.body.invoice.order.balanceDue)).toBe(220);

    const second = await pay(invoiceId, 220);
    expect(second.body.invoice.paymentStatus).toBe("PAID");
    expect(Number(second.body.invoice.order.balanceDue)).toBe(0);
  });

  it("repairs invoices left wrong by the old rule (migration for #45)", async () => {
    // State the old code produced: ₹1,400 paid on a ₹1,500 order with ₹100 advance.
    const { orderId, invoiceId } = await invoicedOrder(1500, 100);
    await prisma.payment.create({ data: { invoiceId, amount: 1400 } });
    await prisma.order.update({ where: { id: orderId }, data: { balanceDue: 100 } });
    await prisma.invoice.update({ where: { id: invoiceId }, data: { paymentStatus: "PARTIAL" } });
    // And one with an advance but nothing paid on the invoice yet.
    const untouched = await invoicedOrder(800, 300);

    const sql = readFileSync(
      join(__dirname, "../prisma/migrations/20261226000000_recompute_invoice_balances/migration.sql"),
      "utf8"
    );
    for (const statement of sql.split(/;\s*\n/).filter((s) => /\b(UPDATE|WITH)\b/.test(s))) {
      await prisma.$executeRawUnsafe(statement);
    }

    const fixed = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { order: true } });
    expect(fixed.paymentStatus).toBe("PAID");
    expect(Number(fixed.order.balanceDue)).toBe(0);

    const partial = await prisma.invoice.findUniqueOrThrow({ where: { id: untouched.invoiceId }, include: { order: true } });
    expect(partial.paymentStatus).toBe("PARTIAL");
    expect(Number(partial.order.balanceDue)).toBe(500);
  });

  it("returns 404 for an unknown public invoice", async () => {
    const res = await request(app).get(`/r/${businessSlug}/DOES-NOT-EXIST`);
    expect(res.status).toBe(404);
  });
});
