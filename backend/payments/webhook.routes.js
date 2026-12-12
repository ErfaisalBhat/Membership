const express = require("express");
const PaymentOrder = require("./PaymentOrder");
const { providerByName } = require("./provider");
const { activateOrder, failOrder } = require("./service");
const { recordWebhookPayment } = require("./zohoPage");
const { coversFee } = require("./amounts");

// POST /api/payments/webhook/:provider  (e.g. /api/payments/webhook/zoho)
//
// The gateway calls this when a payment succeeds or fails. The body is kept raw
// because the signature is calculated over the exact bytes received.
// Gateways want a quick 2xx, so the membership is activated after replying.

const router = express.Router();

router.post("/:provider", express.raw({ type: "*/*", limit: "1mb" }), async (req, res) => {
  const provider = providerByName(req.params.provider);
  if (!provider) return res.status(404).json({ message: "Unknown payment provider." });

  let event;
  try {
    event = await provider.parseWebhook(Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "", req.headers);
  } catch (err) {
    console.error(`[WEBHOOK ${provider.name}] Rejected:`, err.message);
    return res.status(400).json({ message: "Invalid webhook." });
  }
  res.json({ received: true });
  if (!event) return;

  try {
    // A payment made in this site's checkout belongs to one of its orders (by payment session).
    const order = event.sessionId ? await PaymentOrder.findOne({ provider: provider.name, providerSessionId: event.sessionId }) : null;
    // Otherwise it was made on a Zoho payment page: kept and matched to an application by email.
    // (Not for checkout payments: their order links them to the application, and matching them
    // by email as well would attach the same payment twice.)
    if (!order) {
      if (event.zohoPayment) await recordWebhookPayment(event.zohoPayment, { liveMode: event.liveMode });
      return;
    }
    // The amount may include Zoho's convenience fee on top of the order amount (see amounts.js).
    if (event.status === "PAID" && event.amount !== undefined && !coversFee(event.amount, order.amount)) {
      return console.error(`[WEBHOOK ${provider.name}] ${order.orderNo}: paid ${event.amount}, expected ${order.amount}. Not activated.`);
    }
    if (event.status === "PAID") await activateOrder(order._id, event);
    else if (event.status === "FAILED") await failOrder(order._id, event.reason);
  } catch (err) {
    console.error(`[WEBHOOK ${provider.name}] Processing failed:`, err);
  }
});

module.exports = router;
