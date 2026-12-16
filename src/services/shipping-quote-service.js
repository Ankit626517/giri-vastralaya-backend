import mongoose from 'mongoose';

import { CALCULATION_TYPES, SHIPPING_ZONE_SCOPES } from '../constants/shipping-constants.js';
import Product from '../models/product-model.js';
import ShippingPincode from '../models/shipping-pincode-model.js';
import ShippingRate from '../models/shipping-rate-model.js';
import ShippingZone from '../models/shipping-zone-model.js';
import { AppError } from '../utils/app-error.js';
import { getAddressById } from './address-service.js';
import { getCartWithLivePrices } from './cart-service.js';
import { validateCouponForCustomer } from './coupon-service.js';
import { getStoreSettings } from './store-settings-service.js';

/**
 * Resolves shipping zone and pincode deterministically using ONLY authoritative DB mappings.
 * Unverified customer-entered address.state is never used to grant state-based serviceability.
 */
export const resolveZoneAndPincode = async ({ pincode }) => {
  const pincodeDoc = await ShippingPincode.findOne({ pincode }).lean();

  if (pincodeDoc) {
    if (!pincodeDoc.isActive || !pincodeDoc.isServiceable) {
      return {
        serviceable: false,
        reason: 'PINCODE_BLOCKED',
        matchSource: 'pincode',
        pincodeDoc,
        zone: null,
      };
    }

    const zone = await ShippingZone.findOne({
      _id: pincodeDoc.shippingZone,
      isDeleted: false,
      isActive: true,
    }).lean();

    if (zone) {
      return {
        serviceable: true,
        reason: null,
        matchSource: 'pincode',
        pincodeDoc,
        zone,
      };
    }

    // Fallback to trusted pincodeDoc.state if assigned zone is inactive/deleted
    if (pincodeDoc.state && typeof pincodeDoc.state === 'string' && pincodeDoc.state.trim()) {
      const stateZone = await ShippingZone.findOne({
        isDeleted: false,
        isActive: true,
        scope: SHIPPING_ZONE_SCOPES.STATES,
        states: pincodeDoc.state.trim().toLowerCase(),
      })
        .sort({ priority: -1, _id: 1 })
        .lean();

      if (stateZone) {
        return {
          serviceable: true,
          reason: null,
          matchSource: 'pincode_state',
          pincodeDoc,
          zone: stateZone,
        };
      }
    }

    return {
      serviceable: false,
      reason: 'ZONE_INACTIVE',
      matchSource: 'pincode',
      pincodeDoc,
      zone: null,
    };
  }

  const nationalZone = await ShippingZone.findOne({
    isDeleted: false,
    isActive: true,
    scope: SHIPPING_ZONE_SCOPES.NATIONAL,
  })
    .sort({ priority: -1, _id: 1 })
    .lean();

  if (nationalZone) {
    return {
      serviceable: true,
      reason: null,
      matchSource: 'national',
      pincodeDoc: null,
      zone: nationalZone,
    };
  }

  return {
    serviceable: false,
    reason: 'PINCODE_NOT_SERVICEABLE',
    matchSource: null,
    pincodeDoc: null,
    zone: null,
  };
};

export const calculateWeightBasedShippingCharge = ({ rate, totalWeightGrams }) => {
  if (!Number.isSafeInteger(totalWeightGrams) || totalWeightGrams <= 0) {
    throw new AppError(
      'Total weight must be a positive safe integer in grams',
      400,
      'INVALID_WEIGHT',
    );
  }

  const extraWeightGrams = Math.max(0, totalWeightGrams - rate.baseWeightGrams);
  const extraSteps = Math.ceil(extraWeightGrams / rate.additionalWeightStepGrams);
  const charge = rate.baseCharge + extraSteps * rate.additionalWeightCharge;

  if (!Number.isSafeInteger(charge) || charge < 0) {
    throw new AppError(
      'Calculated shipping charge is unsafe or invalid',
      400,
      'SHIPPING_CALCULATION_ERROR',
    );
  }

  return charge;
};

const computeCartWeightGrams = (cartItems, productMap) => {
  let totalWeightGrams = 0;

  for (const item of cartItems) {
    const product = productMap.get(item.productId);
    if (!product) {
      return { hasAllWeights: false, totalWeightGrams: null };
    }

    const skuUpper = item.variantSku?.trim().toUpperCase();
    const variant = (product.variants || []).find((v) => v.sku?.toUpperCase() === skuUpper);
    const unitWeight = variant?.weightGrams ?? product.weightGrams;

    if (!Number.isSafeInteger(unitWeight) || unitWeight <= 0) {
      return { hasAllWeights: false, totalWeightGrams: null };
    }

    const lineWeight = unitWeight * item.quantity;
    if (!Number.isSafeInteger(lineWeight)) {
      return { hasAllWeights: false, totalWeightGrams: null };
    }
    totalWeightGrams += lineWeight;
  }

  if (!Number.isSafeInteger(totalWeightGrams)) {
    return { hasAllWeights: false, totalWeightGrams: null };
  }

  return { hasAllWeights: true, totalWeightGrams };
};

export const getPublicServiceability = async (pincode) => {
  const [settings, resolution] = await Promise.all([
    getStoreSettings(),
    resolveZoneAndPincode({ pincode }),
  ]);

  const availability = {
    acceptOrders: settings.order.acceptOrders,
    maintenanceMode: settings.availability.maintenanceMode,
  };

  if (
    !resolution.serviceable ||
    !resolution.zone ||
    settings.availability.maintenanceMode ||
    !settings.order.acceptOrders
  ) {
    return {
      pincode,
      serviceable: false,
      availability,
      availableDeliveryMethods: [],
      effectiveCodAvailable: false,
    };
  }

  const rates = await ShippingRate.find({
    shippingZone: resolution.zone._id,
    isDeleted: false,
    isActive: true,
  })
    .sort({ deliveryType: 1, baseCharge: 1, _id: 1 })
    .lean();

  const pincodeCod = resolution.pincodeDoc ? resolution.pincodeDoc.codAvailable : true;
  const globalCod = Boolean(settings.order.acceptOrders && settings.payment.codEnabled);
  const onlinePaymentAvailable = Boolean(
    settings.order.acceptOrders && settings.payment.onlinePaymentEnabled,
  );

  const availableDeliveryMethods = rates
    .map((rate) => {
      const codAvailable = Boolean(globalCod && pincodeCod && rate.codAvailable);
      return {
        name: rate.name,
        code: rate.code,
        deliveryType: rate.deliveryType,
        calculationType: rate.calculationType,
        baseCharge: rate.baseCharge,
        freeShippingEligible: rate.freeShippingEligible,
        minDeliveryDays: rate.minDeliveryDays,
        maxDeliveryDays: rate.maxDeliveryDays,
        codAvailable,
        onlinePaymentAvailable,
      };
    })
    .filter((m) => m.codAvailable || m.onlinePaymentAvailable);

  if (availableDeliveryMethods.length === 0) {
    return {
      pincode,
      serviceable: false,
      availability,
      availableDeliveryMethods: [],
      effectiveCodAvailable: false,
    };
  }

  return {
    pincode,
    serviceable: true,
    availability,
    availableDeliveryMethods,
    effectiveCodAvailable: availableDeliveryMethods.some((m) => m.codAvailable),
  };
};

export const calculateShippingQuote = async ({
  userId,
  addressId,
  couponCode,
  preloadedCart = null,
  preloadedSettings = null,
  preloadedCouponPreview = null,
  preloadedAddress = null,
  session = null,
}) => {
  const sessionOpt = session ? { session } : undefined;
  // 1. Resolve customer's own address
  const address = preloadedAddress || (await getAddressById(userId, addressId, { session }));

  // 2. Load StoreSettings and Cart (sequentially when sharing a session)
  let settings;
  let cart;
  if (session) {
    settings = preloadedSettings || (await getStoreSettings({ session }));
    cart = preloadedCart || (await getCartWithLivePrices(userId, { session }));
  } else {
    [settings, cart] = await Promise.all([
      preloadedSettings ? Promise.resolve(preloadedSettings) : getStoreSettings(),
      preloadedCart ? Promise.resolve(preloadedCart) : getCartWithLivePrices(userId),
    ]);
  }

  if (!cart.items || cart.items.length === 0) {
    throw new AppError('Your cart is empty', 400, 'CART_EMPTY');
  }

  if (cart.summary.hasUnavailableItems || !cart.summary.allStockAvailable) {
    throw new AppError(
      'One or more items in your cart are unavailable or out of stock',
      400,
      'CART_ITEMS_UNAVAILABLE',
    );
  }

  // 3. Optional coupon validation (read-only, never consumes usage)
  let couponPreview = preloadedCouponPreview;
  if (!couponPreview && couponCode) {
    couponPreview = await validateCouponForCustomer({
      userId,
      code: couponCode,
      preloadedCart: cart,
      session,
    });
  }

  const merchandiseSubtotal = cart.summary.subtotalPaise;
  const couponDiscount = couponPreview ? couponPreview.discount : 0;
  const eligibleMerchandiseSubtotal = Math.max(0, merchandiseSubtotal - couponDiscount);

  // 4. Resolve zone and pincode serviceability (never trusts unverified address.state)
  const resolution = await resolveZoneAndPincode({
    pincode: address.pincode,
  });

  if (!resolution.serviceable || !resolution.zone) {
    throw new AppError(
      `Delivery is not available for pincode ${address.pincode}`,
      400,
      'PINCODE_NOT_SERVICEABLE',
    );
  }

  const rates = await ShippingRate.find(
    {
      shippingZone: resolution.zone._id,
      isDeleted: false,
      isActive: true,
    },
    null,
    sessionOpt,
  )
    .sort({ deliveryType: 1, baseCharge: 1, _id: 1 })
    .lean();

  if (rates.length === 0) {
    throw new AppError(
      'No active shipping rates are configured for this delivery zone',
      400,
      'SHIPPING_RATES_UNAVAILABLE',
    );
  }

  // 5. Resolve product weights only if any rate is weight_based
  let weightResult = { hasAllWeights: false, totalWeightGrams: null };
  const hasWeightBasedRate = rates.some(
    (r) => r.calculationType === CALCULATION_TYPES.WEIGHT_BASED,
  );
  if (hasWeightBasedRate) {
    const productIds = [
      ...new Set(cart.items.map((i) => i.productId).filter((id) => mongoose.isValidObjectId(id))),
    ];
    const products = await Product.find({ _id: { $in: productIds } })
      .select('weightGrams variants.sku variants.weightGrams')
      .lean();
    const productMap = new Map(products.map((p) => [p._id.toString(), p]));
    weightResult = computeCartWeightGrams(cart.items, productMap);
  }

  const pincodeCod = resolution.pincodeDoc ? resolution.pincodeDoc.codAvailable : true;
  const storeAcceptingOrders = Boolean(
    settings.order.acceptOrders && !settings.availability.maintenanceMode,
  );
  const globalCod = Boolean(storeAcceptingOrders && settings.payment.codEnabled);
  const onlinePaymentAvailable = Boolean(
    storeAcceptingOrders && settings.payment.onlinePaymentEnabled,
  );

  const methods = rates.map((rate) => {
    let baseShippingCharge = null;
    let eligible = true;
    let unavailableReason = null;

    if (settings.availability.maintenanceMode) {
      eligible = false;
      unavailableReason = 'STORE_IN_MAINTENANCE';
    } else if (!settings.order.acceptOrders) {
      eligible = false;
      unavailableReason = 'STORE_NOT_ACCEPTING_ORDERS';
    } else if (rate.calculationType === CALCULATION_TYPES.FLAT) {
      baseShippingCharge = rate.baseCharge;
    } else if (!weightResult.hasAllWeights) {
      eligible = false;
      unavailableReason = 'PRODUCT_WEIGHT_MISSING';
    } else if (
      rate.maxSupportedWeightGrams !== null &&
      rate.maxSupportedWeightGrams !== undefined &&
      weightResult.totalWeightGrams > rate.maxSupportedWeightGrams
    ) {
      eligible = false;
      unavailableReason = 'MAX_WEIGHT_EXCEEDED';
    } else {
      baseShippingCharge = calculateWeightBasedShippingCharge({
        rate,
        totalWeightGrams: weightResult.totalWeightGrams,
      });
    }

    const codAvailable = Boolean(eligible && globalCod && pincodeCod && rate.codAvailable);
    const methodOnlineAvailable = Boolean(eligible && onlinePaymentAvailable);

    if (eligible && !codAvailable && !methodOnlineAvailable) {
      eligible = false;
      unavailableReason = 'NO_PAYMENT_METHOD_AVAILABLE';
    }

    const freeShippingApplied = Boolean(
      eligible &&
      settings.shipping.freeShippingEnabled &&
      rate.freeShippingEligible &&
      settings.shipping.freeShippingThreshold !== null &&
      settings.shipping.freeShippingThreshold !== undefined &&
      eligibleMerchandiseSubtotal >= settings.shipping.freeShippingThreshold,
    );

    const shippingCharge = eligible ? (freeShippingApplied ? 0 : baseShippingCharge) : null;
    const codExtraCharge = codAvailable ? settings.payment.codExtraCharge : 0;

    return {
      rateId: rate._id.toString(),
      name: rate.name,
      code: rate.code,
      deliveryType: rate.deliveryType,
      calculationType: rate.calculationType,
      eligible,
      unavailableReason,
      baseShippingCharge,
      freeShippingApplied,
      shippingCharge,
      minDeliveryDays: rate.minDeliveryDays,
      maxDeliveryDays: rate.maxDeliveryDays,
      paymentOptions: {
        codAvailable,
        codExtraCharge,
        onlinePaymentAvailable: methodOnlineAvailable,
      },
    };
  });

  return {
    availability: {
      acceptOrders: settings.order.acceptOrders,
      maintenanceMode: settings.availability.maintenanceMode,
      maintenanceMessage: settings.availability.maintenanceMessage,
    },
    address: {
      id: address._id.toString(),
      pincode: address.pincode,
      city: address.city,
      state: address.state,
    },
    zone: {
      code: resolution.zone.code,
      name: resolution.zone.name,
      matchSource: resolution.matchSource,
    },
    pricing: {
      merchandiseSubtotal,
      couponCode: couponPreview ? couponPreview.code : null,
      couponDiscount,
      eligibleMerchandiseSubtotal,
      freeShippingEnabled: settings.shipping.freeShippingEnabled,
      freeShippingThreshold: settings.shipping.freeShippingThreshold,
    },
    totalWeightGrams: weightResult.totalWeightGrams,
    methods,
  };
};

export default {
  resolveZoneAndPincode,
  calculateWeightBasedShippingCharge,
  getPublicServiceability,
  calculateShippingQuote,
};
