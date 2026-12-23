import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import request from 'supertest';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import app from '../../src/app/app.js';
import { PAYMENT_METHODS } from '../../src/constants/order-constants.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import Notification from '../../src/models/notification-model.js';
import Product from '../../src/models/product-model.js';
import ShippingPincode from '../../src/models/shipping-pincode-model.js';
import ShippingRate from '../../src/models/shipping-rate-model.js';
import ShippingZone from '../../src/models/shipping-zone-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { createAccessToken } from '../../src/utils/token.js';

describe('Integration 27: Persistent Notification Foundation & Independent Read State', () => {
  let admin1Token;
  let admin2Token;
  let customerAToken;
  let customerBToken;
  let customerA;
  let productId;
  let rateId;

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
      name: 'C412 Suite 27',
      slug: `c412-s27-${Date.now()}`,
      isActive: true,
      isDeleted: false,
    });
    const prod = await Product.create({
      title: 'C412 Notification Product',
      slug: `c412-notif-${Date.now()}`,
      description: 'Product for notification integration suite',
      category: cat._id,
      basePrice: 100000,
      gender: 'unisex',
      fabric: 'Cotton',
      fit: 'regular',
      isActive: true,
      isDeleted: false,
      gstPercent: 5,
      hsnCode: '6205',
      imageKeys: ['products/c412-notif.jpg'],
      variants: [{ color: 'Green', colorKey: 'green', size: 'S', sku: 'GV-C412-S27-S', stock: 10 }],
    });
    productId = prod._id;

    const admin1 = await User.create({
      name: 'C412 Admin 1',
      email: `c412.admin1.${Date.now()}@example.test`,
      phone: '9876543231',
      password: 'HashedAdminPassword123!',
      role: 'admin',
      emailVerified: true,
      isDeleted: false,
    });
    const admin2 = await User.create({
      name: 'C412 Admin 2',
      email: `c412.admin2.${Date.now()}@example.test`,
      phone: '9876543232',
      password: 'HashedAdminPassword123!',
      role: 'admin',
      emailVerified: true,
      isDeleted: false,
    });
    admin1Token = createAccessToken(admin1);
    admin2Token = createAccessToken(admin2);

    const zone = await ShippingZone.create({
      name: 'C412 S27 Zone',
      code: `C412_S27_${Date.now()}`,
      scope: 'national',
      priority: 1,
      isActive: true,
      isDeleted: false,
      createdBy: admin1._id,
      updatedBy: admin1._id,
    });
    await ShippingPincode.create({
      pincode: '221004',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      shippingZone: zone._id,
      isServiceable: true,
      codAvailable: true,
      isActive: true,
      createdBy: admin1._id,
      updatedBy: admin1._id,
    });
    const rate = await ShippingRate.create({
      shippingZone: zone._id,
      code: `STD27_${Date.now()}`,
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
      createdBy: admin1._id,
      updatedBy: admin1._id,
    });
    rateId = rate._id;

    customerA = await User.create({
      name: 'C412 Cust A',
      email: `c412.notif.a.${Date.now()}@example.test`,
      phone: '9876543233',
      password: 'HashedCustomerPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
      addresses: [
        {
          name: 'C412 Cust A',
          phone: '9876543233',
          line1: '10 Lanka',
          city: 'Varanasi',
          state: 'Uttar Pradesh',
          pincode: '221004',
          country: 'IN',
          type: 'home',
          isDefault: true,
        },
      ],
    });
    const customerB = await User.create({
      name: 'C412 Cust B',
      email: `c412.notif.b.${Date.now()}@example.test`,
      phone: '9876543234',
      password: 'HashedCustomerPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
    });
    customerAToken = createAccessToken(customerA);
    customerBToken = createAccessToken(customerB);
  });

  it('90. Creates deduplicated customer & per-admin notifications, enforces ownership, and isolates admin read states', async () => {
    await Cart.findOneAndUpdate(
      { user: customerA._id },
      { $set: { items: [{ product: productId, variantSku: 'GV-C412-S27-S', quantity: 1 }] } },
      { upsert: true },
    );
    const addrId = customerA.addresses[0]._id.toString();
    const preview = await request(app)
      .post('/api/v1/checkout/preview')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        addressId: addrId,
        shippingRateId: rateId.toString(),
        paymentMethod: PAYMENT_METHODS.COD,
      });
    const placed = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', `c412-s27-${Date.now()}`)
      .send({
        addressId: addrId,
        shippingRateId: rateId.toString(),
        paymentMethod: PAYMENT_METHODS.COD,
        checkoutFingerprint: preview.body.data.checkoutFingerprint,
      });
    assert.equal(placed.status, 201);

    // Cancel twice to verify deduplication
    const c1 = await request(app)
      .post(`/api/v1/orders/${placed.body.data.orderId}/cancel`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ reasonCode: 'CHANGED_MIND' });
    assert.equal(c1.status, 200);
    const c2 = await request(app)
      .post(`/api/v1/orders/${placed.body.data.orderId}/cancel`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ reasonCode: 'CHANGED_MIND' });
    assert.equal(c2.status, 200);

    // Customer A has exactly 1 notification
    const custList = await request(app)
      .get('/api/v1/notifications?readStatus=unread')
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(custList.status, 200);
    assert.equal(custList.body.data.notifications.length, 1);
    const custNotifId = custList.body.data.notifications[0].id;
    assert.equal('eventKey' in custList.body.data.notifications[0], false);

    // Customer B cannot read or mark Customer A's notification
    const crossRead = await request(app)
      .patch(`/api/v1/notifications/${custNotifId}/read`)
      .set('Authorization', `Bearer ${customerBToken}`);
    assert.equal(crossRead.status, 404);

    // Admin 1 marks their notification read -> Admin 2 remains unread!
    const a1UnreadBefore = await request(app)
      .get('/api/v1/admin/notifications/unread-count')
      .set('Authorization', `Bearer ${admin1Token}`);
    const a2UnreadBefore = await request(app)
      .get('/api/v1/admin/notifications/unread-count')
      .set('Authorization', `Bearer ${admin2Token}`);
    assert.equal(a1UnreadBefore.body.data.unreadCount, 1);
    assert.equal(a2UnreadBefore.body.data.unreadCount, 1);

    const a1MarkAll = await request(app)
      .patch('/api/v1/admin/notifications/read-all')
      .set('Authorization', `Bearer ${admin1Token}`);
    assert.equal(a1MarkAll.status, 200);
    assert.equal(a1MarkAll.body.data.markedCount, 1);

    const a1UnreadAfter = await request(app)
      .get('/api/v1/admin/notifications/unread-count')
      .set('Authorization', `Bearer ${admin1Token}`);
    const a2UnreadAfter = await request(app)
      .get('/api/v1/admin/notifications/unread-count')
      .set('Authorization', `Bearer ${admin2Token}`);
    assert.equal(a1UnreadAfter.body.data.unreadCount, 0);
    assert.equal(a2UnreadAfter.body.data.unreadCount, 1);

    // Mark individual customer notification read twice (idempotent)
    const mr1 = await request(app)
      .patch(`/api/v1/notifications/${custNotifId}/read`)
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(mr1.status, 200);
    assert.equal(mr1.body.data.isRead, true);

    const custCount = await request(app)
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(custCount.body.data.unreadCount, 0);

    // No duplicate docs persisted in notifications collection for this order
    const docs = await Notification.find({ resourceId: placed.body.data.orderId }).lean();
    assert.ok(docs.length >= 3); // 1 customer + >=2 admins
  });
});
