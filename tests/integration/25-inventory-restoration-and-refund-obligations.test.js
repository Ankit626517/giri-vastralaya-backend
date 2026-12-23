import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import request from 'supertest';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import app from '../../src/app/app.js';
import { INVENTORY_RESTORATION_STATUSES } from '../../src/constants/cancellation-constants.js';
import { ORDER_STATUSES, PAYMENT_METHODS } from '../../src/constants/order-constants.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import InventoryLog from '../../src/models/inventory-log-model.js';
import InventoryRestoration from '../../src/models/inventory-restoration-model.js';
import Order from '../../src/models/order-model.js';
import Product from '../../src/models/product-model.js';
import ShippingPincode from '../../src/models/shipping-pincode-model.js';
import ShippingRate from '../../src/models/shipping-rate-model.js';
import ShippingZone from '../../src/models/shipping-zone-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { confirmCodOrder } from '../../src/services/cod-confirmation-service.js';
import { createAccessToken } from '../../src/utils/token.js';

describe('Integration 25: Hybrid Inventory Restoration & Admin Verification', () => {
  let adminUser;
  let adminToken;
  let customer;
  let customerToken;
  let productId;
  let variantId;
  let rateId;

  const placeAndConfirmCod = async (qty = 3) => {
    await Cart.findOneAndUpdate(
      { user: customer._id },
      { $set: { items: [{ product: productId, variantSku: 'GV-C412-S25-L', quantity: qty }] } },
      { upsert: true },
    );
    const addrId = customer.addresses[0]._id.toString();
    const preview = await request(app)
      .post('/api/v1/checkout/preview')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: addrId,
        shippingRateId: rateId.toString(),
        paymentMethod: PAYMENT_METHODS.COD,
      });
    assert.equal(preview.status, 200);
    const placed = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', `c412-s25-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
      .send({
        addressId: addrId,
        shippingRateId: rateId.toString(),
        paymentMethod: PAYMENT_METHODS.COD,
        checkoutFingerprint: preview.body.data.checkoutFingerprint,
      });
    assert.equal(placed.status, 201);
    await confirmCodOrder({ orderId: placed.body.data.orderId, userId: customer._id });
    return placed.body.data;
  };

  before(async () => {
    await migrateIndexes({ apply: true });
    await StoreSettings.findOneAndUpdate(
      { singletonKey: 'default' },
      {
        $set: {
          order: {
            acceptOrders: true,
            minOrderAmount: 0,
            maxOrderAmount: null,
            allowCancellation: true,
          },
          payment: { codEnabled: true, onlinePaymentEnabled: true, codExtraCharge: 0 },
          shipping: {
            standardShippingCharge: 0,
            freeShippingEnabled: false,
            freeShippingThreshold: null,
          },
          tax: {
            gstRegistered: false,
            taxPricingMode: 'inclusive',
            taxPolicyApproved: true,
            shippingTaxMode: 'exempt',
            codTaxMode: 'exempt',
            roundingMode: 'rate_group_half_up',
            invoicePrefix: 'GV',
          },
          availability: { maintenanceMode: false, maintenanceMessage: '' },
        },
      },
      { upsert: true },
    );

    const cat = await Category.create({
      name: 'C412 Suite 25',
      slug: `c412-s25-${Date.now()}`,
      isActive: true,
      isDeleted: false,
    });
    const prod = await Product.create({
      title: 'C412 Silk Saree',
      slug: `c412-saree-${Date.now()}`,
      description: 'Test saree for hybrid inventory restoration',
      category: cat._id,
      basePrice: 250000,
      gender: 'women',
      fabric: 'Silk',
      fit: 'regular',
      isActive: true,
      isDeleted: false,
      gstPercent: 5,
      hsnCode: '5007',
      imageKeys: ['products/c412-saree.jpg'],
      variants: [{ color: 'Red', colorKey: 'red', size: 'L', sku: 'GV-C412-S25-L', stock: 20 }],
    });
    productId = prod._id;
    variantId = prod.variants[0]._id;

    adminUser = await User.create({
      name: 'C412 S25 Admin',
      email: `c412.s25.admin.${Date.now()}@example.test`,
      phone: '9876543211',
      password: 'HashedAdminPassword123!',
      role: 'admin',
      emailVerified: true,
      isDeleted: false,
    });
    adminToken = createAccessToken(adminUser);

    const zone = await ShippingZone.create({
      name: 'C412 S25 Zone',
      code: `C412_S25_${Date.now()}`,
      scope: 'national',
      priority: 1,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    });
    await ShippingPincode.create({
      pincode: '221002',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      shippingZone: zone._id,
      isServiceable: true,
      codAvailable: true,
      isActive: true,
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    });
    const rate = await ShippingRate.create({
      shippingZone: zone._id,
      code: `STD25_${Date.now()}`,
      name: 'Standard',
      deliveryType: 'standard',
      calculationType: 'flat',
      baseCharge: 0,
      minDeliveryDays: 2,
      maxDeliveryDays: 5,
      freeShippingEligible: false,
      codAvailable: true,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    });
    rateId = rate._id;

    customer = await User.create({
      name: 'C412 S25 Customer',
      email: `c412.s25.cust.${Date.now()}@example.test`,
      phone: '9876543212',
      password: 'HashedCustomerPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
      addresses: [
        {
          name: 'C412 S25 Customer',
          phone: '9876543212',
          line1: '10 Godowlia',
          city: 'Varanasi',
          state: 'Uttar Pradesh',
          pincode: '221002',
          country: 'IN',
          type: 'home',
          isDefault: true,
        },
      ],
    });
    customerToken = createAccessToken(customer);
  });

  it('87. Keeps committed stock unavailable on cancellation, restores only verified resellable units, handles idempotent & conflicting resolutions', async () => {
    const placed = await placeAndConfirmCod(3);
    const stockAfterConfirm = (await Product.findById(productId).lean()).variants[0].stock;
    assert.equal(stockAfterConfirm, 17);

    const cancelRes = await request(app)
      .post(`/api/v1/orders/${placed.orderId}/cancel`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ reasonCode: 'CHANGED_MIND' });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.body.data.status, ORDER_STATUSES.CANCELLED);

    // Stock remains unavailable (17) until admin verifies!
    assert.equal((await Product.findById(productId).lean()).variants[0].stock, 17);

    const restoration = await InventoryRestoration.findOne({ order: placed.orderId }).lean();
    assert.ok(restoration);
    assert.equal(restoration.status, INVENTORY_RESTORATION_STATUSES.PENDING_VERIFICATION);

    // Customer cannot list or resolve restorations
    const custForbidden = await request(app)
      .get('/api/v1/admin/inventory-restorations')
      .set('Authorization', `Bearer ${customerToken}`);
    assert.equal(custForbidden.status, 403);

    // Admin lists pending restorations
    const listRes = await request(app)
      .get('/api/v1/admin/inventory-restorations?status=PENDING_VERIFICATION')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(listRes.status, 200);
    assert.ok(listRes.body.data.restorations.some((r) => r.id === restoration._id.toString()));

    // Admin resolves: 2 resellable, 1 non-resellable (damaged)
    const resolvePayload = {
      items: [
        {
          variantId: variantId.toString(),
          resellableQuantity: 2,
          nonResellableQuantity: 1,
          dispositionNote: 'Water damage on packaging',
        },
      ],
      reasonNote: 'Physical inspection complete',
    };
    const resolveRes = await request(app)
      .post(`/api/v1/admin/inventory-restorations/${restoration._id}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(resolvePayload);
    assert.equal(resolveRes.status, 200, JSON.stringify(resolveRes.body));
    assert.equal(
      resolveRes.body.data.status,
      INVENTORY_RESTORATION_STATUSES.RESOLVED_WITH_ADJUSTMENT,
    );

    // Stock increased ONLY by 2 (17 -> 19), damaged unit stays unavailable!
    assert.equal((await Product.findById(productId).lean()).variants[0].stock, 19);

    // Verify immutable InventoryLog recorded exact +2 delta
    const cancelLog = await InventoryLog.findOne({
      'reference.entityId': placed.orderId,
      reason: 'cancel',
    }).lean();
    assert.ok(cancelLog);
    assert.equal(cancelLog.changeAmount, 2);
    assert.equal(cancelLog.beforeStock, 17);
    assert.equal(cancelLog.afterStock, 19);

    // Equivalent duplicate resolution is idempotent (stock stays 19)
    const dupRes = await request(app)
      .post(`/api/v1/admin/inventory-restorations/${restoration._id}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(resolvePayload);
    assert.equal(dupRes.status, 200);
    assert.equal((await Product.findById(productId).lean()).variants[0].stock, 19);

    // Conflicting repeated resolution rejected with 409
    const conflictRes = await request(app)
      .post(`/api/v1/admin/inventory-restorations/${restoration._id}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        items: [
          {
            variantId: variantId.toString(),
            resellableQuantity: 3,
            nonResellableQuantity: 0,
          },
        ],
        reasonNote: 'Different numbers',
      });
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictRes.body.code, 'INVENTORY_RESTORATION_ALREADY_RESOLVED');

    const freshOrder = await Order.findById(placed.orderId).lean();
    assert.equal(freshOrder.status, ORDER_STATUSES.CANCELLED);
  });
});
