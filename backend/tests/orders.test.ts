import request from "supertest";
import { app, cleanupBusiness, disconnectPrisma, registerBusiness } from "./testHelpers";

describe("orders", () => {
  let token: string;
  let businessId: string;
  let customerId: string;

  beforeAll(async () => {
    const { res } = await registerBusiness();
    token = res.body.token;
    businessId = res.body.business.id;

    const customer = await request(app)
      .post("/api/customers")
      .set({ Authorization: `Bearer ${token}` })
      .send({ name: "Order Customer", phone: "9999911111" });
    customerId = customer.body.customer.id;
  });

  afterAll(async () => {
    await cleanupBusiness(businessId);
    await disconnectPrisma();
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  it("creates an order and computes totals from items", async () => {
    const res = await request(app)
      .post("/api/orders")
      .set(auth())
      .send({
        customerId,
        occasionTag: "Birthday",
        advancePaid: 200,
        items: [
          { description: "1kg chocolate cake", quantity: 1, unitPrice: 900 },
          { description: "Candles", quantity: 2, unitPrice: 25 },
        ],
      });

    expect(res.status).toBe(201);
    expect(Number(res.body.order.totalAmount)).toBe(950);
    expect(Number(res.body.order.balanceDue)).toBe(750);
    expect(res.body.order.status).toBe("INQUIRY");
  });

  it("walks the status pipeline forward but rejects skipping a step", async () => {
    const create = await request(app)
      .post("/api/orders")
      .set(auth())
      .send({ customerId, items: [{ description: "Cupcakes", quantity: 6, unitPrice: 50 }] });
    const orderId = create.body.order.id;

    const toConfirmed = await request(app)
      .patch(`/api/orders/${orderId}/status`)
      .set(auth())
      .send({ status: "CONFIRMED" });
    expect(toConfirmed.status).toBe(200);

    const skip = await request(app)
      .patch(`/api/orders/${orderId}/status`)
      .set(auth())
      .send({ status: "READY" });
    expect(skip.status).toBe(400);
  });

  it("allows cancelling from an in-progress state but not after delivery", async () => {
    const create = await request(app)
      .post("/api/orders")
      .set(auth())
      .send({ customerId, items: [{ description: "Cookies", quantity: 12, unitPrice: 20 }] });
    const orderId = create.body.order.id;

    const cancel = await request(app)
      .patch(`/api/orders/${orderId}/status`)
      .set(auth())
      .send({ status: "CANCELLED" });
    expect(cancel.status).toBe(200);

    const reopen = await request(app)
      .patch(`/api/orders/${orderId}/status`)
      .set(auth())
      .send({ status: "CONFIRMED" });
    expect(reopen.status).toBe(400);
  });

  it("edits items, details and clears optional fields with null", async () => {
    const create = await request(app)
      .post("/api/orders")
      .set(auth())
      .send({
        customerId,
        occasionTag: "Birthday",
        deliveryDate: "2030-01-15T10:00:00.000Z",
        notes: "Write 'Happy birthday'",
        advancePaid: 100,
        items: [{ description: "Choclate cake", quantity: 1, unitPrice: 500 }],
      });
    const orderId = create.body.order.id;

    const edit = await request(app)
      .patch(`/api/orders/${orderId}`)
      .set(auth())
      .send({
        items: [
          { description: "Chocolate cake", quantity: 1, unitPrice: 600 },
          { description: "Candles", quantity: 1, unitPrice: 20 },
        ],
        occasionTag: null,
        deliveryDate: null,
        notes: null,
      });
    expect(edit.status).toBe(200);
    expect(edit.body.order.items.map((i: { description: string }) => i.description).sort()).toEqual([
      "Candles",
      "Chocolate cake",
    ]);
    expect(Number(edit.body.order.totalAmount)).toBe(620);
    expect(Number(edit.body.order.balanceDue)).toBe(520);
    expect(edit.body.order.occasionTag).toBeNull();
    expect(edit.body.order.deliveryDate).toBeNull();
    expect(edit.body.order.notes).toBeNull();
  });

  it("counts invoice payments in the balance when a billed order is edited", async () => {
    const create = await request(app)
      .post("/api/orders")
      .set(auth())
      .send({ customerId, advancePaid: 100, items: [{ description: "Tea cake", quantity: 1, unitPrice: 500 }] });
    const orderId = create.body.order.id;
    const invoice = await request(app).post(`/api/orders/${orderId}/invoice`).set(auth());
    await request(app)
      .post(`/api/invoices/${invoice.body.invoice.id}/payments`)
      .set(auth())
      .send({ amount: 150, method: "cash" });

    const edit = await request(app)
      .patch(`/api/orders/${orderId}`)
      .set(auth())
      .send({ items: [{ description: "Tea cake", quantity: 1, unitPrice: 800 }] });
    expect(edit.status).toBe(200);
    expect(Number(edit.body.order.balanceDue)).toBe(550);
    expect(edit.body.order.invoice.paymentStatus).toBe("PARTIAL");
  });

  it("refuses to edit a cancelled order", async () => {
    const create = await request(app)
      .post("/api/orders")
      .set(auth())
      .send({ customerId, items: [{ description: "Brownies", quantity: 4, unitPrice: 60 }] });
    const orderId = create.body.order.id;
    await request(app).patch(`/api/orders/${orderId}/status`).set(auth()).send({ status: "CANCELLED" });

    const edit = await request(app).patch(`/api/orders/${orderId}`).set(auth()).send({ notes: "too late" });
    expect(edit.status).toBe(400);
  });

  it("stores a cancellation reason only when the order is cancelled", async () => {
    const create = await request(app)
      .post("/api/orders")
      .set(auth())
      .send({ customerId, items: [{ description: "Fruit cake", quantity: 1, unitPrice: 700 }] });
    const orderId = create.body.order.id;

    const confirm = await request(app)
      .patch(`/api/orders/${orderId}/status`)
      .set(auth())
      .send({ status: "CONFIRMED", cancellationReason: "ignored" });
    expect(confirm.status).toBe(200);
    expect(confirm.body.order.cancellationReason).toBeNull();

    const tooLong = await request(app)
      .patch(`/api/orders/${orderId}/status`)
      .set(auth())
      .send({ status: "CANCELLED", cancellationReason: "x".repeat(201) });
    expect(tooLong.status).toBe(400);

    const cancel = await request(app)
      .patch(`/api/orders/${orderId}/status`)
      .set(auth())
      .send({ status: "CANCELLED", cancellationReason: "  Customer cancelled  " });
    expect(cancel.status).toBe(200);
    expect(cancel.body.order.status).toBe("CANCELLED");
    expect(cancel.body.order.cancellationReason).toBe("Customer cancelled");

    const fetched = await request(app).get(`/api/orders/${orderId}`).set(auth());
    expect(fetched.body.order.cancellationReason).toBe("Customer cancelled");
  });

  it("cancels without a reason", async () => {
    const create = await request(app)
      .post("/api/orders")
      .set(auth())
      .send({ customerId, items: [{ description: "Donuts", quantity: 6, unitPrice: 40 }] });

    const cancel = await request(app)
      .patch(`/api/orders/${create.body.order.id}/status`)
      .set(auth())
      .send({ status: "CANCELLED", cancellationReason: "" });
    expect(cancel.status).toBe(200);
    expect(cancel.body.order.cancellationReason).toBeNull();
  });

  it("filters orders by status", async () => {
    const res = await request(app).get("/api/orders").set(auth()).query({ status: "CANCELLED" });
    expect(res.status).toBe(200);
    expect(res.body.orders.every((o: { status: string }) => o.status === "CANCELLED")).toBe(true);
  });
});
