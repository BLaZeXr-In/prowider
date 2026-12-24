import { PrismaClient, SubscriptionStatus } from "@prisma/client";

const prisma = new PrismaClient();

const SERVICES = [
  {
    code: "SERVICE_1",
    name: "Service 1",
    description:
      "Core service package assigned to 1 mandatory provider (Provider 1) and 2 rotating providers from Providers 2, 3, and 4.",
    requiredRemainingCount: 2,
  },
  {
    code: "SERVICE_2",
    name: "Service 2",
    description:
      "Specialized service package assigned to 1 mandatory provider (Provider 5) and 2 rotating providers from Providers 6, 7, and 8.",
    requiredRemainingCount: 2,
  },
  {
    code: "SERVICE_3",
    name: "Service 3",
    description:
      "Premium service package assigned to 2 mandatory providers (Providers 1 and 4) and 1 rotating provider from Providers 2, 3, 5, 6, 7, and 8.",
    requiredRemainingCount: 1,
  },
] as const;

const PROVIDERS = Array.from({ length: 8 }, (_, idx) => {
  const num = idx + 1;
  return {
    code: `PROVIDER_${num}`,
    name: `Provider ${num}`,
    email: `provider${num}@prowider.local`,
    monthlyQuota: 10,
    isActive: true,
    subscriptionStatus: SubscriptionStatus.ACTIVE,
  };
});

type ProviderServiceMapping = {
  providerCode: string;
  serviceCode: string;
  isMandatory: boolean;
};

const PROVIDER_SERVICE_MAPPINGS: ProviderServiceMapping[] = [
  // Provider 1: S1 (mandatory), S3 (mandatory)
  { providerCode: "PROVIDER_1", serviceCode: "SERVICE_1", isMandatory: true },
  { providerCode: "PROVIDER_1", serviceCode: "SERVICE_3", isMandatory: true },

  // Provider 2: S1, S3
  { providerCode: "PROVIDER_2", serviceCode: "SERVICE_1", isMandatory: false },
  { providerCode: "PROVIDER_2", serviceCode: "SERVICE_3", isMandatory: false },

  // Provider 3: S1, S3
  { providerCode: "PROVIDER_3", serviceCode: "SERVICE_1", isMandatory: false },
  { providerCode: "PROVIDER_3", serviceCode: "SERVICE_3", isMandatory: false },

  // Provider 4: S1, S3 (mandatory)
  { providerCode: "PROVIDER_4", serviceCode: "SERVICE_1", isMandatory: false },
  { providerCode: "PROVIDER_4", serviceCode: "SERVICE_3", isMandatory: true },

  // Provider 5: S2 (mandatory), S3
  { providerCode: "PROVIDER_5", serviceCode: "SERVICE_2", isMandatory: true },
  { providerCode: "PROVIDER_5", serviceCode: "SERVICE_3", isMandatory: false },

  // Provider 6: S2, S3
  { providerCode: "PROVIDER_6", serviceCode: "SERVICE_2", isMandatory: false },
  { providerCode: "PROVIDER_6", serviceCode: "SERVICE_3", isMandatory: false },

  // Provider 7: S2, S3
  { providerCode: "PROVIDER_7", serviceCode: "SERVICE_2", isMandatory: false },
  { providerCode: "PROVIDER_7", serviceCode: "SERVICE_3", isMandatory: false },

  // Provider 8: S2, S3
  { providerCode: "PROVIDER_8", serviceCode: "SERVICE_2", isMandatory: false },
  { providerCode: "PROVIDER_8", serviceCode: "SERVICE_3", isMandatory: false },
];

async function main() {
  console.log("Seeding Prowider database...");

  const serviceByCode = new Map<string, string>();
  for (const svc of SERVICES) {
    const upserted = await prisma.service.upsert({
      where: { code: svc.code },
      create: {
        code: svc.code,
        name: svc.name,
        description: svc.description,
        requiredRemainingCount: svc.requiredRemainingCount,
      },
      update: {
        name: svc.name,
        description: svc.description,
        requiredRemainingCount: svc.requiredRemainingCount,
      },
    });
    serviceByCode.set(svc.code, upserted.id);

    await prisma.allocationState.upsert({
      where: { serviceId: upserted.id },
      create: {
        serviceId: upserted.id,
        lastProviderCode: null,
        rotationCount: 0,
      },
      // Preserve live rotation pointer on re-seed.
      update: {},
    });
  }

  const providerByCode = new Map<string, string>();
  for (const prov of PROVIDERS) {
    const upserted = await prisma.serviceProvider.upsert({
      where: { code: prov.code },
      create: {
        code: prov.code,
        name: prov.name,
        email: prov.email,
        monthlyQuota: prov.monthlyQuota,
        isActive: prov.isActive,
        subscriptionStatus: prov.subscriptionStatus,
        leadsUsedInPeriod: 0,
      },
      // Preserve live runtime quota/status on re-seed; only keep identity metadata current.
      update: {
        name: prov.name,
        email: prov.email,
      },
    });
    providerByCode.set(prov.code, upserted.id);
  }

  for (const mapping of PROVIDER_SERVICE_MAPPINGS) {
    const providerId = providerByCode.get(mapping.providerCode);
    const serviceId = serviceByCode.get(mapping.serviceCode);

    if (!providerId || !serviceId) {
      throw new Error(
        `Missing seeded reference for ${mapping.providerCode} -> ${mapping.serviceCode}`
      );
    }

    await prisma.providerService.upsert({
      where: {
        providerId_serviceId: {
          providerId,
          serviceId,
        },
      },
      create: {
        providerId,
        serviceId,
        isMandatory: mapping.isMandatory,
      },
      update: {
        isMandatory: mapping.isMandatory,
      },
    });
  }

  console.log(
    `Seed complete: ${SERVICES.length} services, ${PROVIDERS.length} providers, ${PROVIDER_SERVICE_MAPPINGS.length} provider-service mappings, ${SERVICES.length} allocation states.`
  );
}

main()
  .catch((error) => {
    console.error("Failed to seed database:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
