import assert from 'node:assert/strict';
import test from 'node:test';

import mongoose from 'mongoose';
import request from 'supertest';

process.env.ADMIN_URL = 'http://admin.example.test';
process.env.AUTH_RATE_LIMIT_MAX_REQUESTS = '100';
process.env.AUTH_RATE_LIMIT_WINDOW_MS = '60000';
process.env.CLIENT_URL = 'http://client.example.test';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';

const { default: app } = await import('../../src/app/app.js');
const { default: User } = await import('../../src/models/user-model.js');
const { default: Cart } = await import('../../src/models/cart-model.js');
const { default: Product } = await import('../../src/models/product-model.js');
const { default: Coupon } = await import('../../src/models/coupon-model.js');
const { default: CouponUsage } = await import('../../src/models/coupon-usage-model.js');
const { default: StoreSettings } = await import('../../src/models/store-settings-model.js');
const { default: ShippingZone } = await import('../../src/models/shipping-zone-model.js');
const { default: ShippingPincode } = await import('../../src/models/shipping-pincode-model.js');
const { default: ShippingRate } = await import('../../src/models/shipping-rate-model.js');
const { default: Order } = await import('../../src/models/order-model.js');
const { createAccessToken } = await import('../../src/utils/token.js');
const { DEFAULT_STORE_SETTINGS } = await import('../../src/constants/store-settings-constants.js');
const { computeCheckoutFingerprint } =
  await import('../../src/services/price-calculation-service.js');
const { validateCheckoutForOrder } =
  await import('../../src/services/checkout-validation-service.js');

const customerId = new mongoose.Types.ObjectId();
const otherUserId = new mongoose.Types.ObjectId();
const addressId = new mongoose.Types.ObjectId();
const zoneId = new mongoose.Types.ObjectId();
const flatRateId = new mongoose.Types.ObjectId();

const customerUser = {
  _id: customerId,
  id: customerId.toString(),
  name: 'Validate Tester',
  email: 'validate.tester@example.test',
  role: 'user',
  emailVerified: true,
  isDeleted: false,
  blocked: false,
};

const customerAuth = `Bearer ${createAccessToken(customerUser)}`;

const originals = {
  UserFindOne: User.findOne,
  CartFindOne: Cart.findOne,
  ProductFind: Product.find,
  CouponFindOne: Coupon.findOne,
  CouponUsageCount: CouponUsage.countDocuments,
  SettingsFindOne: StoreSettings.findOne,
  ZoneFindOne: ShippingZone.findOne,
  PincodeFindOne: ShippingPincode.findOne,
  RateFind: ShippingRate.find,
  RateFindById: ShippingRate.findById,
};

const restoreMocks = () => {
  User.findOne = originals.UserFindOne;
  Cart.findOne = originals.CartFindOne;
  Product.find = originals.ProductFind;
  Coupon.findOne = originals.CouponFindOne;
  CouponUsage.countDocuments = originals.CouponUsageCount;
  StoreSettings.findOne = originals.SettingsFindOne;
  ShippingZone.findOne = originals.ZoneFindOne;
  ShippingPincode.findOne = originals.PincodeFindOne;
  ShippingRate.find = originals.RateFind;
  ShippingRate.findById = originals.RateFindById;
};

const mockValidState = ({
  salePrice = 100000,
  shippingCharge = 6000,
  taxMode = 'inclusive',
} = {}) => {
  const prodId = new mongoose.Types.ObjectId('660000000000000000000001');
  const varId = new mongoose.Types.ObjectId('660000000000000000000002');

  User.findOne = (query) => {
    if (query && Object.prototype.hasOwnProperty.call(query, 'addresses._id')) {
      if (query._id?.toString() !== customerId.toString()) return null;
      return {
        addresses: [
          {
            _id: addressId,
            name: 'Ankit',
            phone: '9876543210',
            line1: '10 Main Road',
            city: 'Varanasi',
            state: 'UP',
            pincode: '221001',
            type: 'home',
          },
        ],
      };
    }
    if (query?._id?.toString() === customerId.toString()) {
      const doc = { ...customerUser };
      return {
        ...doc,
        lean: async () => doc,
      };
    }
    return { lean: async () => null };
  };

  Cart.findOne = () => ({
    lean: async () => ({
      user: customerId,
      items: [
        { _id: new mongoose.Types.ObjectId(), product: prodId, variantSku: 'SKU-1', quantity: 1 },
      ],
    }),
  });

  Product.find = () => ({
    select: () => ({
      lean: async () => [
        {
          _id: prodId,
          weightGrams: 400,
          gstPercent: null,
          hsnCode: '6205',
          variants: [{ _id: varId, sku: 'SKU-1', color: 'Black', size: 'M' }],
        },
      ],
    }),
    lean: async () => [
      {
        _id: prodId,
        title: 'Kurta',
        slug: 'kurta',
        basePrice: 120000,
        discountPrice: salePrice,
        isActive: true,
        isDeleted: false,
        imageKeys: [],
        variants: [{ _id: varId, sku: 'SKU-1', size: 'M', color: 'Black', stock: 10 }],
      },
    ],
  });

  const base = structuredClone(DEFAULT_STORE_SETTINGS);
  StoreSettings.findOne = () => ({
    lean: async () => ({
      ...base,
      order: { ...base.order, acceptOrders: true },
      payment: {
        ...base.payment,
        codEnabled: true,
        onlinePaymentEnabled: true,
        codExtraCharge: 4000,
      },
      tax: { ...base.tax, taxPricingMode: taxMode },
    }),
  });

  ShippingPincode.findOne = () => ({
    lean: async () => ({
      pincode: '221001',
      isServiceable: true,
      codAvailable: true,
      isActive: true,
      shippingZone: zoneId,
    }),
  });
  ShippingZone.findOne = () => ({ lean: async () => ({ _id: zoneId, code: 'UP', name: 'UP' }) });
  ShippingRate.find = () => ({
    sort: () => ({
      lean: async () => [
        {
          _id: flatRateId,
          name: 'Standard',
          code: 'STD',
          deliveryType: 'standard',
          calculationType: 'flat',
          baseCharge: shippingCharge,
          freeShippingEligible: false,
          codAvailable: true,
          minDeliveryDays: 3,
          maxDeliveryDays: 5,
        },
      ],
    }),
  });
  ShippingRate.findById = () => ({
    select: () => ({ lean: async () => ({ _id: flatRateId, shippingZone: zoneId }) }),
  });
};

test('computeCheckoutFingerprint is deterministic regardless of line order, timestamps, and binds to userId', () => {
  const addr = { _id: addressId, line1: 'A', city: 'B', state: 'C', pincode: '221001' };
  const settings = structuredClone(DEFAULT_STORE_SETTINGS);
  const makePreview = (lines, calculatedAt) => ({
    currency: 'INR',
    paymentMethod: 'online',
    lines,
    coupon: null,
    shipping: {
      rateId: flatRateId.toString(),
      zoneCode: 'UP',
      rateCode: 'STD',
      freeShippingApplied: false,
    },
    pricing: {
      mrpTotal: 200000,
      productDiscount: 0,
      merchandiseSubtotal: 200000,
      couponDiscount: 0,
      discountedSubtotal: 200000,
      shippingCharge: 6000,
      shippingDiscount: 0,
      codCharge: 0,
      additionalTax: 0,
      grandTotal: 206000,
    },
    calculatedAt,
  });

  const l1 = {
    productId: 'p1',
    variantSku: 'S1',
    quantity: 1,
    unitMrp: 100,
    unitSalePrice: 100,
    lineMerchandiseSubtotal: 100,
    allocatedCouponDiscount: 0,
  };
  const l2 = {
    productId: 'p2',
    variantSku: 'S2',
    quantity: 1,
    unitMrp: 100,
    unitSalePrice: 100,
    lineMerchandiseSubtotal: 100,
    allocatedCouponDiscount: 0,
  };

  const fp1 = computeCheckoutFingerprint({
    userId: customerId,
    address: addr,
    preview: makePreview([l1, l2], '2026-01-01T00:00:00Z'),
    settings,
  });
  const fp2 = computeCheckoutFingerprint({
    userId: customerId,
    address: addr,
    preview: makePreview([l2, l1], '2026-12-31T23:59:59Z'),
    settings,
  });
  const fpOtherUser = computeCheckoutFingerprint({
    userId: otherUserId,
    address: addr,
    preview: makePreview([l1, l2], '2026-01-01T00:00:00Z'),
    settings,
  });

  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fpOtherUser);
});

test('POST /api/v1/checkout/validate succeeds with matching fingerprint and returns 409 CHECKOUT_CHANGED on price or shipping change', async () => {
  restoreMocks();
  mockValidState({ salePrice: 100000, shippingCharge: 6000 });

  // 1. Preview to get authoritative fingerprint
  const prevRes = await request(app)
    .post('/api/v1/checkout/preview')
    .set('Authorization', customerAuth)
    .send({
      addressId: addressId.toString(),
      shippingRateId: flatRateId.toString(),
      paymentMethod: 'cod',
    });
  assert.equal(prevRes.status, 200);
  const fp = prevRes.body.data.checkoutFingerprint;
  assert.ok(fp);

  // 2. Validate unchanged checkout -> 200
  const okRes = await request(app)
    .post('/api/v1/checkout/validate')
    .set('Authorization', customerAuth)
    .send({
      addressId: addressId.toString(),
      shippingRateId: flatRateId.toString(),
      paymentMethod: 'cod',
      checkoutFingerprint: fp,
    });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.data.checkoutFingerprint, fp);
  assert.equal(okRes.body.data.pricing.grandTotal, 110000);

  // 3. Price changes -> 409 CHECKOUT_CHANGED with updatedPreview
  mockValidState({ salePrice: 110000, shippingCharge: 6000 });
  const changedRes = await request(app)
    .post('/api/v1/checkout/validate')
    .set('Authorization', customerAuth)
    .send({
      addressId: addressId.toString(),
      shippingRateId: flatRateId.toString(),
      paymentMethod: 'cod',
      checkoutFingerprint: fp,
    });
  assert.equal(changedRes.status, 409);
  assert.equal(changedRes.body.code, 'CHECKOUT_CHANGED');
  assert.equal(changedRes.body.errors.updatedPreview.pricing.grandTotal, 120000);

  // 4. Incomplete tax configuration -> 400 TAX_CONFIGURATION_INCOMPLETE
  mockValidState({ salePrice: 100000, shippingCharge: 6000, taxMode: 'exclusive' });
  const taxRes = await request(app)
    .post('/api/v1/checkout/validate')
    .set('Authorization', customerAuth)
    .send({
      addressId: addressId.toString(),
      shippingRateId: flatRateId.toString(),
      paymentMethod: 'online',
      checkoutFingerprint: fp,
    });
  assert.equal(taxRes.status, 400);
  assert.equal(taxRes.body.code, 'TAX_CONFIGURATION_INCOMPLETE');
});

test('validateCheckoutForOrder prepares detached orderContext compatible with C4.1 without orderNumber', async () => {
  restoreMocks();
  mockValidState({ salePrice: 100000, shippingCharge: 6000 });

  const prevRes = await request(app)
    .post('/api/v1/checkout/preview')
    .set('Authorization', customerAuth)
    .send({
      addressId: addressId.toString(),
      shippingRateId: flatRateId.toString(),
      paymentMethod: 'online',
    });

  const { orderContext } = await validateCheckoutForOrder({
    userId: customerId,
    addressId: addressId.toString(),
    shippingRateId: flatRateId.toString(),
    paymentMethod: 'online',
    checkoutFingerprint: prevRes.body.data.checkoutFingerprint,
  });

  assert.equal(orderContext.orderNumber, undefined);
  assert.equal(orderContext.pricingSnapshot.grandTotal, 106000);
  assert.equal(orderContext.items[0].sku, 'SKU-1');
});

test('C4.1 carry-forward: Order.replaceOne, findOneAndReplace, and bulkWrite are blocked', async () => {
  assert.throws(() => Order.bulkWrite([]), { code: 'IMMUTABLE_ORDER_FIELD' });
  await assert.rejects(() => Order.replaceOne({ _id: new mongoose.Types.ObjectId() }, {}), {
    code: 'IMMUTABLE_ORDER_FIELD',
  });
  await assert.rejects(() => Order.findOneAndReplace({ _id: new mongoose.Types.ObjectId() }, {}), {
    code: 'IMMUTABLE_ORDER_FIELD',
  });
});
