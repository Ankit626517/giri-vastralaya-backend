import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import request from 'supertest';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import app from '../../src/app/app.js';
import { RESERVATION_STATUSES } from '../../src/constants/inventory-reservation-constants.js';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '../../src/constants/order-constants.js';
import { PAYMENT_INITIATION_STATES } from '../../src/constants/payment-constants.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import Coupon from '../../src/models/coupon-model.js';
import CouponUsage from '../../src/models/coupon-usage-model.js';
import CouponUserCounter from '../../src/models/coupon-user-counter-model.js';
import InventoryLog from '../../src/models/inventory-log-model.js';
import InventoryReservation from '../../src/models/inventory-reservation-model.js';
import OrderIdempotency from '../../src/models/order-idempotency-model.js';
import Order from '../../src/models/order-model.js';
import Payment from '../../src/models/payment-model.js';
import Product from '../../src/models/product-model.js';
import ShippingPincode from '../../src/models/shipping-pincode-model.js';
import ShippingRate from '../../src/models/shipping-rate-model.js';
import ShippingZone from '../../src/models/shipping-zone-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { initiateRazorpayPayment } from '../../src/services/payment-initiation-service.js';
import { createAccessToken } from '../../src/utils/token.js';

describe('Integration 18: Razorpay Payment Initiation, Idempotency & Concurrency', () => {
  const createdUserIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];
  let zoneId;
  let rateId;
  let adminUser;
  let customerA;
  let customerAToken;
  let customerBToken;

  const createCustomerWithAddress = async (label) => {
    const user = await User.create({
      name: `C46 ${label}`,
      email: `c46.${label.toLowerCase()}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.test`,
      phone: '9876543210',
      password: 'HashedTestPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
      addresses: [
        {
          name: `C46 ${label}`,
          phone: '9876543210',
          line1: '100 Lanka Road',
          city: 'Varanasi',
          state: 'Uttar Pradesh',
          pincode: '221001',
          country: 'IN',
          type: 'home',
          isDefault: true,
        },
      ],
    });
    createdUserIds.push(user._id);
    const token = createAccessToken(user);
    return { user, token };
  };

  const createTestProduct = async (stock = 10, price = 100000) => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = await Category.create({
      name: `C46 Cat ${suffix}`,
      slug: `c46-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    const product = await Product.create({
      title: `C46 Saree ${suffix}`,
      slug: `c46-saree-${suffix}`,
      description: 'Payment initiation integration product',
      category: cat._id,
      gender: 'women',
      fabric: 'Silk',
      fit: 'regular',
      hsnCode: '5007',
      basePrice: price + 20000,
      discountPrice: price,
      minEffectivePrice: price,
      maxEffectivePrice: price,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
      variants: [
        {
          color: 'Maroon',
          colorKey: 'maroon',
          size: 'FREE',
          sku: `C46-MR-${suffix}`,
          stock,
          weightGrams: 400,
        },
      ],
    });
    createdProductIds.push(product._id);
    return product;
  };

  const placeOnlineOrder = async (product) => {
    await Cart.findOneAndUpdate(
      { user: customerA._id },
      {
        $set: {
          items: [{ product: product._id, variantSku: product.variants[0].sku, quantity: 2 }],
        },
      },
      { upsert: true },
    );

    const addrId = customerA.addresses[0]._id.toString();
    const prevRes = await request(app)
      .post('/api/v1/checkout/preview')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ addressId: addrId, shippingRateId: rateId, paymentMethod: 'online' });
    assert.equal(prevRes.status, 200, JSON.stringify(prevRes.body));

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', `c46-ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
      .send({
        addressId: addrId,
        shippingRateId: rateId,
        paymentMethod: 'online',
        checkoutFingerprint: prevRes.body.data.checkoutFingerprint,
      });
    assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
    return orderRes.body.data;
  };

  before(async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_it_key_123';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_test_it_secret_123';

    await migrateIndexes({ apply: true });
    await StoreSettings.deleteMany({});
    await ShippingRate.deleteMany({});
    await ShippingPincode.deleteMany({});
    await ShippingZone.deleteMany({});

    adminUser = await User.create({
      name: 'C46 Admin',
      email: `c46.admin.${Date.now()}@example.test`,
      password: 'HashedAdminPassword123!',
      role: 'admin',
      emailVerified: true,
      isDeleted: false,
    });
    createdUserIds.push(adminUser._id);

    await StoreSettings.create({
      singletonKey: 'default',
      general: { storeName: 'Giri Vastralaya', currency: 'INR', timezone: 'Asia/Kolkata' },
      order: {
        acceptOrders: true,
        minOrderAmount: 0,
        maxOrderAmount: null,
        allowCancellation: true,
      },
      shipping: {
        standardShippingCharge: 6000,
        freeShippingEnabled: false,
        freeShippingThreshold: null,
      },
      payment: { codEnabled: true, onlinePaymentEnabled: true, codExtraCharge: 4000 },
      returnPolicy: {
        returnEnabled: true,
        returnWindowDays: 7,
        exchangeEnabled: true,
        exchangeWindowDays: 7,
      },
      tax: {
        legalBusinessName: 'Giri Vastralaya',
        gstRegistered: false,
        gstin: null,
        taxPricingMode: 'inclusive',
      },
      availability: { maintenanceMode: false, maintenanceMessage: null },
      updatedBy: adminUser._id,
    });

    const zone = await ShippingZone.create({
      name: 'UP C46 Zone',
      code: `C46_UP_${Date.now()}`,
      countryCode: 'IN',
      scope: 'states',
      states: ['Uttar Pradesh'],
      priority: 10,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
    });
    zoneId = zone._id;

    await ShippingPincode.create({
      pincode: '221001',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      countryCode: 'IN',
      shippingZone: zoneId,
      isServiceable: true,
      codAvailable: true,
      isActive: true,
      createdBy: adminUser._id,
    });

    const rate = await ShippingRate.create({
      shippingZone: zoneId,
      name: 'Standard Online Delivery',
      code: `C46_STD_${Date.now()}`,
      deliveryType: 'standard',
      calculationType: 'flat',
      baseCharge: 6000,
      freeShippingEligible: false,
      codAvailable: true,
      minDeliveryDays: 3,
      maxDeliveryDays: 5,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
    });
    rateId = rate._id.toString();

    const a = await createCustomerWithAddress('A');
    customerA = a.user;
    customerAToken = a.token;
    const b = await createCustomerWithAddress('B');
    customerBToken = b.token;
  });

  after(async () => {
    await Payment.collection.deleteMany({ user: { $in: createdUserIds } });
    await OrderIdempotency.collection.deleteMany({ user: { $in: createdUserIds } });
    await Order.collection.deleteMany({ user: { $in: createdUserIds } });
    await InventoryReservation.collection.deleteMany({ user: { $in: createdUserIds } });
    await InventoryLog.collection.deleteMany({ product: { $in: createdProductIds } });
    await CouponUsage.collection.deleteMany({ user: { $in: createdUserIds } });
    await CouponUserCounter.collection.deleteMany({ user: { $in: createdUserIds } });
    await Coupon.collection.deleteMany({});
    await Cart.collection.deleteMany({ user: { $in: createdUserIds } });
    await ShippingRate.collection.deleteMany({ shippingZone: zoneId });
    await ShippingPincode.collection.deleteMany({ shippingZone: zoneId });
    await ShippingZone.collection.deleteMany({ _id: zoneId });
    await StoreSettings.collection.deleteMany({});
    await Product.collection.deleteMany({ _id: { $in: createdProductIds } });
    await Category.collection.deleteMany({ _id: { $in: createdCategoryIds } });
    await User.collection.deleteMany({ _id: { $in: createdUserIds } });
  });

  it('72. Successful Razorpay payment initiation persists Payment record and leaves order, inventory, and cart unchanged', async () => {
    const product = await createTestProduct(10, 100000);
    const orderData = await placeOnlineOrder(product);

    let providerCalls = 0;
    const mockClient = {
      orders: {
        create: async (opts) => {
          providerCalls += 1;
          return {
            id: `order_it_${Date.now()}`,
            amount: opts.amount,
            currency: opts.currency,
            status: 'created',
          };
        },
      },
    };

    const res1 = await initiateRazorpayPayment({
      orderId: orderData.orderId,
      userId: customerA._id,
      razorpayClient: mockClient,
    });
    assert.equal(res1.reused, false);
    assert.equal(providerCalls, 1);
    assert.equal(res1.payment.amount, orderData.pricing.grandTotal);
    assert.equal(res1.payment.currency, 'INR');
    assert.equal(res1.payment.initiationStatus, PAYMENT_INITIATION_STATES.PROVIDER_ORDER_CREATED);

    // Idempotent reuse returns same razorpayOrderId without calling provider again
    const res2 = await initiateRazorpayPayment({
      orderId: orderData.orderId,
      userId: customerA._id,
      razorpayClient: mockClient,
    });
    assert.equal(res2.reused, true);
    assert.equal(providerCalls, 1);
    assert.equal(res2.payment.razorpayOrderId, res1.payment.razorpayOrderId);

    // Order, inventory reservation, and cart remain untouched
    const storedOrder = await Order.findById(orderData.orderId).lean();
    assert.equal(storedOrder.status, ORDER_STATUSES.PENDING_PAYMENT);
    assert.equal(storedOrder.paymentStatus, PAYMENT_STATUSES.PENDING);

    const invRes = await InventoryReservation.findOne({ order: orderData.orderId }).lean();
    assert.equal(invRes.status, RESERVATION_STATUSES.ACTIVE);

    const cartDoc = await Cart.findOne({ user: customerA._id }).lean();
    assert.equal(cartDoc.items.length, 1);
  });

  it('73. Concurrent initiation requests produce at most one provider order via partial unique index', async () => {
    const product = await createTestProduct(10, 100000);
    const orderData = await placeOnlineOrder(product);

    let providerCalls = 0;
    const mockClient = {
      orders: {
        create: async (opts) => {
          providerCalls += 1;
          await new Promise((r) => setTimeout(r, 150));
          return {
            id: `order_it_conc_${Date.now()}`,
            amount: opts.amount,
            currency: opts.currency,
            status: 'created',
          };
        },
      },
    };

    const [p1, p2] = await Promise.allSettled([
      initiateRazorpayPayment({
        orderId: orderData.orderId,
        userId: customerA._id,
        razorpayClient: mockClient,
      }),
      initiateRazorpayPayment({
        orderId: orderData.orderId,
        userId: customerA._id,
        razorpayClient: mockClient,
      }),
    ]);

    assert.equal(providerCalls, 1);
    const fulfilled = [p1, p2].filter((r) => r.status === 'fulfilled');
    assert.equal(fulfilled.length, 1);
    const rejected = [p1, p2].filter((r) => r.status === 'rejected');
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason.code, 'PAYMENT_INITIATION_IN_PROGRESS');
  });

  it('74. Cross-customer isolation, ambiguous outcome blocks unsafe retry, and definitive failure allows retry', async () => {
    const product = await createTestProduct(10, 100000);
    const orderData = await placeOnlineOrder(product);

    // Cross-customer isolation via HTTP route -> 404
    const crossRes = await request(app)
      .post(`/api/v1/orders/${orderData.orderId}/initiate-payment`)
      .set('Authorization', `Bearer ${customerBToken}`)
      .send({});
    assert.equal(crossRes.status, 404);

    // Definitive provider failure -> FAILED, allowing a new attempt afterwards
    await assert.rejects(
      () =>
        initiateRazorpayPayment({
          orderId: orderData.orderId,
          userId: customerA._id,
          razorpayClient: {
            orders: {
              create: async () => {
                const err = new Error('Bad request');
                err.statusCode = 400;
                err.error = { code: 'BAD_REQUEST_ERROR', description: 'Invalid field' };
                throw err;
              },
            },
          },
        }),
      { code: 'PAYMENT_PROVIDER_ERROR' },
    );

    // Retry after definitive failure is allowed; now simulate timeout -> RECONCILIATION_REQUIRED
    await assert.rejects(
      () =>
        initiateRazorpayPayment({
          orderId: orderData.orderId,
          userId: customerA._id,
          razorpayClient: {
            orders: {
              create: async () => {
                const err = new Error('Timeout');
                err.code = 'ETIMEDOUT';
                throw err;
              },
            },
          },
        }),
      { code: 'PAYMENT_RECONCILIATION_REQUIRED' },
    );

    // Subsequent attempt must be blocked while RECONCILIATION_REQUIRED
    await assert.rejects(
      () =>
        initiateRazorpayPayment({
          orderId: orderData.orderId,
          userId: customerA._id,
          razorpayClient: {
            orders: {
              create: async () => ({
                id: 'order_should_never_run',
                amount: 206000,
                currency: 'INR',
                status: 'created',
              }),
            },
          },
        }),
      { code: 'PAYMENT_RECONCILIATION_REQUIRED' },
    );
  });
});
