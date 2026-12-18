import { Platform } from "react-native";

// Mock react-native-purchases
const mockPurchases = {
  configure: jest.fn(),
  setLogLevel: jest.fn(),
  logIn: jest.fn(),
  logOut: jest.fn(),
  isAnonymous: jest.fn(),
  getAppUserID: jest.fn(),
  getCustomerInfo: jest.fn(),
  getOfferings: jest.fn(),
  checkTrialOrIntroductoryPriceEligibility: jest.fn(),
  purchasePackage: jest.fn(),
  restorePurchases: jest.fn(),
  addCustomerInfoUpdateListener: jest.fn(),
  removeCustomerInfoUpdateListener: jest.fn(),
};

jest.mock("react-native-purchases", () => ({
  __esModule: true,
  default: mockPurchases,
  LOG_LEVEL: { DEBUG: 4 },
  INTRO_ELIGIBILITY_STATUS: {
    INTRO_ELIGIBILITY_STATUS_UNKNOWN: 0,
    INTRO_ELIGIBILITY_STATUS_INELIGIBLE: 1,
    INTRO_ELIGIBILITY_STATUS_ELIGIBLE: 2,
    INTRO_ELIGIBILITY_STATUS_NO_INTRO_OFFER_EXISTS: 3,
  },
}));

// Mock config/firebase
jest.mock("@/config/firebase", () => ({
  auth: { currentUser: { uid: "test-uid" } },
  db: {},
  functions: {},
}));

// Mock errorReporting
jest.mock("@/utils/errorReporting", () => ({
  captureServiceError: jest.fn(),
}));

// Helper: create a mock CustomerInfo with given entitlements
function mockCustomerInfo(
  activeEntitlements: Record<string, {
    isActive: boolean;
    periodType?: string;
    willRenew?: boolean;
    productIdentifier?: string;
    productPlanIdentifier?: string | null;
    expirationDate?: string | null;
  }> = {},
) {
  return {
    entitlements: { active: activeEntitlements },
  } as any;
}

// We need to reset the module state between tests (singleton isInitialized)
let revenueCatService: typeof import("@/services/revenueCatService");

beforeEach(() => {
  jest.clearAllMocks();
  jest.resetModules();
  // Re-import to reset isInitialized singleton
  revenueCatService = require("@/services/revenueCatService");
  // Session Firebase « test-uid » déjà identifiée dans RevenueCat par défaut.
  mockPurchases.getAppUserID.mockResolvedValue("test-uid");
});

describe("revenueCatService", () => {
  // ============================================
  // INIT
  // ============================================

  describe("initRevenueCat", () => {
    it("should configure SDK with test key in dev mode", async () => {
      await revenueCatService.initRevenueCat();

      expect(mockPurchases.configure).toHaveBeenCalledWith(
        expect.objectContaining({
          apiKey: "test_BHbHbhlPMXdgMEKwlhISZchIPkO",
        }),
      );
    });

    it("should pass userId if provided", async () => {
      await revenueCatService.initRevenueCat("user-123");

      expect(mockPurchases.configure).toHaveBeenCalledWith(
        expect.objectContaining({
          appUserID: "user-123",
        }),
      );
    });

    it.each([
      ["ios", /^appl_/],
      ["android", /^goog_/],
    ])("release build on %s uses its own public SDK key, never a secret one", async (os, prefix) => {
      const g = global as unknown as { __DEV__: boolean };
      const prevDev = g.__DEV__;
      const prevOs = Platform.OS;
      g.__DEV__ = false;
      Object.defineProperty(Platform, "OS", { value: os, configurable: true });
      try {
        await revenueCatService.initRevenueCat();
        const { apiKey } = mockPurchases.configure.mock.calls[0][0];
        expect(apiKey).toMatch(prefix);
        expect(apiKey).not.toMatch(/PLACEHOLDER|^sk_/);
      } finally {
        g.__DEV__ = prevDev;
        Object.defineProperty(Platform, "OS", { value: prevOs, configurable: true });
      }
    });

    it("retries the init after a failure", async () => {
      mockPurchases.configure.mockImplementationOnce(() => {
        throw new Error("SDK init failed");
      });
      await revenueCatService.initRevenueCat();
      await revenueCatService.initRevenueCat();
      expect(mockPurchases.configure).toHaveBeenCalledTimes(2);
    });

    it("should be a singleton — second call does nothing", async () => {
      await revenueCatService.initRevenueCat();
      await revenueCatService.initRevenueCat();

      expect(mockPurchases.configure).toHaveBeenCalledTimes(1);
    });

    it("should handle init failure gracefully", async () => {
      mockPurchases.configure.mockImplementationOnce(() => {
        throw new Error("SDK init failed");
      });

      await revenueCatService.initRevenueCat();

      // Should not throw, and subsequent calls should retry
      expect(mockPurchases.configure).toHaveBeenCalledTimes(1);
    });
  });

  // ============================================
  // LOGIN / LOGOUT
  // ============================================

  describe("loginRevenueCat", () => {
    it("should return null if not initialized", async () => {
      // Don't call init
      const result = await revenueCatService.loginRevenueCat("user-123");

      expect(result).toBeNull();
      expect(mockPurchases.logIn).not.toHaveBeenCalled();
    });

    it("should return customerInfo on success", async () => {
      await revenueCatService.initRevenueCat();
      const info = mockCustomerInfo();
      mockPurchases.logIn.mockResolvedValueOnce({ customerInfo: info });

      const result = await revenueCatService.loginRevenueCat("user-123");

      expect(result).toBe(info);
      expect(mockPurchases.logIn).toHaveBeenCalledWith("user-123");
    });

    it("should return null on error", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.logIn.mockRejectedValueOnce(new Error("Login failed"));

      const result = await revenueCatService.loginRevenueCat("user-123");

      expect(result).toBeNull();
    });
  });

  describe("logoutRevenueCat", () => {
    it("should do nothing if not initialized", async () => {
      await revenueCatService.logoutRevenueCat();

      expect(mockPurchases.logOut).not.toHaveBeenCalled();
    });

    it("should call Purchases.logOut when initialized and user is identified", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.isAnonymous.mockResolvedValueOnce(false);

      await revenueCatService.logoutRevenueCat();

      expect(mockPurchases.logOut).toHaveBeenCalledTimes(1);
    });

    it("should skip logOut when current user is already anonymous", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.isAnonymous.mockResolvedValueOnce(true);

      await revenueCatService.logoutRevenueCat();

      expect(mockPurchases.logOut).not.toHaveBeenCalled();
    });

    it("should not throw on error", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.isAnonymous.mockResolvedValueOnce(false);
      mockPurchases.logOut.mockRejectedValueOnce(new Error("Logout failed"));

      await expect(
        revenueCatService.logoutRevenueCat(),
      ).resolves.toBeUndefined();
    });
  });

  // ============================================
  // CUSTOMER INFO
  // ============================================

  describe("getCustomerInfo", () => {
    it("should return null if not initialized", async () => {
      const result = await revenueCatService.getCustomerInfo();

      expect(result).toBeNull();
    });

    it("should return customer info when initialized", async () => {
      await revenueCatService.initRevenueCat();
      const info = mockCustomerInfo();
      mockPurchases.getCustomerInfo.mockResolvedValueOnce(info);

      const result = await revenueCatService.getCustomerInfo();

      expect(result).toBe(info);
    });

    it("should return null on error", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.getCustomerInfo.mockRejectedValueOnce(new Error("fail"));

      const result = await revenueCatService.getCustomerInfo();

      expect(result).toBeNull();
    });
  });

  // ============================================
  // ENTITLEMENT CHECKS
  // ============================================

  describe("hasEntitlement", () => {
    it("should return true for active entitlement", () => {
      const info = mockCustomerInfo({
        premium: { isActive: true },
      });

      expect(revenueCatService.hasEntitlement(info, "premium")).toBe(true);
    });

    it("should return false for missing entitlement", () => {
      const info = mockCustomerInfo({});

      expect(revenueCatService.hasEntitlement(info, "premium")).toBe(false);
    });

    it("should return false for inactive entitlement", () => {
      const info = mockCustomerInfo({
        premium: { isActive: false },
      });

      expect(revenueCatService.hasEntitlement(info, "premium")).toBe(false);
    });
  });

  // ============================================
  // TIER DETECTION
  // ============================================

  describe("getTierFromCustomerInfo", () => {
    it("should return 'free' when no entitlements", () => {
      const info = mockCustomerInfo({});

      expect(revenueCatService.getTierFromCustomerInfo(info)).toBe("free");
    });

    it("should return 'premium' with premium entitlement", () => {
      const info = mockCustomerInfo({
        premium: { isActive: true },
      });

      expect(revenueCatService.getTierFromCustomerInfo(info)).toBe("premium");
    });

    it("should return 'family' with family entitlement", () => {
      const info = mockCustomerInfo({
        family: { isActive: true },
      });

      expect(revenueCatService.getTierFromCustomerInfo(info)).toBe("family");
    });

    it("should prioritize family over premium", () => {
      const info = mockCustomerInfo({
        premium: { isActive: true },
        family: { isActive: true },
      });

      expect(revenueCatService.getTierFromCustomerInfo(info)).toBe("family");
    });
  });

  // ============================================
  // STATUS DETECTION
  // ============================================

  describe("getStatusFromCustomerInfo", () => {
    it("should return 'expired' when no active entitlements", () => {
      const info = mockCustomerInfo({});

      expect(revenueCatService.getStatusFromCustomerInfo(info)).toBe("expired");
    });

    it("should return 'trial' for trial period", () => {
      const info = mockCustomerInfo({
        premium: { isActive: true, periodType: "TRIAL", willRenew: true },
      });

      expect(revenueCatService.getStatusFromCustomerInfo(info)).toBe("trial");
    });

    it("should return 'cancelled' when willRenew is false", () => {
      const info = mockCustomerInfo({
        premium: {
          isActive: true,
          periodType: "NORMAL",
          willRenew: false,
          expirationDate: "2026-12-20T12:00:00Z",
        },
      });

      expect(revenueCatService.getStatusFromCustomerInfo(info)).toBe(
        "cancelled",
      );
    });

    it("achat à vie (willRenew false, pas de date de fin) : actif, donc Premium (revue ECC 1.0.24)", () => {
      const info = mockCustomerInfo({
        premium: {
          isActive: true,
          periodType: "NORMAL",
          willRenew: false,
          expirationDate: null,
          productIdentifier: "suivibaby_premium_lifetime",
        },
      });
      const status = revenueCatService.getStatusFromCustomerInfo(info);
      expect(status).toBe("active");
      const { isEntitledSubscription } = require("@/utils/premiumEntitlement");
      expect(
        isEntitledSubscription({
          tier: revenueCatService.getTierFromCustomerInfo(info),
          status,
          expiresAt: revenueCatService.getExpiresAtFromCustomerInfo(info),
        }),
      ).toBe(true);
    });

    it("should return 'active' for normal active subscription", () => {
      const info = mockCustomerInfo({
        premium: {
          isActive: true,
          periodType: "NORMAL",
          willRenew: true,
        },
      });

      expect(revenueCatService.getStatusFromCustomerInfo(info)).toBe("active");
    });

    it("should check family entitlement if premium not present", () => {
      const info = mockCustomerInfo({
        family: { isActive: true, periodType: "TRIAL", willRenew: true },
      });

      expect(revenueCatService.getStatusFromCustomerInfo(info)).toBe("trial");
    });
  });

  // ============================================
  // BILLING PERIOD
  // ============================================

  describe("getStoreSubscriptionInfo", () => {
    it("abonnement actif et page de gestion du store", () => {
      const info = { activeSubscriptions: ["premium:annual"], managementURL: "https://play.google.com/store/account/subscriptions?sku=premium" } as never;
      expect(revenueCatService.getStoreSubscriptionInfo(info)).toEqual({
        hasActiveSubscription: true,
        managementURL: "https://play.google.com/store/account/subscriptions?sku=premium",
      });
    });
    it("achat à vie seul : aucun abonnement à résilier", () => {
      const info = { activeSubscriptions: [], managementURL: null } as never;
      expect(revenueCatService.getStoreSubscriptionInfo(info)).toEqual({ hasActiveSubscription: false, managementURL: null });
    });
  });

  describe("getBillingPeriodFromCustomerInfo", () => {
    it("should return 'unknown' when no entitlements", () => {
      const info = mockCustomerInfo({});

      expect(revenueCatService.getBillingPeriodFromCustomerInfo(info)).toBe(
        "unknown",
      );
    });

    it("should detect monthly from product ID", () => {
      const info = mockCustomerInfo({
        premium: {
          isActive: true,
          productIdentifier: "suivibaby_premium_monthly",
        },
      });

      expect(revenueCatService.getBillingPeriodFromCustomerInfo(info)).toBe(
        "monthly",
      );
    });

    it("should detect annual from product ID", () => {
      const info = mockCustomerInfo({
        premium: {
          isActive: true,
          productIdentifier: "suivibaby_premium_annual",
        },
      });

      expect(revenueCatService.getBillingPeriodFromCustomerInfo(info)).toBe(
        "annual",
      );
    });

    it("should detect lifetime from product ID", () => {
      const info = mockCustomerInfo({
        premium: {
          isActive: true,
          productIdentifier: "suivibaby_premium_lifetime",
        },
      });

      expect(revenueCatService.getBillingPeriodFromCustomerInfo(info)).toBe(
        "lifetime",
      );
    });

    it.each([
      ["annual", "annual"],
      ["monthly", "monthly"],
    ])(
      "should detect %s from the Google Play base plan (abonnement « premium »)",
      (basePlan, expected) => {
        const info = mockCustomerInfo({
          premium: {
            isActive: true,
            productIdentifier: "premium",
            productPlanIdentifier: basePlan,
          },
        });

        expect(revenueCatService.getBillingPeriodFromCustomerInfo(info)).toBe(
          expected,
        );
      },
    );

    it("reads the base plan case-insensitively and for the family entitlement", () => {
      const info = mockCustomerInfo({
        family: {
          isActive: true,
          productIdentifier: "family",
          productPlanIdentifier: "Annual",
        },
      });

      expect(revenueCatService.getBillingPeriodFromCustomerInfo(info)).toBe(
        "annual",
      );
    });

    it("should return 'unknown' for the Google Play subscription without base plan", () => {
      const info = mockCustomerInfo({
        premium: {
          isActive: true,
          productIdentifier: "premium",
          productPlanIdentifier: null,
        },
      });

      expect(revenueCatService.getBillingPeriodFromCustomerInfo(info)).toBe(
        "unknown",
      );
    });

    it("should return 'unknown' for unrecognized product ID", () => {
      const info = mockCustomerInfo({
        premium: {
          isActive: true,
          productIdentifier: "suivibaby_premium_custom",
        },
      });

      expect(revenueCatService.getBillingPeriodFromCustomerInfo(info)).toBe(
        "unknown",
      );
    });
  });

  // ============================================
  // PURCHASES
  // ============================================

  describe("identification avant achat et restauration", () => {
    const pkg = {} as any;
    afterEach(() => {
      mockPurchases.logIn.mockReset();
      mockPurchases.getAppUserID.mockReset();
    });

    it("refait le logIn avant l'achat quand le logIn du démarrage a échoué (hors connexion)", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.logIn.mockRejectedValueOnce(new Error("offline"));
      expect(await revenueCatService.loginRevenueCat("uid-1")).toBeNull();

      mockPurchases.getAppUserID
        .mockResolvedValueOnce("$RCAnonymousID:abc")
        .mockResolvedValueOnce("uid-1");
      mockPurchases.logIn.mockResolvedValueOnce({ customerInfo: mockCustomerInfo({}) });
      mockPurchases.purchasePackage.mockResolvedValueOnce({ customerInfo: mockCustomerInfo({}) });

      await revenueCatService.purchasePackage(pkg);

      expect(mockPurchases.logIn).toHaveBeenLastCalledWith("uid-1");
      expect(mockPurchases.logIn.mock.invocationCallOrder.at(-1)!).toBeLessThan(
        mockPurchases.purchasePackage.mock.invocationCallOrder[0],
      );
    });

    it("bloque l'achat sans ouvrir le store si l'identification échoue encore", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.logIn.mockRejectedValue(new Error("offline"));
      await revenueCatService.loginRevenueCat("uid-1");
      mockPurchases.getAppUserID.mockResolvedValue("$RCAnonymousID:abc");

      const error = await revenueCatService.purchasePackage(pkg).catch((e) => e);

      expect(revenueCatService.isRevenueCatIdentityError(error)).toBe(true);
      expect(mockPurchases.purchasePackage).not.toHaveBeenCalled();
    });

    it("bloque aussi l'achat si logIn « réussit » sans changer d'utilisateur", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.logIn.mockResolvedValue({ customerInfo: mockCustomerInfo({}) });
      await revenueCatService.loginRevenueCat("uid-1");
      mockPurchases.getAppUserID.mockResolvedValue("$RCAnonymousID:abc");

      const error = await revenueCatService.purchasePackage(pkg).catch((e) => e);

      expect(revenueCatService.isRevenueCatIdentityError(error)).toBe(true);
      expect(mockPurchases.purchasePackage).not.toHaveBeenCalled();
    });

    it("n'appelle pas logIn quand le compte est déjà identifié", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.logIn.mockResolvedValueOnce({ customerInfo: mockCustomerInfo({}) });
      await revenueCatService.loginRevenueCat("uid-1");
      mockPurchases.logIn.mockClear();
      mockPurchases.getAppUserID.mockResolvedValueOnce("uid-1");
      mockPurchases.purchasePackage.mockResolvedValueOnce({ customerInfo: mockCustomerInfo({}) });

      await revenueCatService.purchasePackage(pkg);

      expect(mockPurchases.logIn).not.toHaveBeenCalled();
      expect(mockPurchases.purchasePackage).toHaveBeenCalled();
    });

    it("sans loginRevenueCat préalable : se rabat sur la session Firebase", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.getAppUserID
        .mockResolvedValueOnce("$RCAnonymousID:abc")
        .mockResolvedValueOnce("test-uid");
      mockPurchases.logIn.mockResolvedValueOnce({ customerInfo: mockCustomerInfo({}) });
      mockPurchases.purchasePackage.mockResolvedValueOnce({ customerInfo: mockCustomerInfo({}) });

      await revenueCatService.purchasePackage(pkg);

      expect(mockPurchases.logIn).toHaveBeenCalledWith("test-uid");
    });

    it("réponse de logIn arrivée après un changement de compte : ignorée", async () => {
      await revenueCatService.initRevenueCat();
      let resolveA!: (v: unknown) => void;
      mockPurchases.logIn
        .mockImplementationOnce(() => new Promise((r) => (resolveA = r)))
        .mockResolvedValueOnce({ customerInfo: mockCustomerInfo({}) });
      const loginA = revenueCatService.loginRevenueCat("uid-A");
      const infoB = await revenueCatService.loginRevenueCat("uid-B");
      resolveA({ customerInfo: mockCustomerInfo({}) });

      expect(await loginA).toBeNull();
      expect(infoB).not.toBeNull();
    });

    it("restauration : échec réseau classé « réseau », store non appelé", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.logIn.mockRejectedValue(new Error("offline"));
      await revenueCatService.loginRevenueCat("uid-1");
      mockPurchases.getAppUserID.mockResolvedValue("$RCAnonymousID:abc");

      const error = await revenueCatService.restorePurchases().catch((e) => e);

      expect(revenueCatService.classifyRestoreError(error)).toBe("network");
      expect(mockPurchases.restorePurchases).not.toHaveBeenCalled();
    });

    it("restauration : la cause précise du logIn est gardée (configuration)", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.logIn.mockRejectedValue({ code: "11" });
      await revenueCatService.loginRevenueCat("uid-1");
      mockPurchases.getAppUserID.mockResolvedValue("$RCAnonymousID:abc");

      const error = await revenueCatService.restorePurchases().catch((e) => e);

      expect(revenueCatService.classifyRestoreError(error)).toBe("configuration");
    });

    it("déconnecté (ni login ni session Firebase) : pas d'identification forcée", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.logIn.mockResolvedValueOnce({ customerInfo: mockCustomerInfo({}) });
      await revenueCatService.loginRevenueCat("uid-1");
      mockPurchases.isAnonymous.mockResolvedValueOnce(true);
      await revenueCatService.logoutRevenueCat();
      jest.requireMock("@/config/firebase").auth.currentUser = null;
      mockPurchases.purchasePackage.mockResolvedValueOnce({ customerInfo: mockCustomerInfo({}) });

      await revenueCatService.purchasePackage(pkg);

      expect(mockPurchases.getAppUserID).not.toHaveBeenCalled();
    });
  });

  describe("purchasePackage", () => {
    it("should return success with customerInfo", async () => {
      await revenueCatService.initRevenueCat();
      const info = mockCustomerInfo({ premium: { isActive: true } });
      mockPurchases.purchasePackage.mockResolvedValueOnce({
        customerInfo: info,
      });

      const result = await revenueCatService.purchasePackage({} as any);

      expect(result).toEqual({ success: true, customerInfo: info });
    });

    it("should return success:false on user cancellation", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.purchasePackage.mockRejectedValueOnce({
        userCancelled: true,
      });

      const result = await revenueCatService.purchasePackage({} as any);

      expect(result).toEqual({ success: false, customerInfo: null });
    });

    it("should throw on non-cancellation error", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.purchasePackage.mockRejectedValueOnce(
        new Error("Payment failed"),
      );

      await expect(
        revenueCatService.purchasePackage({} as any),
      ).rejects.toThrow("Payment failed");
    });
  });

  describe("restorePurchases", () => {
    it("should return customerInfo on success", async () => {
      await revenueCatService.initRevenueCat();
      const info = mockCustomerInfo();
      mockPurchases.restorePurchases.mockResolvedValueOnce(info);

      const result = await revenueCatService.restorePurchases();

      expect(result).toBe(info);
    });

    it("should throw on error", async () => {
      await revenueCatService.initRevenueCat();
      mockPurchases.restorePurchases.mockRejectedValueOnce(
        new Error("Restore failed"),
      );

      await expect(revenueCatService.restorePurchases()).rejects.toThrow(
        "Restore failed",
      );
    });

    it("returns null, without calling the SDK, when RevenueCat is not configured", async () => {
      // Les vraies clés publiques sont en place : on simule un SDK qui refuse de se configurer.
      mockPurchases.configure.mockImplementationOnce(() => {
        throw new Error("configure failed");
      });
      const result = await revenueCatService.restorePurchases();
      expect(result).toBeNull();
      expect(mockPurchases.restorePurchases).not.toHaveBeenCalled();
    });
  });

  // ============================================
  // LISTENER
  // ============================================

  describe("addCustomerInfoListener", () => {
    it("should return noop if not initialized", () => {
      const callback = jest.fn();

      const unsubscribe = revenueCatService.addCustomerInfoListener(callback);

      expect(
        mockPurchases.addCustomerInfoUpdateListener,
      ).not.toHaveBeenCalled();
      expect(typeof unsubscribe).toBe("function");
      unsubscribe(); // should not throw
    });

    it("should add and remove listener when initialized", async () => {
      await revenueCatService.initRevenueCat();
      const callback = jest.fn();

      const unsubscribe = revenueCatService.addCustomerInfoListener(callback);

      expect(
        mockPurchases.addCustomerInfoUpdateListener,
      ).toHaveBeenCalledWith(callback);

      unsubscribe();

      expect(
        mockPurchases.removeCustomerInfoUpdateListener,
      ).toHaveBeenCalledWith(callback);
    });
  });

  // ============================================
  // PAYWALL « CONFIANCE » (D1)
  // ============================================

  describe("getOfferings (offre courante absente)", () => {
    it("signale une offre courante nulle au lieu de rester muet", async () => {
      const { captureServiceError } = require("@/utils/errorReporting");
      mockPurchases.getOfferings.mockResolvedValueOnce({ current: null, all: {} });
      const result = await revenueCatService.getOfferings();
      expect(result.default).toBeNull();
      expect(captureServiceError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ operation: "getOfferings", extra: { reason: "current-null" } }),
      );
    });
  });

  describe("getIntroEligibility", () => {
    const productId = "suivibaby_premium_annual";

    it.each([
      [2, "eligible"],
      [1, "ineligible"],
      [3, "ineligible"],
      [0, "unknown"],
    ])("statut RevenueCat %s → %s", async (status, expected) => {
      mockPurchases.checkTrialOrIntroductoryPriceEligibility.mockResolvedValueOnce({
        [productId]: { status, description: "" },
      });
      await expect(revenueCatService.getIntroEligibility(productId)).resolves.toBe(expected);
      expect(mockPurchases.checkTrialOrIntroductoryPriceEligibility).toHaveBeenCalledWith([productId]);
    });

    it("produit absent de la réponse → unknown", async () => {
      mockPurchases.checkTrialOrIntroductoryPriceEligibility.mockResolvedValueOnce({});
      await expect(revenueCatService.getIntroEligibility(productId)).resolves.toBe("unknown");
    });

    it("erreur du SDK → unknown, signalée, jamais levée", async () => {
      const { captureServiceError } = require("@/utils/errorReporting");
      const spy = jest.spyOn(console, "error").mockImplementation(() => {});
      mockPurchases.checkTrialOrIntroductoryPriceEligibility.mockRejectedValueOnce(new Error("boom"));
      await expect(revenueCatService.getIntroEligibility(productId)).resolves.toBe("unknown");
      expect(captureServiceError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ operation: "getIntroEligibility" }),
      );
      spy.mockRestore();
    });
  });

  // ============================================
  // CONSTANTS
  // ============================================

  describe("constants", () => {
    it("should export correct entitlement IDs", () => {
      expect(revenueCatService.ENTITLEMENT_PREMIUM).toBe("premium");
      expect(revenueCatService.ENTITLEMENT_FAMILY).toBe("family");
    });
  });
});

describe("isReceiptOwnedByAnotherAccount", () => {
  const { isReceiptOwnedByAnotherAccount } = jest.requireActual(
    "@/services/revenueCatService",
  ) as typeof import("@/services/revenueCatService");

  it("detects the 'receipt already in use' restore error (Keep with original App User ID)", () => {
    expect(isReceiptOwnedByAnotherAccount({ code: "7" })).toBe(true);
    expect(isReceiptOwnedByAnotherAccount({ code: 7 })).toBe(true);
  });

  it("ignores other errors", () => {
    expect(isReceiptOwnedByAnotherAccount({ code: "1" })).toBe(false);
    expect(isReceiptOwnedByAnotherAccount(new Error("network"))).toBe(false);
    expect(isReceiptOwnedByAnotherAccount(null)).toBe(false);
  });
});

describe("restore failures (6.8)", () => {
  const { classifyRestoreError, restoreFailureMessage, RESTORE_NOT_CONFIGURED_MESSAGE } = jest.requireActual(
    "@/services/revenueCatService",
  ) as typeof import("@/services/revenueCatService");

  it("recognises a purchase that belongs to another account", () => {
    expect(classifyRestoreError({ code: "7" })).toBe("other-account");
    expect(classifyRestoreError({ code: 13 })).toBe("other-account");
  });

  it("recognises network problems", () => {
    for (const code of ["10", 35, "32"]) expect(classifyRestoreError({ code })).toBe("network");
    expect(classifyRestoreError({ userInfo: { readableErrorCode: "NETWORK_ERROR" } })).toBe("network");
  });

  it("recognises configuration problems", () => {
    for (const code of ["23", "11", "14"]) expect(classifyRestoreError({ code })).toBe("configuration");
  });

  it("falls back to 'other' for anything else, including odd values", () => {
    for (const e of [{ code: "0" }, { code: "2" }, new Error("x"), null, undefined, "boom", 42]) {
      expect(classifyRestoreError(e)).toBe("other");
    }
  });

  it("has a distinct message per cause, verbatim", () => {
    expect(restoreFailureMessage("other-account")).toEqual({
      title: "Abonnement lié à un autre compte",
      message:
        "Cet abonnement est rattaché à un autre compte SuiviBaby. Connectez-vous avec le compte qui a effectué l'achat pour en profiter.",
    });
    expect(restoreFailureMessage("network")).toEqual({
      title: "Connexion indisponible",
      message: "Impossible de restaurer les achats : vérifiez votre connexion internet puis réessayez.",
    });
    expect(restoreFailureMessage("configuration")).toEqual({
      title: "Restauration indisponible",
      message: RESTORE_NOT_CONFIGURED_MESSAGE,
    });
    expect(restoreFailureMessage("other")).toEqual({
      title: "Erreur",
      message: "La restauration des achats a échoué. Réessayez, ou contactez le support si le problème persiste.",
    });
    expect(RESTORE_NOT_CONFIGURED_MESSAGE).toBe(
      "La restauration des achats n'est pas disponible pour le moment. Réessayez plus tard ou contactez le support si le problème persiste.",
    );
  });
});
